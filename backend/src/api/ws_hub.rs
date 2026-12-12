use std::collections::HashMap;
use std::sync::Arc;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    response::IntoResponse,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::{broadcast, RwLock};

use crate::domain::events::ServerWsMessage;
use crate::error::{AppError, AppResult};
use crate::repository::session_repo::SessionRepo;
use crate::services::queue_service::QueueService;
use crate::AppState;

const WS_CHANNEL_CAPACITY: usize = 256;

#[derive(Clone, Default)]
pub struct WsHub {
    channels: Arc<RwLock<HashMap<String, broadcast::Sender<String>>>>,
}

impl WsHub {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn dashboard_topic(session_id: &str) -> String {
        format!("dashboard:session:{session_id}")
    }

    pub fn overlay_topic(streamer_id: &str) -> String {
        format!("overlay:streamer:{streamer_id}")
    }

    pub fn public_topic(streamer_id: &str) -> String {
        format!("public:streamer:{streamer_id}")
    }

    pub async fn subscribe_topic(&self, topic: &str) -> broadcast::Receiver<String> {
        {
            let guard = self.channels.read().await;
            if let Some(tx) = guard.get(topic) {
                return tx.subscribe();
            }
        }
        let mut guard = self.channels.write().await;
        let tx = guard
            .entry(topic.to_string())
            .or_insert_with(|| broadcast::channel(WS_CHANNEL_CAPACITY).0);
        tx.subscribe()
    }

    pub async fn broadcast_topic(&self, topic: &str, msg: &ServerWsMessage) {
        let json = match serde_json::to_string(msg) {
            Ok(s) => s,
            Err(e) => {
                tracing::error!(error = %e, "failed to serialize ws message");
                return;
            }
        };

        let tx_opt = {
            let guard = self.channels.read().await;
            guard.get(topic).cloned()
        };

        if let Some(tx) = tx_opt {
            let _ = tx.send(json);
        }
    }

    pub async fn broadcast_dashboard(&self, session_id: &str, msg: &ServerWsMessage) {
        self.broadcast_topic(&Self::dashboard_topic(session_id), msg)
            .await;
    }

    pub async fn broadcast_overlay(&self, streamer_id: &str, msg: &ServerWsMessage) {
        self.broadcast_topic(&Self::overlay_topic(streamer_id), msg)
            .await;
    }

    pub async fn broadcast_public(&self, streamer_id: &str, msg: &ServerWsMessage) {
        self.broadcast_topic(&Self::public_topic(streamer_id), msg)
            .await;
    }

    /// Bersihkan channel yang sudah tidak punya subscriber aktif.
    pub async fn cleanup_unused_channels(&self) -> usize {
        let mut guard = self.channels.write().await;
        let before = guard.len();
        guard.retain(|_, tx| tx.receiver_count() > 0);
        before.saturating_sub(guard.len())
    }
}

#[derive(Debug, Deserialize)]
pub struct WsTokenQuery {
    pub token: Option<String>,
}

pub async fn ws_dashboard_handler(
    ws: WebSocketUpgrade,
    Path(session_id): Path<String>,
    Query(query): Query<WsTokenQuery>,
    State(state): State<AppState>,
) -> AppResult<impl IntoResponse> {
    let token = query
        .token
        .ok_or_else(|| AppError::Unauthorized("Missing token query parameter".into()))?;
    let claims = crate::api::auth::verify_token(&state.config.session_secret, &token)?;

    // Pastikan akun masih aktif & token_version cocok
    if claims.role == "STREAMER" {
        let s = SessionRepo::find_streamer_by_id(&state.pool, &claims.sub)
            .await?
            .ok_or_else(|| AppError::Unauthorized("Streamer not found".into()))?;
        if s.is_active == 0 || s.token_version != claims.tv {
            return Err(AppError::Unauthorized("Session revoked".into()));
        }
    } else if claims.role == "MODERATOR" {
        let m = SessionRepo::find_moderator_by_id(&state.pool, &claims.streamer_id, &claims.sub)
            .await?
            .ok_or_else(|| AppError::Unauthorized("Moderator not found".into()))?;
        if m.is_active == 0 || m.token_version != claims.tv {
            return Err(AppError::Unauthorized("Session revoked".into()));
        }
    }

    let session = SessionRepo::find_session_by_id(&state.pool, &session_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Session not found".into()))?;

    if session.streamer_id != claims.streamer_id {
        return Err(AppError::Forbidden(
            "Session does not belong to streamer".into(),
        ));
    }

    let snapshot = QueueService::get_snapshot(&state.pool, &session_id).await?;
    let initial = ServerWsMessage::new(
        "queue.snapshot",
        &session_id,
        serde_json::to_value(&snapshot).unwrap_or_default(),
    );
    let topic = WsHub::dashboard_topic(&session_id);

    Ok(ws.on_upgrade(move |socket| handle_ws_stream(socket, state.ws_hub, topic, initial)))
}

pub async fn ws_overlay_handler(
    ws: WebSocketUpgrade,
    Path(overlay_token): Path<String>,
    State(state): State<AppState>,
) -> AppResult<impl IntoResponse> {
    let streamer = SessionRepo::find_streamer_by_overlay_token(&state.pool, &overlay_token)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Invalid overlay token".into()))?;

    let initial = match SessionRepo::find_active_session_for_streamer(&state.pool, &streamer.id)
        .await?
    {
        Some(session) => {
            let snapshot = QueueService::get_snapshot(&state.pool, &session.id).await?;
            ServerWsMessage::new(
                "queue.snapshot",
                &session.id,
                serde_json::to_value(&snapshot).unwrap_or_default(),
            )
        }
        None => ServerWsMessage::new(
            "overlay.standby",
            "",
            serde_json::json!({
                "streamer_slug": streamer.slug,
                "streamer_display_name": streamer.display_name,
                "active_session": null
            }),
        ),
    };

    let topic = WsHub::overlay_topic(&streamer.id);
    Ok(ws.on_upgrade(move |socket| handle_ws_stream(socket, state.ws_hub, topic, initial)))
}

pub async fn ws_public_queue_handler(
    ws: WebSocketUpgrade,
    Path(streamer_slug): Path<String>,
    State(state): State<AppState>,
) -> AppResult<impl IntoResponse> {
    let streamer = SessionRepo::find_streamer_by_slug(&state.pool, &streamer_slug)
        .await?
        .ok_or_else(|| AppError::NotFound("Streamer not found".into()))?;
    if streamer.is_active == 0 {
        return Err(AppError::NotFound("Streamer not found".into()));
    }

    let public_snap = QueueService::get_public_snapshot_for_streamer(&state.pool, &streamer).await?;
    let session_id = public_snap
        .active_session
        .as_ref()
        .map(|s| s.id.clone())
        .unwrap_or_default();

    let initial = ServerWsMessage::new(
        "queue.snapshot",
        session_id,
        serde_json::to_value(&public_snap).unwrap_or_default(),
    );
    let topic = WsHub::public_topic(&streamer.id);

    Ok(ws.on_upgrade(move |socket| handle_ws_stream(socket, state.ws_hub, topic, initial)))
}

async fn handle_ws_stream(
    socket: WebSocket,
    hub: WsHub,
    topic: String,
    initial_msg: ServerWsMessage,
) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = hub.subscribe_topic(&topic).await;

    if let Ok(init_json) = serde_json::to_string(&initial_msg) {
        if sender.send(Message::Text(init_json.into())).await.is_err() {
            return;
        }
    }

    let mut send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            if sender.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });

    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            if matches!(msg, Message::Close(_)) {
                break;
            }
        }
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    }
}

use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, Extension, Path, State},
    http::HeaderMap,
    Json,
};
use serde::Deserialize;

use crate::domain::models::{PublicQueueSnapshot, QueueEntryView};
use crate::error::{AppError, AppResult};
use crate::repository::session_repo::SessionRepo;
use crate::services::ingest_service::IngestService;
use crate::services::queue_service::QueueService;
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct PublicClaimRequest {
    pub claim_code: String,
    pub game_id: String,
    pub game_nickname: Option<String>,
    pub game_server: Option<String>,
}

pub async fn get_public_queue_handler(
    Path(streamer_slug): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<PublicQueueSnapshot>> {
    let streamer = SessionRepo::find_streamer_by_slug(&state.pool, &streamer_slug)
        .await?
        .ok_or_else(|| AppError::NotFound("Streamer not found".into()))?;
    if streamer.is_active == 0 {
        return Err(AppError::NotFound("Streamer not found".into()));
    }

    let snap = QueueService::get_public_snapshot_for_streamer(&state.pool, &streamer).await?;
    Ok(Json(snap))
}

pub async fn public_claim_handler(
    Path(streamer_slug): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: Option<Extension<ConnectInfo<SocketAddr>>>,
    Json(req): Json<PublicClaimRequest>,
) -> AppResult<Json<QueueEntryView>> {
    let client_ip = headers
        .get("X-Forwarded-For")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(str::trim)
        .map(str::to_string)
        .or_else(|| addr.map(|Extension(ConnectInfo(a))| a.ip().to_string()))
        .unwrap_or_else(|| "unknown".to_string());

    state.moderation.check_public_ip_rate_limit(&client_ip).await?;

    let view = IngestService::claim_by_code(
        &state.pool,
        &state.ws_hub,
        &state.moderation,
        &streamer_slug,
        &req.claim_code,
        &req.game_id,
        req.game_nickname.as_deref(),
        req.game_server.as_deref(),
    )
    .await?;

    Ok(Json(view))
}

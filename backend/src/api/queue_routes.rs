use axum::{
    extract::{Path, State},
    Json,
};
use chrono::Utc;
use serde::Deserialize;

use crate::api::auth::{AuthUser, StreamerUser};
use crate::domain::models::{
    ProfanityWord, QueueEntryView, QueueSnapshot, StreamSession, VipPackage,
};
use crate::error::{AppError, AppResult};
use crate::repository::package_repo::PackageRepo;
use crate::repository::queue_repo::QueueRepo;
use crate::repository::session_repo::SessionRepo;
use crate::services::queue_service::{CarryOverResult, ManualQueueRequest, QueueService};
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct CreateSessionRequest {
    pub title: String,
    pub game_name: String,
    pub session_code: Option<String>,
    pub public_slug: Option<String>,
    pub party_size: Option<i64>,
    pub regular_queue_open: Option<bool>,
    pub max_regular_queue: Option<i64>,
    pub vip_to_regular_ratio: Option<i64>,
    pub afk_timeout_sec: Option<i64>,
    pub max_hold_count: Option<i64>,
    pub skip_consumes_match: Option<bool>,
    pub match_requeue_mode: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateSessionRequest {
    pub title: Option<String>,
    pub game_name: Option<String>,
    pub party_size: Option<i64>,
    pub status: Option<String>,
    pub regular_queue_open: Option<bool>,
    pub max_regular_queue: Option<i64>,
    pub vip_to_regular_ratio: Option<i64>,
    pub afk_timeout_sec: Option<i64>,
    pub max_hold_count: Option<i64>,
    pub skip_consumes_match: Option<bool>,
    pub match_requeue_mode: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct EndSessionRequest {
    pub carry_over_to_new_title: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePackageRequest {
    pub source_type: String,
    pub trigger_key: String,
    pub min_amount: Option<i64>,
    pub label: String,
    pub tier_weight: Option<i64>,
    pub matches_granted: i64,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePackageRequest {
    pub trigger_key: Option<String>,
    pub min_amount: Option<i64>,
    pub label: Option<String>,
    pub tier_weight: Option<i64>,
    pub matches_granted: Option<i64>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct BanPlayerRequest {
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CallNextRequest {
    pub count: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct BatchStartRequest {
    pub entry_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateEntryRequest {
    pub game_id_snapshot: Option<String>,
    pub game_nickname_snapshot: Option<String>,
    pub game_server_snapshot: Option<String>,
    pub sort_order: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct CreateProfanityWordRequest {
    pub pattern: String,
    pub is_regex: Option<bool>,
    pub action: Option<String>,
}

pub async fn list_sessions_handler(
    AuthUser(claims): AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<StreamSession>>> {
    let sessions = SessionRepo::list_sessions_by_streamer(&state.pool, &claims.streamer_id).await?;
    Ok(Json(sessions))
}

pub async fn create_session_handler(
    AuthUser(claims): AuthUser,
    State(state): State<AppState>,
    Json(req): Json<CreateSessionRequest>,
) -> AppResult<Json<StreamSession>> {
    let now = Utc::now().to_rfc3339();
    let id = uuid::Uuid::new_v4().to_string();
    let code = req
        .session_code
        .or(req.public_slug)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("s-{}", &id[..8]));

    let session = StreamSession {
        id: id.clone(),
        streamer_id: claims.streamer_id,
        session_code: code,
        title: req.title,
        game_name: req.game_name,
        party_size: req.party_size.unwrap_or(4).max(1),
        status: "LIVE".to_string(),
        regular_queue_open: if req.regular_queue_open.unwrap_or(true) { 1 } else { 0 },
        max_regular_queue: req.max_regular_queue.unwrap_or(50).max(1),
        vip_to_regular_ratio: req.vip_to_regular_ratio.unwrap_or(3).max(0),
        afk_timeout_sec: req.afk_timeout_sec.unwrap_or(60).clamp(15, 300),
        max_hold_count: req.max_hold_count.unwrap_or(2).max(0),
        skip_consumes_match: if req.skip_consumes_match.unwrap_or(true) { 1 } else { 0 },
        match_requeue_mode: req
            .match_requeue_mode
            .unwrap_or_else(|| "requeue_tail".to_string()),
        carried_from_session_id: None,
        started_at: Some(now.clone()),
        ended_at: None,
        created_at: now.clone(),
        updated_at: now,
    };

    SessionRepo::create_session(&state.pool, &session).await?;
    let _ = QueueService::broadcast_snapshot(&state.pool, &state.ws_hub, &id).await;
    Ok(Json(session))
}

pub async fn update_session_handler(
    AuthUser(claims): AuthUser,
    Path(session_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<UpdateSessionRequest>,
) -> AppResult<Json<StreamSession>> {
    let mut session = ensure_session_owner(&state, &claims.streamer_id, &session_id).await?;

    if let Some(v) = req.title {
        session.title = v;
    }
    if let Some(v) = req.game_name {
        session.game_name = v;
    }
    if let Some(v) = req.party_size {
        session.party_size = v.max(1);
    }
    if let Some(v) = req.status {
        if v == "LIVE" && session.started_at.is_none() {
            session.started_at = Some(Utc::now().to_rfc3339());
        }
        session.status = v;
    }
    if let Some(v) = req.regular_queue_open {
        session.regular_queue_open = if v { 1 } else { 0 };
    }
    if let Some(v) = req.max_regular_queue {
        session.max_regular_queue = v.max(1);
    }
    if let Some(v) = req.vip_to_regular_ratio {
        session.vip_to_regular_ratio = v.max(0);
    }
    if let Some(v) = req.afk_timeout_sec {
        session.afk_timeout_sec = v.clamp(15, 300);
    }
    if let Some(v) = req.max_hold_count {
        session.max_hold_count = v.max(0);
    }
    if let Some(v) = req.skip_consumes_match {
        session.skip_consumes_match = if v { 1 } else { 0 };
    }
    if let Some(v) = req.match_requeue_mode {
        session.match_requeue_mode = v;
    }

    session.updated_at = Utc::now().to_rfc3339();
    SessionRepo::update_session_settings(&state.pool, &session).await?;
    QueueService::broadcast_snapshot(&state.pool, &state.ws_hub, &session.id).await?;
    Ok(Json(session))
}

pub async fn end_session_handler(
    AuthUser(claims): AuthUser,
    Path(session_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<EndSessionRequest>,
) -> AppResult<Json<CarryOverResult>> {
    ensure_session_owner(&state, &claims.streamer_id, &session_id).await?;
    let res = QueueService::end_session_with_carry_over(
        &state.pool,
        &state.ws_hub,
        &session_id,
        &claims.role,
        &claims.sub,
        req.carry_over_to_new_title,
    )
    .await?;
    Ok(Json(res))
}

pub async fn list_packages_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<VipPackage>>> {
    let pkgs = PackageRepo::list_by_streamer(&state.pool, &claims.streamer_id).await?;
    Ok(Json(pkgs))
}

pub async fn create_package_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
    Json(req): Json<CreatePackageRequest>,
) -> AppResult<Json<VipPackage>> {
    let now = Utc::now().to_rfc3339();
    let pkg = VipPackage {
        id: uuid::Uuid::new_v4().to_string(),
        streamer_id: claims.streamer_id,
        source_type: req.source_type,
        trigger_key: req.trigger_key,
        min_amount: req.min_amount.unwrap_or(0).max(0),
        label: req.label,
        tier_weight: req.tier_weight.unwrap_or(100),
        matches_granted: req.matches_granted.max(1),
        is_active: 1,
        created_at: now.clone(),
        updated_at: now,
    };
    PackageRepo::create(&state.pool, &pkg).await?;
    Ok(Json(pkg))
}

pub async fn update_package_handler(
    StreamerUser(claims): StreamerUser,
    Path(package_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<UpdatePackageRequest>,
) -> AppResult<Json<VipPackage>> {
    let mut pkg = PackageRepo::find_by_id(&state.pool, &package_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Package not found".into()))?;

    if pkg.streamer_id != claims.streamer_id {
        return Err(AppError::Forbidden("Package belongs to another streamer".into()));
    }

    if let Some(v) = req.trigger_key {
        pkg.trigger_key = v;
    }
    if let Some(v) = req.min_amount {
        pkg.min_amount = v.max(0);
    }
    if let Some(v) = req.label {
        pkg.label = v;
    }
    if let Some(v) = req.tier_weight {
        pkg.tier_weight = v;
    }
    if let Some(v) = req.matches_granted {
        pkg.matches_granted = v.max(1);
    }
    if let Some(v) = req.is_active {
        pkg.is_active = if v { 1 } else { 0 };
    }
    pkg.updated_at = Utc::now().to_rfc3339();

    PackageRepo::update(&state.pool, &pkg).await?;
    Ok(Json(pkg))
}

pub async fn delete_package_handler(
    StreamerUser(claims): StreamerUser,
    Path(package_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let affected = PackageRepo::delete(&state.pool, &claims.streamer_id, &package_id).await?;
    if affected == 0 {
        return Err(AppError::NotFound("Package not found".into()));
    }
    Ok(Json(serde_json::json!({ "deleted": true, "id": package_id })))
}

pub async fn list_profanity_words_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<ProfanityWord>>> {
    let words = SessionRepo::list_profanity_words(&state.pool, &claims.streamer_id).await?;
    Ok(Json(words))
}

pub async fn create_profanity_word_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
    Json(req): Json<CreateProfanityWordRequest>,
) -> AppResult<Json<ProfanityWord>> {
    let pattern = req.pattern.trim().to_string();
    if pattern.is_empty() {
        return Err(AppError::BadRequest("Pattern tidak boleh kosong".into()));
    }
    let action = req
        .action
        .as_deref()
        .unwrap_or("MASK")
        .trim()
        .to_ascii_uppercase();
    if action != "BLOCK" && action != "MASK" {
        return Err(AppError::BadRequest("Action harus BLOCK atau MASK".into()));
    }
    let word = ProfanityWord {
        id: uuid::Uuid::new_v4().to_string(),
        streamer_id: Some(claims.streamer_id),
        pattern,
        is_regex: if req.is_regex.unwrap_or(false) { 1 } else { 0 },
        action,
        created_at: Utc::now().to_rfc3339(),
    };
    SessionRepo::create_profanity_word(&state.pool, &word).await?;
    Ok(Json(word))
}

pub async fn delete_profanity_word_handler(
    StreamerUser(claims): StreamerUser,
    Path(word_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let affected =
        SessionRepo::delete_profanity_word(&state.pool, &claims.streamer_id, &word_id).await?;
    if affected == 0 {
        return Err(AppError::NotFound("Profanity word not found".into()));
    }
    Ok(Json(serde_json::json!({ "deleted": true, "id": word_id })))
}

pub async fn ban_player_handler(
    AuthUser(claims): AuthUser,
    Path(player_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<BanPlayerRequest>,
) -> AppResult<Json<serde_json::Value>> {
    let affected = QueueRepo::set_player_ban(
        &state.pool,
        &claims.streamer_id,
        &player_id,
        true,
        req.reason.as_deref(),
    )
    .await?;
    if affected == 0 {
        return Err(AppError::NotFound("Player not found".into()));
    }
    Ok(Json(serde_json::json!({ "banned": true, "player_id": player_id })))
}

pub async fn unban_player_handler(
    AuthUser(claims): AuthUser,
    Path(player_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let affected =
        QueueRepo::set_player_ban(&state.pool, &claims.streamer_id, &player_id, false, None)
            .await?;
    if affected == 0 {
        return Err(AppError::NotFound("Player not found".into()));
    }
    Ok(Json(serde_json::json!({ "banned": false, "player_id": player_id })))
}

pub async fn get_queue_handler(
    AuthUser(claims): AuthUser,
    Path(session_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<QueueSnapshot>> {
    ensure_session_owner(&state, &claims.streamer_id, &session_id).await?;
    let snap = QueueService::get_snapshot(&state.pool, &session_id).await?;
    Ok(Json(snap))
}

pub async fn manual_add_handler(
    AuthUser(claims): AuthUser,
    Path(session_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<ManualQueueRequest>,
) -> AppResult<Json<QueueEntryView>> {
    ensure_session_owner(&state, &claims.streamer_id, &session_id).await?;
    let entry = QueueService::add_manual_entry(
        &state.pool,
        &state.ws_hub,
        &session_id,
        &claims.role,
        &claims.sub,
        req,
    )
    .await?;
    Ok(Json(entry))
}

pub async fn call_next_handler(
    AuthUser(claims): AuthUser,
    Path(session_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<CallNextRequest>,
) -> AppResult<Json<Vec<QueueEntryView>>> {
    ensure_session_owner(&state, &claims.streamer_id, &session_id).await?;
    let called = QueueService::call_next(
        &state.pool,
        &state.ws_hub,
        &state.ratio_tracker,
        &session_id,
        &claims.role,
        &claims.sub,
        req.count.unwrap_or(1),
    )
    .await?;
    Ok(Json(called))
}

pub async fn start_entry_handler(
    AuthUser(claims): AuthUser,
    Path(entry_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<QueueEntryView>> {
    ensure_entry_owner(&state, &claims.streamer_id, &entry_id).await?;
    let view = QueueService::start_entry(
        &state.pool,
        &state.ws_hub,
        &entry_id,
        &claims.role,
        &claims.sub,
    )
    .await?;
    Ok(Json(view))
}

pub async fn batch_start_handler(
    AuthUser(claims): AuthUser,
    Path(session_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<BatchStartRequest>,
) -> AppResult<Json<Vec<QueueEntryView>>> {
    ensure_session_owner(&state, &claims.streamer_id, &session_id).await?;
    let started = QueueService::batch_start_entries(
        &state.pool,
        &state.ws_hub,
        &session_id,
        &claims.streamer_id,
        &claims.role,
        &claims.sub,
        &req.entry_ids,
    )
    .await?;
    Ok(Json(started))
}

pub async fn hold_entry_handler(
    AuthUser(claims): AuthUser,
    Path(entry_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<QueueEntryView>> {
    ensure_entry_owner(&state, &claims.streamer_id, &entry_id).await?;
    let view = QueueService::hold_entry(
        &state.pool,
        &state.ws_hub,
        &entry_id,
        &claims.role,
        &claims.sub,
    )
    .await?;
    Ok(Json(view))
}

pub async fn requeue_entry_handler(
    AuthUser(claims): AuthUser,
    Path(entry_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<QueueEntryView>> {
    ensure_entry_owner(&state, &claims.streamer_id, &entry_id).await?;
    let view = QueueService::requeue_entry(
        &state.pool,
        &state.ws_hub,
        &entry_id,
        &claims.role,
        &claims.sub,
    )
    .await?;
    Ok(Json(view))
}

pub async fn skip_entry_handler(
    AuthUser(claims): AuthUser,
    Path(entry_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<QueueEntryView>> {
    ensure_entry_owner(&state, &claims.streamer_id, &entry_id).await?;
    let view = QueueService::skip_entry(
        &state.pool,
        &state.ws_hub,
        &entry_id,
        &claims.role,
        &claims.sub,
    )
    .await?;
    Ok(Json(view))
}

pub async fn finish_match_handler(
    AuthUser(claims): AuthUser,
    Path(session_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<QueueEntryView>>> {
    ensure_session_owner(&state, &claims.streamer_id, &session_id).await?;
    let requeued = QueueService::finish_match(
        &state.pool,
        &state.ws_hub,
        &session_id,
        &claims.role,
        &claims.sub,
    )
    .await?;
    Ok(Json(requeued))
}

pub async fn update_entry_handler(
    AuthUser(claims): AuthUser,
    Path(entry_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<UpdateEntryRequest>,
) -> AppResult<Json<QueueEntryView>> {
    ensure_entry_owner(&state, &claims.streamer_id, &entry_id).await?;
    let view = QueueService::update_entry(
        &state.pool,
        &state.ws_hub,
        &entry_id,
        &claims.role,
        &claims.sub,
        req.game_id_snapshot,
        req.game_nickname_snapshot,
        req.game_server_snapshot,
        req.sort_order,
    )
    .await?;
    Ok(Json(view))
}

async fn ensure_session_owner(
    state: &AppState,
    streamer_id: &str,
    session_id: &str,
) -> AppResult<StreamSession> {
    let session = SessionRepo::find_session_by_id(&state.pool, session_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Session not found".into()))?;
    if session.streamer_id != streamer_id {
        return Err(AppError::Forbidden("Session belongs to another streamer".into()));
    }
    Ok(session)
}

async fn ensure_entry_owner(
    state: &AppState,
    streamer_id: &str,
    entry_id: &str,
) -> AppResult<()> {
    let view = QueueRepo::find_entry_view_by_id(&state.pool, entry_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Queue entry not found".into()))?;
    ensure_session_owner(state, streamer_id, &view.session_id).await?;
    Ok(())
}

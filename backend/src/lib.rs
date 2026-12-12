pub mod adapters;
pub mod api;
pub mod config;
pub mod crypto;
pub mod domain;
pub mod error;
pub mod repository;
pub mod seed;
pub mod services;

use std::str::FromStr;

use axum::{
    http::{header, HeaderValue, Method},
    routing::{delete, get, patch, post},
    Json, Router,
};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::SqlitePool;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

use crate::api::{auth, public_routes, queue_routes, streamer_routes, webhook_routes, ws_hub};
use crate::config::AppConfig;
use crate::services::moderation_service::ModerationService;
use crate::services::queue_service::RatioTracker;

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: AppConfig,
    pub ws_hub: ws_hub::WsHub,
    pub moderation: ModerationService,
    pub ratio_tracker: RatioTracker,
    pub http_client: reqwest::Client,
}

pub async fn init_pool(database_url: &str) -> Result<SqlitePool, sqlx::Error> {
    if let Some(path_part) = database_url.strip_prefix("sqlite://") {
        let file_path = path_part.split('?').next().unwrap_or("");
        if !file_path.is_empty() && file_path != ":memory:" {
            if let Some(parent) = std::path::Path::new(file_path).parent() {
                if !parent.as_os_str().is_empty() {
                    let _ = std::fs::create_dir_all(parent);
                }
            }
        }
    }

    let opts = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true);

    let pool = SqlitePoolOptions::new()
        .max_connections(10)
        .connect_with(opts)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

pub fn build_router(state: AppState) -> Router {
    let origins: Vec<HeaderValue> = state
        .config
        .allowed_origins
        .iter()
        .filter_map(|o| HeaderValue::from_str(o).ok())
        .collect();

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::COOKIE,
        ])
        .allow_credentials(true);

    Router::new()
        .route(
            "/health",
            get(|| async { Json(serde_json::json!({ "status": "ok" })) }),
        )
        // Auth Multi-Tenant
        .route("/api/v1/auth/register", post(auth::register_handler))
        .route("/api/v1/auth/check-slug", get(auth::check_slug_handler))
        .route("/api/v1/auth/login", post(auth::login_handler))
        .route("/api/v1/auth/logout", post(auth::logout_handler))
        .route("/api/v1/auth/me", get(auth::me_handler))
        // Streamer Profile, Integrations, Ingestor Control & Moderators
        .route(
            "/api/v1/streamer/profile",
            get(streamer_routes::get_profile_handler)
                .patch(streamer_routes::update_profile_handler),
        )
        .route(
            "/api/v1/streamer/tokens/rotate-overlay",
            post(streamer_routes::rotate_overlay_token_handler),
        )
        .route(
            "/api/v1/streamer/tokens/rotate-webhook",
            post(streamer_routes::rotate_webhook_key_handler),
        )
        .route(
            "/api/v1/streamer/integrations",
            get(streamer_routes::get_integrations_handler)
                .put(streamer_routes::update_integrations_handler),
        )
        .route(
            "/api/v1/streamer/ingestor/start",
            post(streamer_routes::start_ingestor_handler),
        )
        .route(
            "/api/v1/streamer/ingestor/stop",
            post(streamer_routes::stop_ingestor_handler),
        )
        .route(
            "/api/v1/streamer/ingestion-logs",
            get(streamer_routes::list_ingestion_logs_handler),
        )
        .route(
            "/api/v1/streamer/moderators",
            get(streamer_routes::list_moderators_handler)
                .post(streamer_routes::create_moderator_handler),
        )
        .route(
            "/api/v1/streamer/moderators/{mod_id}",
            patch(streamer_routes::update_moderator_handler)
                .delete(streamer_routes::delete_moderator_handler),
        )
        // Sessions, Packages & Profanity
        .route(
            "/api/v1/sessions",
            get(queue_routes::list_sessions_handler).post(queue_routes::create_session_handler),
        )
        .route(
            "/api/v1/sessions/{session_id}",
            patch(queue_routes::update_session_handler),
        )
        .route(
            "/api/v1/sessions/{session_id}/end",
            post(queue_routes::end_session_handler),
        )
        .route(
            "/api/v1/packages",
            get(queue_routes::list_packages_handler).post(queue_routes::create_package_handler),
        )
        .route(
            "/api/v1/packages/{package_id}",
            patch(queue_routes::update_package_handler)
                .delete(queue_routes::delete_package_handler),
        )
        .route(
            "/api/v1/profanity-words",
            get(queue_routes::list_profanity_words_handler)
                .post(queue_routes::create_profanity_word_handler),
        )
        .route(
            "/api/v1/profanity-words/{word_id}",
            delete(queue_routes::delete_profanity_word_handler),
        )
        .route(
            "/api/v1/players/{player_id}/ban",
            post(queue_routes::ban_player_handler).delete(queue_routes::unban_player_handler),
        )
        // Queue Operations
        .route(
            "/api/v1/sessions/{session_id}/queue",
            get(queue_routes::get_queue_handler),
        )
        .route(
            "/api/v1/sessions/{session_id}/queue/manual",
            post(queue_routes::manual_add_handler),
        )
        .route(
            "/api/v1/sessions/{session_id}/queue/call-next",
            post(queue_routes::call_next_handler),
        )
        .route(
            "/api/v1/sessions/{session_id}/matches/start",
            post(queue_routes::batch_start_handler),
        )
        .route(
            "/api/v1/sessions/{session_id}/matches/finish",
            post(queue_routes::finish_match_handler),
        )
        .route(
            "/api/v1/entries/{entry_id}/start",
            post(queue_routes::start_entry_handler),
        )
        .route(
            "/api/v1/entries/{entry_id}/hold",
            post(queue_routes::hold_entry_handler),
        )
        .route(
            "/api/v1/entries/{entry_id}/requeue",
            post(queue_routes::requeue_entry_handler),
        )
        .route(
            "/api/v1/entries/{entry_id}/skip",
            post(queue_routes::skip_entry_handler),
        )
        .route(
            "/api/v1/entries/{entry_id}",
            patch(queue_routes::update_entry_handler),
        )
        // Internal Ingestor Control & Events
        .route(
            "/internal/v1/ingestor/desired-rooms",
            get(webhook_routes::internal_desired_rooms_handler),
        )
        .route(
            "/internal/v1/events/tiktok",
            post(webhook_routes::internal_tiktok_ingest_handler),
        )
        .route(
            "/internal/v1/events/tiktok/batch",
            post(webhook_routes::internal_tiktok_batch_ingest_handler),
        )
        // External Tenant-Scoped Webhooks (by webhook_key)
        .route(
            "/api/v1/webhooks/saweria/{webhook_key}",
            post(webhook_routes::saweria_webhook_handler),
        )
        .route(
            "/api/v1/webhooks/tikfinity/{webhook_key}",
            post(webhook_routes::tikfinity_webhook_handler),
        )
        .route(
            "/api/v1/webhooks/sociabuzz/{webhook_key}",
            post(webhook_routes::sociabuzz_webhook_handler),
        )
        // Public Queue & Claim (Permanent per streamer_slug)
        .route(
            "/api/v1/public/streamers/{streamer_slug}/queue",
            get(public_routes::get_public_queue_handler),
        )
        .route(
            "/api/v1/public/streamers/{streamer_slug}/claim",
            post(public_routes::public_claim_handler),
        )
        // WebSockets (3-Channel Isolation)
        .route("/ws/dashboard/{session_id}", get(ws_hub::ws_dashboard_handler))
        .route("/ws/overlay/{overlay_token}", get(ws_hub::ws_overlay_handler))
        .route("/ws/public/{streamer_slug}", get(ws_hub::ws_public_queue_handler))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .with_state(state)
}

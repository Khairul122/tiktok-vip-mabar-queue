use std::net::SocketAddr;

use tokio::sync::watch;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use tiktok_vip_mabar_backend::api::ws_hub::WsHub;
use tiktok_vip_mabar_backend::config::AppConfig;
use tiktok_vip_mabar_backend::seed::seed_demo_data;
use tiktok_vip_mabar_backend::services::afk_watcher::{spawn_afk_watcher, spawn_janitor};
use tiktok_vip_mabar_backend::services::moderation_service::ModerationService;
use tiktok_vip_mabar_backend::services::queue_service::RatioTracker;
use tiktok_vip_mabar_backend::{build_router, init_pool, AppState};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,tiktok_vip_mabar_backend=debug".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = AppConfig::from_env();
    let pool = init_pool(&config.database_url).await?;

    if config.seed_demo_account {
        seed_demo_data(&pool).await?;
    }

    let state = AppState {
        pool: pool.clone(),
        config: config.clone(),
        ws_hub: WsHub::new(),
        moderation: ModerationService::default(),
        ratio_tracker: RatioTracker::new(),
        http_client: reqwest::Client::new(),
    };

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    spawn_afk_watcher(pool.clone(), state.ws_hub.clone(), shutdown_rx.clone());
    spawn_janitor(
        pool,
        state.ws_hub.clone(),
        state.moderation.clone(),
        state.ratio_tracker.clone(),
        shutdown_rx,
    );

    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind(&config.bind_addr).await?;
    tracing::info!(bind_addr = %config.bind_addr, "TikTok VIP Mabar Backend listening");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        let _ = tokio::signal::ctrl_c().await;
        tracing::info!("shutdown signal received");
        let _ = shutdown_tx.send(true);
    })
    .await?;

    Ok(())
}

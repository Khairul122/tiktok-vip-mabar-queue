use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;

use axum_server::tls_rustls::RustlsConfig;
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

    let https_config = resolve_tls_config(&config).await?;

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    spawn_afk_watcher(pool.clone(), state.ws_hub.clone(), shutdown_rx.clone());
    spawn_janitor(
        pool,
        state.ws_hub.clone(),
        state.moderation.clone(),
        state.ratio_tracker.clone(),
        shutdown_rx.clone(),
    );

    let https_handle = axum_server::Handle::new();
    let https_handle_shutdown = https_handle.clone();
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        tracing::info!("shutdown signal received");
        let _ = shutdown_tx.send(true);
        https_handle_shutdown.graceful_shutdown(Some(Duration::from_secs(10)));
    });

    let http_app = build_router(state.clone());
    let listener = tokio::net::TcpListener::bind(&config.bind_addr).await?;
    tracing::info!(bind_addr = %config.bind_addr, "TikTok VIP Mabar Backend HTTP listening");

    let mut http_shutdown_rx = shutdown_rx;
    let http_future = async move {
        axum::serve(
            listener,
            http_app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            while !*http_shutdown_rx.borrow() {
                if http_shutdown_rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await
    };

    if let Some((https_addr, rustls_config)) = https_config {
        let https_app = build_router(state);
        tracing::info!(https_bind_addr = %https_addr, "TikTok VIP Mabar Backend HTTPS listening");

        let https_future = async move {
            axum_server::bind_rustls(https_addr, rustls_config)
                .handle(https_handle)
                .serve(https_app.into_make_service_with_connect_info::<SocketAddr>())
                .await
        };

        tokio::try_join!(http_future, https_future)?;
    } else {
        http_future.await?;
    }

    Ok(())
}

async fn resolve_tls_config(
    config: &AppConfig,
) -> Result<Option<(SocketAddr, RustlsConfig)>, Box<dyn std::error::Error>> {
    match (&config.tls_cert_path, &config.tls_key_path) {
        (None, None) => Ok(None),
        (Some(_), None) | (None, Some(_)) => Err(
            "TLS_CERT_PATH dan TLS_KEY_PATH harus keduanya diisi untuk mengaktifkan HTTPS"
                .into(),
        ),
        (Some(cert_path), Some(key_path)) => {
            if !Path::new(cert_path).is_file() {
                return Err(format!("File TLS_CERT_PATH tidak ditemukan: {cert_path}").into());
            }
            if !Path::new(key_path).is_file() {
                return Err(format!("File TLS_KEY_PATH tidak ditemukan: {key_path}").into());
            }
            let https_addr: SocketAddr = config.https_bind_addr.parse().map_err(|e| {
                format!(
                    "HTTPS_BIND_ADDR tidak valid ('{}'): {e}",
                    config.https_bind_addr
                )
            })?;
            let rustls_config = RustlsConfig::from_pem_file(cert_path, key_path).await?;
            Ok(Some((https_addr, rustls_config)))
        }
    }
}

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};
use std::env;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub database_url: String,
    pub bind_addr: String,
    pub https_bind_addr: String,
    pub tls_cert_path: Option<String>,
    pub tls_key_path: Option<String>,
    pub ingest_hmac_secret: String,
    pub session_secret: String,
    pub master_encryption_key: [u8; 32],
    pub ingestor_control_url: String,
    pub allowed_origins: Vec<String>,
    pub seed_demo_account: bool,
}

fn optional_env(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

impl AppConfig {
    pub fn from_env() -> Self {
        let _ = dotenvy::dotenv();

        let database_url = env::var("DATABASE_URL")
            .unwrap_or_else(|_| "sqlite://data/mabar_queue.db?mode=rwc".to_string());
        let bind_addr =
            env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
        let https_bind_addr =
            optional_env("HTTPS_BIND_ADDR").unwrap_or_else(|| "127.0.0.1:8443".to_string());
        let tls_cert_path = optional_env("TLS_CERT_PATH");
        let tls_key_path = optional_env("TLS_KEY_PATH");
        let ingest_hmac_secret = env::var("INGEST_HMAC_SECRET")
            .unwrap_or_else(|_| "dev-internal-ingest-secret-change-me".to_string());
        let session_secret = env::var("JWT_OR_SESSION_SECRET")
            .unwrap_or_else(|_| "dev-session-secret-change-me".to_string());
        let master_encryption_key = parse_master_key(
            env::var("MASTER_ENCRYPTION_KEY")
                .ok()
                .as_deref()
                .unwrap_or("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
        );
        let ingestor_control_url = env::var("INGESTOR_CONTROL_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:8090".to_string())
            .trim_end_matches('/')
            .to_string();

        let allowed_origins = env::var("ALLOWED_ORIGINS")
            .unwrap_or_else(|_| {
                "http://localhost:5173,http://127.0.0.1:5173,https://localhost:5173,https://127.0.0.1:5173"
                    .to_string()
            })
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        let seed_demo_account = env::var("SEED_DEMO_ACCOUNT")
            .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no"))
            .unwrap_or(true);

        Self {
            database_url,
            bind_addr,
            https_bind_addr,
            tls_cert_path,
            tls_key_path,
            ingest_hmac_secret,
            session_secret,
            master_encryption_key,
            ingestor_control_url,
            allowed_origins,
            seed_demo_account,
        }
    }
}

pub fn parse_master_key(raw: &str) -> [u8; 32] {
    let trimmed = raw.trim();
    if let Ok(bytes) = hex::decode(trimmed) {
        if bytes.len() == 32 {
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&bytes);
            return arr;
        }
    }
    if let Ok(bytes) = BASE64_STD.decode(trimmed) {
        if bytes.len() == 32 {
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&bytes);
            return arr;
        }
    }
    panic!("MASTER_ENCRYPTION_KEY harus berupa 32-byte hex (64 karakter) atau 32-byte base64");
}

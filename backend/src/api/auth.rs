use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{FromRequestParts, Query, State},
    http::{header, request::Parts},
    Json,
};
use chrono::Utc;
use hmac::{Hmac, Mac};
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::adapters::tikfinity::constant_time_eq;
use crate::crypto::generate_url_safe_token;
use crate::domain::models::{Streamer, VipPackage};
use crate::error::{AppError, AppResult};
use crate::repository::package_repo::PackageRepo;
use crate::repository::session_repo::SessionRepo;
use crate::AppState;

type HmacSha256 = Hmac<Sha256>;

const RESERVED_SLUGS: &[&str] = &[
    "admin",
    "api",
    "auth",
    "login",
    "register",
    "dashboard",
    "settings",
    "overlay",
    "q",
    "ws",
    "health",
    "internal",
    "webhooks",
    "public",
    "static",
    "assets",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthClaims {
    pub sub: String,
    pub streamer_id: String,
    pub streamer_slug: String,
    pub role: String, // "STREAMER" | "MODERATOR"
    pub username: String,
    pub tv: i64,
    pub exp: i64,
}

/// Extractor untuk `STREAMER` atau `MODERATOR` yang valid & aktif (token_version cocok).
#[derive(Debug, Clone)]
pub struct AuthUser(pub AuthClaims);

/// Extractor khusus `STREAMER` (menolak `MODERATOR` dengan 403 Forbidden).
#[derive(Debug, Clone)]
pub struct StreamerUser(pub AuthClaims);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer_or_cookie(parts)
            .ok_or_else(|| AppError::Unauthorized("Missing authentication token".into()))?;
        let claims = verify_token(&state.config.session_secret, &token)?;

        // Validasi token_version & status aktif di DB agar token langsung invalid saat password diubah atau moderator dinonaktifkan
        if claims.role == "STREAMER" {
            let streamer = SessionRepo::find_streamer_by_id(&state.pool, &claims.sub)
                .await?
                .ok_or_else(|| AppError::Unauthorized("Account not found".into()))?;
            if streamer.is_active == 0 || streamer.token_version != claims.tv {
                return Err(AppError::Unauthorized("Session revoked or inactive".into()));
            }
        } else if claims.role == "MODERATOR" {
            let moderator =
                SessionRepo::find_moderator_by_id(&state.pool, &claims.streamer_id, &claims.sub)
                    .await?
                    .ok_or_else(|| AppError::Unauthorized("Moderator not found".into()))?;
            let streamer = SessionRepo::find_streamer_by_id(&state.pool, &claims.streamer_id)
                .await?
                .ok_or_else(|| AppError::Unauthorized("Streamer not found".into()))?;
            if moderator.is_active == 0
                || streamer.is_active == 0
                || moderator.token_version != claims.tv
            {
                return Err(AppError::Unauthorized("Session revoked or inactive".into()));
            }
        } else {
            return Err(AppError::Unauthorized("Unknown role".into()));
        }

        Ok(AuthUser(claims))
    }
}

impl FromRequestParts<AppState> for StreamerUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let AuthUser(claims) = AuthUser::from_request_parts(parts, state).await?;
        if claims.role != "STREAMER" {
            return Err(AppError::Forbidden(
                "Hanya akun Streamer yang diizinkan mengakses resource ini".into(),
            ));
        }
        Ok(StreamerUser(claims))
    }
}

fn extract_bearer_or_cookie(parts: &Parts) -> Option<String> {
    if let Some(auth_val) = parts
        .headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(bearer) = auth_val.strip_prefix("Bearer ") {
            let trimmed = bearer.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    if let Some(cookie_hdr) = parts
        .headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
    {
        for part in cookie_hdr.split(';') {
            let trimmed = part.trim();
            if let Some(val) = trimmed.strip_prefix("mabar_token=") {
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }

    None
}

pub fn hash_password(password: &str) -> AppResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AppError::Internal(format!("Password hashing failed: {}", e)))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn issue_token(secret: &str, claims: &AuthClaims) -> AppResult<String> {
    let payload_json = serde_json::to_string(claims)
        .map_err(|e| AppError::Internal(format!("Token serialize failed: {}", e)))?;
    let payload_hex = hex::encode(payload_json.as_bytes());

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|_| AppError::Internal("Invalid session secret".into()))?;
    mac.update(payload_hex.as_bytes());
    let sig_hex = hex::encode(mac.finalize().into_bytes());

    Ok(format!("{}.{}", payload_hex, sig_hex))
}

pub fn verify_token(secret: &str, token: &str) -> AppResult<AuthClaims> {
    let (payload_hex, sig_hex) = token
        .split_once('.')
        .ok_or_else(|| AppError::Unauthorized("Malformed token".into()))?;

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|_| AppError::Internal("Invalid session secret".into()))?;
    mac.update(payload_hex.as_bytes());
    let expected_sig_hex = hex::encode(mac.finalize().into_bytes());

    if !constant_time_eq(expected_sig_hex.as_bytes(), sig_hex.as_bytes()) {
        return Err(AppError::Unauthorized("Invalid token signature".into()));
    }

    let payload_bytes = hex::decode(payload_hex)
        .map_err(|_| AppError::Unauthorized("Invalid token encoding".into()))?;
    let claims: AuthClaims = serde_json::from_slice(&payload_bytes)
        .map_err(|_| AppError::Unauthorized("Invalid token payload".into()))?;

    if Utc::now().timestamp() > claims.exp {
        return Err(AppError::Unauthorized("Token expired".into()));
    }

    Ok(claims)
}

pub fn validate_username(raw: &str) -> AppResult<String> {
    let normalized = raw.trim().to_ascii_lowercase();
    let re = Regex::new(r"^[a-z0-9_]{3,32}$").unwrap();
    if !re.is_match(&normalized) {
        return Err(AppError::BadRequest(
            "Username harus 3-32 karakter (huruf kecil, angka, atau underscore)".into(),
        ));
    }
    Ok(normalized)
}

pub fn validate_slug(raw: &str) -> AppResult<String> {
    let normalized = raw.trim().to_ascii_lowercase();
    let re = Regex::new(r"^[a-z0-9-]{3,32}$").unwrap();
    if !re.is_match(&normalized) {
        return Err(AppError::BadRequest(
            "Slug harus 3-32 karakter (huruf kecil, angka, atau tanda hubung '-')".into(),
        ));
    }
    if RESERVED_SLUGS.contains(&normalized.as_str()) {
        return Err(AppError::BadRequest(format!(
            "Slug '{}' adalah kata tercadang sistem",
            normalized
        )));
    }
    Ok(normalized)
}

pub fn normalize_tiktok_handle(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim().trim_start_matches('@').to_ascii_lowercase();
    if trimmed.len() < 2 || trimmed.len() > 40 {
        return Err(AppError::BadRequest(
            "Handle TikTok tidak valid (minimal 2 karakter)".into(),
        ));
    }
    Ok(format!("@{trimmed}"))
}

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub username: String,
    pub display_name: String,
    pub slug: Option<String>,
    pub tiktok_unique_id: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct CheckSlugQuery {
    pub slug: String,
}

#[derive(Debug, Serialize)]
pub struct CheckSlugResponse {
    pub slug: String,
    pub available: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub account_type: Option<String>, // "streamer" | "moderator"
    pub streamer_slug: Option<String>,
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct LoginResponse {
    pub token: String,
    pub role: String,
    pub streamer_id: String,
    pub streamer_slug: String,
    pub username: String,
    pub display_name: String,
    pub overlay_token: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub sub: String,
    pub streamer_id: String,
    pub streamer_slug: String,
    pub role: String,
    pub username: String,
    pub overlay_token: Option<String>,
}

pub async fn check_slug_handler(
    Query(q): Query<CheckSlugQuery>,
    State(state): State<AppState>,
) -> Json<CheckSlugResponse> {
    let candidate = q.slug.trim().to_ascii_lowercase();
    match validate_slug(&candidate) {
        Err(e) => Json(CheckSlugResponse {
            slug: candidate,
            available: false,
            reason: Some(e.to_string()),
        }),
        Ok(valid) => match SessionRepo::find_streamer_by_slug(&state.pool, &valid).await {
            Ok(Some(_)) => Json(CheckSlugResponse {
                slug: valid,
                available: false,
                reason: Some("Slug sudah dipakai streamer lain".to_string()),
            }),
            Ok(None) => Json(CheckSlugResponse {
                slug: valid,
                available: true,
                reason: None,
            }),
            Err(_) => Json(CheckSlugResponse {
                slug: valid,
                available: false,
                reason: Some("Gagal memeriksa slug".to_string()),
            }),
        },
    }
}

pub async fn register_handler(
    State(state): State<AppState>,
    Json(req): Json<RegisterRequest>,
) -> AppResult<Json<LoginResponse>> {
    let username = validate_username(&req.username)?;
    let display_name = req.display_name.trim().to_string();
    if display_name.is_empty() {
        return Err(AppError::BadRequest("Display name tidak boleh kosong".into()));
    }
    if req.password.len() < 8 {
        return Err(AppError::BadRequest(
            "Password minimal 8 karakter".into(),
        ));
    }

    let raw_slug = req
        .slug
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| username.replace('_', "-"));
    let slug = validate_slug(&raw_slug)?;
    let tiktok_unique_id = normalize_tiktok_handle(&req.tiktok_unique_id)?;

    if SessionRepo::find_streamer_by_username(&state.pool, &username)
        .await?
        .is_some()
    {
        return Err(AppError::Conflict("Username sudah terdaftar".into()));
    }
    if SessionRepo::find_streamer_by_slug(&state.pool, &slug)
        .await?
        .is_some()
    {
        return Err(AppError::Conflict("Slug sudah terdaftar".into()));
    }

    let now = Utc::now().to_rfc3339();
    let streamer = Streamer {
        id: uuid::Uuid::new_v4().to_string(),
        username: username.clone(),
        slug: slug.clone(),
        display_name: display_name.clone(),
        tiktok_unique_id,
        password_hash: hash_password(&req.password)?,
        token_version: 1,
        overlay_token: generate_url_safe_token(24),
        webhook_key: generate_url_safe_token(24),
        is_active: 1,
        created_at: now.clone(),
        updated_at: now.clone(),
    };

    let mut tx = state.pool.begin().await?;
    SessionRepo::insert_streamer_tx(&mut tx, &streamer, &now).await?;
    tx.commit().await?;

    // Template VIP package default (nonaktif) agar dashboard langsung siap dikonfigurasi
    let default_packages = [
        ("tiktok_gift", "Rose", 1, "VIP Rose (1 Match)", 100, 1),
        ("saweria", "saweria_donation", 10000, "VIP Saweria >= Rp10.000 (1 Match)", 150, 1),
    ];
    for (src, key, min_amt, label, weight, matches) in default_packages {
        let pkg = VipPackage {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: streamer.id.clone(),
            source_type: src.to_string(),
            trigger_key: key.to_string(),
            min_amount: min_amt,
            label: label.to_string(),
            tier_weight: weight,
            matches_granted: matches,
            is_active: 0,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        let _ = PackageRepo::create(&state.pool, &pkg).await;
    }

    let exp = Utc::now().timestamp() + 86400;
    let claims = AuthClaims {
        sub: streamer.id.clone(),
        streamer_id: streamer.id.clone(),
        streamer_slug: streamer.slug.clone(),
        role: "STREAMER".to_string(),
        username: streamer.username.clone(),
        tv: streamer.token_version,
        exp,
    };
    let token = issue_token(&state.config.session_secret, &claims)?;

    Ok(Json(LoginResponse {
        token,
        role: claims.role,
        streamer_id: claims.streamer_id,
        streamer_slug: claims.streamer_slug,
        username: claims.username,
        display_name,
        overlay_token: Some(streamer.overlay_token),
    }))
}

pub async fn login_handler(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> AppResult<Json<LoginResponse>> {
    let exp = Utc::now().timestamp() + 86400;
    let account_type = req
        .account_type
        .as_deref()
        .unwrap_or("streamer")
        .trim()
        .to_ascii_lowercase();

    match account_type.as_str() {
        "streamer" => {
            let streamer = SessionRepo::find_streamer_by_username(&state.pool, &req.username)
                .await?
                .ok_or_else(|| AppError::Unauthorized("Username atau password salah".into()))?;
            if streamer.is_active == 0 || !verify_password(&req.password, &streamer.password_hash) {
                return Err(AppError::Unauthorized("Username atau password salah".into()));
            }
            let claims = AuthClaims {
                sub: streamer.id.clone(),
                streamer_id: streamer.id.clone(),
                streamer_slug: streamer.slug.clone(),
                role: "STREAMER".to_string(),
                username: streamer.username.clone(),
                tv: streamer.token_version,
                exp,
            };
            let token = issue_token(&state.config.session_secret, &claims)?;
            Ok(Json(LoginResponse {
                token,
                role: claims.role,
                streamer_id: claims.streamer_id,
                streamer_slug: claims.streamer_slug,
                username: claims.username,
                display_name: streamer.display_name,
                overlay_token: Some(streamer.overlay_token),
            }))
        }
        "moderator" => {
            let streamer_ref = req
                .streamer_slug
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    AppError::BadRequest(
                        "streamer_slug wajib diisi untuk login moderator".into(),
                    )
                })?;

            let streamer =
                SessionRepo::find_streamer_by_slug_or_username(&state.pool, streamer_ref)
                    .await?
                    .ok_or_else(|| {
                        AppError::Unauthorized("Streamer atau kredensial moderator salah".into())
                    })?;

            let moderator = SessionRepo::find_moderator_by_streamer_and_username(
                &state.pool,
                &streamer.id,
                &req.username,
            )
            .await?
            .ok_or_else(|| {
                AppError::Unauthorized("Streamer atau kredensial moderator salah".into())
            })?;

            if !verify_password(&req.password, &moderator.password_hash) {
                return Err(AppError::Unauthorized(
                    "Streamer atau kredensial moderator salah".into(),
                ));
            }

            let claims = AuthClaims {
                sub: moderator.id.clone(),
                streamer_id: streamer.id.clone(),
                streamer_slug: streamer.slug.clone(),
                role: "MODERATOR".to_string(),
                username: moderator.username.clone(),
                tv: moderator.token_version,
                exp,
            };
            let token = issue_token(&state.config.session_secret, &claims)?;
            Ok(Json(LoginResponse {
                token,
                role: claims.role,
                streamer_id: claims.streamer_id,
                streamer_slug: claims.streamer_slug,
                username: claims.username,
                display_name: moderator.display_name,
                overlay_token: None,
            }))
        }
        _ => Err(AppError::BadRequest(
            "account_type harus 'streamer' atau 'moderator'".into(),
        )),
    }
}

pub async fn logout_handler(_user: AuthUser) -> Json<serde_json::Value> {
    Json(serde_json::json!({ "ok": true }))
}

pub async fn me_handler(
    AuthUser(claims): AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<MeResponse>> {
    let overlay_token = if claims.role == "STREAMER" {
        SessionRepo::find_streamer_by_id(&state.pool, &claims.streamer_id)
            .await?
            .map(|s| s.overlay_token)
    } else {
        None
    };

    Ok(Json(MeResponse {
        sub: claims.sub,
        streamer_id: claims.streamer_id,
        streamer_slug: claims.streamer_slug,
        role: claims.role,
        username: claims.username,
        overlay_token,
    }))
}

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use regex::Regex;
use sqlx::{FromRow, SqlitePool};
use tokio::sync::RwLock;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, FromRow)]
struct ProfanityWordRow {
    pub pattern: String,
    pub is_regex: i64,
    pub action: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ModerationOutcome {
    Clean(String),
    Masked(String),
    Blocked(String),
}

#[derive(Clone)]
pub struct ModerationService {
    chat_cooldowns: Arc<RwLock<HashMap<(String, String), Instant>>>,
    ip_buckets: Arc<RwLock<HashMap<String, Vec<Instant>>>>,
    chat_cooldown_duration: Duration,
    public_ip_limit_per_min: usize,
}

impl Default for ModerationService {
    fn default() -> Self {
        Self::new(Duration::from_secs(10), 10)
    }
}

impl ModerationService {
    pub fn new(chat_cooldown_duration: Duration, public_ip_limit_per_min: usize) -> Self {
        Self {
            chat_cooldowns: Arc::new(RwLock::new(HashMap::new())),
            ip_buckets: Arc::new(RwLock::new(HashMap::new())),
            chat_cooldown_duration,
            public_ip_limit_per_min,
        }
    }

    /// Strip/escape HTML-dangerous characters to prevent XSS in OBS Overlay & public pages.
    pub fn sanitize_html(input: &str) -> String {
        input
            .chars()
            .filter(|c| !matches!(c, '<' | '>' | '"' | '\'' | '&'))
            .collect::<String>()
            .trim()
            .to_string()
    }

    /// Check per-user chat command cooldown (default 10s per session + tiktok_user_id).
    pub async fn check_and_record_chat_cooldown(
        &self,
        session_id: &str,
        tiktok_user_id: &str,
    ) -> AppResult<()> {
        let key = (session_id.to_string(), tiktok_user_id.to_string());
        let now = Instant::now();

        let mut guard = self.chat_cooldowns.write().await;
        if let Some(last) = guard.get(&key) {
            if now.duration_since(*last) < self.chat_cooldown_duration {
                return Err(AppError::TooManyRequests(
                    "Chat command cooldown active; please wait a few seconds".into(),
                ));
            }
        }
        guard.insert(key, now);
        Ok(())
    }

    /// Check per-IP sliding window rate limit for public claim API (default 10/min).
    pub async fn check_public_ip_rate_limit(&self, ip: &str) -> AppResult<()> {
        let now = Instant::now();
        let window = Duration::from_secs(60);

        let mut guard = self.ip_buckets.write().await;
        let timestamps = guard.entry(ip.to_string()).or_default();
        timestamps.retain(|ts| now.duration_since(*ts) < window);

        if timestamps.len() >= self.public_ip_limit_per_min {
            return Err(AppError::TooManyRequests(
                "Too many claim attempts from this IP; please wait 1 minute".into(),
            ));
        }
        timestamps.push(now);
        Ok(())
    }

    /// Bersihkan entri cooldown dan rate-limit yang sudah kedaluwarsa agar memori tidak tumbuh terus.
    pub async fn cleanup_stale(&self) {
        let now = Instant::now();
        {
            let mut guard = self.chat_cooldowns.write().await;
            let max_age = Duration::from_secs(60);
            guard.retain(|_, ts| now.duration_since(*ts) < max_age);
        }
        {
            let mut guard = self.ip_buckets.write().await;
            let window = Duration::from_secs(120);
            guard.retain(|_, list| {
                list.retain(|ts| now.duration_since(*ts) < window);
                !list.is_empty()
            });
        }
    }

    /// Sanitize XSS characters and apply profanity rules (DB + built-in defaults).
    pub async fn filter_text(
        &self,
        pool: &SqlitePool,
        streamer_id: &str,
        input: &str,
    ) -> AppResult<ModerationOutcome> {
        let sanitized = Self::sanitize_html(input);
        let db_rules = sqlx::query_as::<_, ProfanityWordRow>(
            "SELECT pattern, is_regex, action FROM profanity_words
             WHERE streamer_id IS NULL OR streamer_id = ?",
        )
        .bind(streamer_id)
        .fetch_all(pool)
        .await?;

        Ok(Self::apply_rules(&sanitized, &db_rules))
    }

    fn apply_rules(sanitized: &str, db_rules: &[ProfanityWordRow]) -> ModerationOutcome {
        let mut current = sanitized.to_string();
        let mut was_masked = false;

        // Built-in baseline patterns (profanity + judol spam)
        let default_words = ["anjing", "bangsat", "kontol", "memek", "gacor", "slot88", "judol"];
        for word in default_words {
            let re = Regex::new(&format!(r"(?i)\b{}\b", regex::escape(word))).unwrap();
            if re.is_match(&current) {
                current = re.replace_all(&current, "***").to_string();
                was_masked = true;
            }
        }

        for rule in db_rules {
            let re_res = if rule.is_regex != 0 {
                Regex::new(&rule.pattern)
            } else {
                Regex::new(&format!(r"(?i){}", regex::escape(&rule.pattern)))
            };

            if let Ok(re) = re_res {
                if re.is_match(&current) {
                    if rule.action.eq_ignore_ascii_case("BLOCK") {
                        return ModerationOutcome::Blocked(
                            "Teks mengandung kata yang dilarang".to_string(),
                        );
                    }
                    current = re.replace_all(&current, "***").to_string();
                    was_masked = true;
                }
            }
        }

        if was_masked {
            ModerationOutcome::Masked(current)
        } else {
            ModerationOutcome::Clean(current)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_xss_sanitization() {
        let raw = r#"<script>alert("xss")</script>Budi's&Team"#;
        let clean = ModerationService::sanitize_html(raw);
        assert!(!clean.contains('<'));
        assert!(!clean.contains('>'));
        assert!(!clean.contains('"'));
        assert!(!clean.contains('\''));
        assert!(!clean.contains('&'));
        assert!(clean.contains("Budi"));
    }

    #[test]
    fn test_profanity_mask_and_block() {
        let rules = vec![ProfanityWordRow {
            pattern: "promo_judi".to_string(),
            is_regex: 0,
            action: "BLOCK".to_string(),
        }];

        let masked = ModerationService::apply_rules("Player anjing Pro", &rules);
        assert_eq!(masked, ModerationOutcome::Masked("Player *** Pro".to_string()));

        let blocked = ModerationService::apply_rules("Cek promo_judi disini", &rules);
        assert!(matches!(blocked, ModerationOutcome::Blocked(_)));
    }
}

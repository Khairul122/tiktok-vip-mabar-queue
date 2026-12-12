use regex::Regex;
use std::cmp::Ordering;
use std::sync::OnceLock;

use super::models::{MatchRequeueMode, QueueTier};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueueCandidate {
    pub id: String,
    pub tier: QueueTier,
    pub priority_score: i64,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedGameCommand {
    pub command: String, // "id" or "mabar"
    pub game_id: String,
    pub game_server: Option<String>,
    pub game_nickname: Option<String>,
}

/// Compare two queue candidates within their tier.
/// VIP sorts by `priority_score DESC`, then `sort_order ASC`.
/// REGULAR sorts by `sort_order ASC` (FIFO).
pub fn compare_within_tier(a: &QueueCandidate, b: &QueueCandidate) -> Ordering {
    match (&a.tier, &b.tier) {
        (QueueTier::Vip, QueueTier::Vip) => b
            .priority_score
            .cmp(&a.priority_score)
            .then_with(|| a.sort_order.cmp(&b.sort_order)),
        (QueueTier::Regular, QueueTier::Regular) => a.sort_order.cmp(&b.sort_order),
        (QueueTier::Vip, QueueTier::Regular) => Ordering::Less,
        (QueueTier::Regular, QueueTier::Vip) => Ordering::Greater,
    }
}

/// Select up to `count` candidates from `queued` respecting VIP priority and anti-starvation ratio.
///
/// - If `ratio == 0`: pure VIP first, then REGULAR.
/// - If `ratio > 0`: after `ratio` VIP entries have been selected since the last REGULAR entry,
///   1 REGULAR entry is promoted if available, resetting the counter to 0.
pub fn select_next_candidates(
    queued: &[QueueCandidate],
    vip_served_since_last_regular: u32,
    ratio: u32,
    count: usize,
) -> (Vec<String>, u32) {
    let mut vips: Vec<&QueueCandidate> = queued
        .iter()
        .filter(|c| c.tier == QueueTier::Vip)
        .collect();
    let mut regulars: Vec<&QueueCandidate> = queued
        .iter()
        .filter(|c| c.tier == QueueTier::Regular)
        .collect();

    vips.sort_by(|a, b| compare_within_tier(a, b));
    regulars.sort_by(|a, b| compare_within_tier(a, b));

    let mut vip_idx = 0usize;
    let mut reg_idx = 0usize;
    let mut vip_streak = vip_served_since_last_regular;
    let mut selected = Vec::with_capacity(count);

    while selected.len() < count {
        let has_vip = vip_idx < vips.len();
        let has_reg = reg_idx < regulars.len();

        if !has_vip && !has_reg {
            break;
        }

        if ratio > 0 && vip_streak >= ratio && has_reg {
            selected.push(regulars[reg_idx].id.clone());
            reg_idx += 1;
            vip_streak = 0;
        } else if has_vip {
            selected.push(vips[vip_idx].id.clone());
            vip_idx += 1;
            vip_streak += 1;
        } else if has_reg {
            selected.push(regulars[reg_idx].id.clone());
            reg_idx += 1;
            vip_streak = 0;
        }
    }

    (selected, vip_streak)
}

/// Produce a full ordered list of all `queued` candidates applying the anti-starvation ratio.
pub fn order_queue_with_ratio(queued: &[QueueCandidate], ratio: u32) -> Vec<QueueCandidate> {
    let (ids, _) = select_next_candidates(queued, 0, ratio, queued.len());
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(item) = queued.iter().find(|c| c.id == id) {
            out.push(item.clone());
        }
    }
    out
}

/// Compute the next `sort_order` when re-queueing a multi-match VIP entry after a match finishes.
pub fn compute_requeue_sort_order(
    mode: &MatchRequeueMode,
    min_vip_sort_order: Option<i64>,
    max_sort_order: Option<i64>,
) -> i64 {
    match mode {
        MatchRequeueMode::Consecutive => min_vip_sort_order.unwrap_or(1) - 1,
        MatchRequeueMode::RequeueTail => max_sort_order.unwrap_or(0) + 1,
    }
}

/// Check if an entry can still be placed ON_HOLD.
pub fn can_hold_entry(current_hold_count: i64, max_hold_count: i64) -> bool {
    current_hold_count < max_hold_count
}

/// Parse chat commands `!id <game_id> [nickname]` or `!mabar <game_id> [nickname]`.
/// Supports formats like:
/// - `!id 12345678(9012) BudiML`
/// - `!mabar 87654321(1234) Pro Player`
/// - `!id 12345678 ProPlayer`
/// - `!id Player#1234 Nickname`
pub fn parse_chat_command(text: &str) -> Option<ParsedGameCommand> {
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (cmd, rest) = if let Some(r) = lower.strip_prefix("!id") {
        if !r.is_empty() && !r.starts_with(char::is_whitespace) {
            return None;
        }
        ("id".to_string(), trimmed[3..].trim())
    } else if let Some(r) = lower.strip_prefix("!mabar") {
        if !r.is_empty() && !r.starts_with(char::is_whitespace) {
            return None;
        }
        ("mabar".to_string(), trimmed[6..].trim())
    } else {
        return None;
    };

    if rest.is_empty() {
        return None;
    }

    extract_game_id_and_nick(rest).map(|(game_id, game_server, game_nickname)| ParsedGameCommand {
        command: cmd,
        game_id,
        game_server,
        game_nickname,
    })
}

/// Extract game ID (and optional server in parentheses + optional nickname) from freeform text
/// such as Saweria donation messages: `"Mabar bang 12345678(9012) BudiML"` or `"!id 12345678 Budi"`.
pub fn extract_game_id_from_message(text: &str) -> Option<(String, Option<String>, Option<String>)> {
    static RE_WITH_SERVER: OnceLock<Regex> = OnceLock::new();
    static RE_NUMERIC_ID: OnceLock<Regex> = OnceLock::new();

    if let Some(cmd) = parse_chat_command(text) {
        return Some((cmd.game_id, cmd.game_server, cmd.game_nickname));
    }

    let re_srv = RE_WITH_SERVER
        .get_or_init(|| Regex::new(r"(?i)\b(\d{5,15})\s*\((\d{2,6})\)(?:\s+([^\r\n]{1,32}))?").unwrap());
    if let Some(caps) = re_srv.captures(text) {
        let id = caps.get(1)?.as_str().to_string();
        let srv = caps.get(2).map(|m| m.as_str().to_string());
        let full_id = format!("{}({})", id, srv.as_deref().unwrap_or(""));
        let nick = caps
            .get(3)
            .map(|m| m.as_str().trim().to_string())
            .filter(|s| !s.is_empty());
        return Some((full_id, srv, nick));
    }

    let re_num = RE_NUMERIC_ID
        .get_or_init(|| Regex::new(r"(?i)(?:id\s*[:=]?\s*|mabar\s+)(\d{5,15})(?:\s+([^\r\n]{1,32}))?").unwrap());
    if let Some(caps) = re_num.captures(text) {
        let id = caps.get(1)?.as_str().to_string();
        let nick = caps
            .get(2)
            .map(|m| m.as_str().trim().to_string())
            .filter(|s| !s.is_empty());
        return Some((id, None, nick));
    }

    None
}

fn extract_game_id_and_nick(rest: &str) -> Option<(String, Option<String>, Option<String>)> {
    static RE_PARENS: OnceLock<Regex> = OnceLock::new();
    let re = RE_PARENS.get_or_init(|| Regex::new(r"^(\S+?)\((\d{2,6})\)(?:\s+(.+))?$").unwrap());

    if let Some(caps) = re.captures(rest) {
        let base_id = caps.get(1)?.as_str();
        let srv = caps.get(2)?.as_str().to_string();
        let full_id = format!("{}({})", base_id, srv);
        let nick = caps
            .get(3)
            .map(|m| m.as_str().trim().to_string())
            .filter(|s| !s.is_empty());
        return Some((full_id, Some(srv), nick));
    }

    let mut parts = rest.splitn(2, char::is_whitespace);
    let game_id = parts.next()?.trim().to_string();
    if game_id.len() < 3 || game_id.len() > 64 {
        return None;
    }
    let nick = parts
        .next()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    Some((game_id, None, nick))
}

/// Mask a TikTok `@username` for public queue display (e.g. `@budi_gaming` -> `@bu***ng`).
pub fn mask_username(handle: &str) -> String {
    let trimmed = handle.trim();
    let without_at = trimmed.strip_prefix('@').unwrap_or(trimmed);
    let chars: Vec<char> = without_at.chars().collect();
    if chars.len() <= 3 {
        return format!("@{}***", chars.first().copied().unwrap_or('*'));
    }
    let prefix: String = chars.iter().take(2).collect();
    let suffix: String = chars.iter().skip(chars.len() - 2).collect();
    format!("@{}***{}", prefix, suffix)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(id: &str, tier: QueueTier, score: i64, order: i64) -> QueueCandidate {
        QueueCandidate {
            id: id.to_string(),
            tier,
            priority_score: score,
            sort_order: order,
        }
    }

    #[test]
    fn test_vip_always_precedes_regular_when_ratio_zero() {
        let queue = vec![
            cand("r1", QueueTier::Regular, 0, 1),
            cand("v1", QueueTier::Vip, 100, 2),
            cand("r2", QueueTier::Regular, 0, 3),
            cand("v2", QueueTier::Vip, 200, 4),
        ];

        let (picked, _) = select_next_candidates(&queue, 0, 0, 4);
        assert_eq!(picked, vec!["v2", "v1", "r1", "r2"]);
    }

    #[test]
    fn test_ratio_3_to_1_anti_starvation() {
        let queue = vec![
            cand("v1", QueueTier::Vip, 100, 1),
            cand("v2", QueueTier::Vip, 100, 2),
            cand("v3", QueueTier::Vip, 100, 3),
            cand("v4", QueueTier::Vip, 100, 4),
            cand("r1", QueueTier::Regular, 0, 1),
            cand("r2", QueueTier::Regular, 0, 2),
        ];

        let (picked, streak) = select_next_candidates(&queue, 0, 3, 6);
        assert_eq!(picked, vec!["v1", "v2", "v3", "r1", "v4", "r2"]);
        assert_eq!(streak, 0);
    }

    #[test]
    fn test_requeue_consecutive_vs_tail() {
        let consec = compute_requeue_sort_order(&MatchRequeueMode::Consecutive, Some(5), Some(20));
        let tail = compute_requeue_sort_order(&MatchRequeueMode::RequeueTail, Some(5), Some(20));
        assert_eq!(consec, 4);
        assert_eq!(tail, 21);
    }

    #[test]
    fn test_parse_mabar_and_id_commands() {
        let c1 = parse_chat_command("!id 12345678(9012) BudiML").unwrap();
        assert_eq!(c1.command, "id");
        assert_eq!(c1.game_id, "12345678(9012)");
        assert_eq!(c1.game_server.as_deref(), Some("9012"));
        assert_eq!(c1.game_nickname.as_deref(), Some("BudiML"));

        let c2 = parse_chat_command("!mabar 87654321(1234) Pro Player").unwrap();
        assert_eq!(c2.command, "mabar");
        assert_eq!(c2.game_id, "87654321(1234)");
        assert_eq!(c2.game_nickname.as_deref(), Some("Pro Player"));

        assert!(parse_chat_command("!mabar").is_none());
        assert!(parse_chat_command("halo bang").is_none());
    }
}

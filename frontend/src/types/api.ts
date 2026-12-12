export type SessionStatus = "DRAFT" | "LIVE" | "PAUSED" | "ENDED";
export type QueueTier = "VIP" | "REGULAR";
export type QueueStatus =
  | "WAITING_CLAIM"
  | "QUEUED"
  | "CALLED"
  | "IN_MATCH"
  | "ON_HOLD"
  | "SKIPPED"
  | "COMPLETED"
  | "CANCELLED";
export type MatchRequeueMode = "consecutive" | "requeue_tail";
export type AccountType = "streamer" | "moderator";
export type UserRole = "STREAMER" | "MODERATOR";

export interface AuthClaims {
  sub: string;
  streamer_id: string;
  streamer_slug: string;
  role: UserRole | string;
  username: string;
  overlay_token: string | null;
}

export interface LoginPayload {
  account_type: AccountType;
  streamer_slug?: string;
  username: string;
  password: string;
}

export interface RegisterPayload {
  username: string;
  display_name: string;
  slug?: string;
  tiktok_unique_id: string;
  password: string;
}

export interface CheckSlugResponse {
  slug: string;
  available: boolean;
  reason: string | null;
}

export interface LoginResponse {
  token: string;
  role: UserRole | string;
  streamer_id: string;
  streamer_slug: string;
  username: string;
  display_name: string;
  overlay_token: string | null;
}

export interface StreamerProfile {
  id: string;
  username: string;
  slug: string;
  display_name: string;
  tiktok_unique_id: string;
  overlay_token: string;
  webhook_key: string;
}

export interface UpdateProfilePayload {
  display_name?: string;
  slug?: string;
  tiktok_unique_id?: string;
}

export interface SecretStatus {
  configured: boolean;
  masked_preview: string | null;
}

export interface IntegrationsResponse {
  webhook_key: string;
  tiktok_ingestor_enabled: boolean;
  tiktok_euler_override: boolean;
  ingestor_status: "STOPPED" | "CONNECTING" | "CONNECTED" | "DEGRADED" | "STREAM_ENDED" | string;
  ingestor_last_error: string | null;
  ingestor_last_heartbeat_at: string | null;
  saweria: SecretStatus;
  tikfinity: SecretStatus;
  sociabuzz: SecretStatus;
}

export interface UpdateIntegrationsPayload {
  tiktok_ingestor_enabled?: boolean;
  tiktok_euler_override?: boolean;
  saweria_stream_key?: string;
  tikfinity_secret?: string;
  sociabuzz_token?: string;
}

export interface RawIngestionEventView {
  id: string;
  streamer_id: string;
  source: string;
  external_event_id: string | null;
  payload_json: string;
  processed_status: "PROCESSED" | "IGNORED" | "FAILED" | string;
  error_message: string | null;
  received_at: string;
}

export interface ModeratorView {
  id: string;
  streamer_id: string;
  username: string;
  display_name: string;
  token_version: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface CreateModeratorPayload {
  username: string;
  display_name: string;
  password: string;
}

export interface UpdateModeratorPayload {
  display_name?: string;
  password?: string;
  is_active?: boolean;
}

export interface ProfanityWord {
  id: string;
  streamer_id: string | null;
  pattern: string;
  is_regex: number;
  action: "BLOCK" | "MASK" | string;
  created_at: string;
}

export interface CreateProfanityWordPayload {
  pattern: string;
  is_regex?: boolean;
  action?: "BLOCK" | "MASK";
}

export interface StreamSession {
  id: string;
  streamer_id: string;
  session_code: string;
  title: string;
  game_name: string;
  party_size: number;
  status: SessionStatus | string;
  regular_queue_open: number;
  max_regular_queue: number;
  vip_to_regular_ratio: number;
  afk_timeout_sec: number;
  max_hold_count: number;
  skip_consumes_match: number;
  match_requeue_mode: MatchRequeueMode | string;
  carried_from_session_id: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface VipPackage {
  id: string;
  streamer_id: string;
  source_type: string;
  trigger_key: string;
  min_amount: number;
  label: string;
  tier_weight: number;
  matches_granted: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface QueueEntryView {
  id: string;
  streamer_id: string;
  session_id: string;
  player_id: string;
  entitlement_id: string | null;
  tier: QueueTier | string;
  priority_score: number;
  sort_order: number;
  game_id_snapshot: string | null;
  game_nickname_snapshot: string | null;
  game_server_snapshot: string | null;
  status: QueueStatus | string;
  hold_count: number;
  called_at: string | null;
  afk_deadline_at: string | null;
  matched_at: string | null;
  completed_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  tiktok_unique_id: string | null;
  display_name: string;
  matches_total: number | null;
  matches_remaining: number | null;
  claim_code: string | null;
}

export interface QueueSnapshot {
  session: StreamSession;
  in_match: QueueEntryView[];
  called: QueueEntryView[];
  queued: QueueEntryView[];
  on_hold: QueueEntryView[];
  waiting_claim: QueueEntryView[];
}

export interface PublicQueueItem {
  position: number;
  tier: QueueTier | string;
  display_name: string;
  tiktok_unique_id_masked: string | null;
  game_nickname: string | null;
  status: QueueStatus | string;
  matches_remaining: number | null;
  afk_deadline_at: string | null;
  estimated_wait_minutes: number;
}

export interface PublicActiveSession {
  id: string;
  session_code: string;
  title: string;
  game_name: string;
  status: string;
  regular_queue_open: boolean;
}

export interface PublicQueueSnapshot {
  streamer_slug: string;
  streamer_display_name: string;
  active_session: PublicActiveSession | null;
  in_match: PublicQueueItem[];
  called: PublicQueueItem[];
  queued: PublicQueueItem[];
  waiting_claim_count: number;
}

export interface OverlayStandbyPayload {
  streamer_slug: string;
  streamer_display_name: string;
  active_session: null;
}

export interface CarryOverResult {
  ended_session: StreamSession;
  new_session: StreamSession | null;
  carried_entries: number;
}

export interface ServerWsMessage<T = unknown> {
  type:
    | "queue.snapshot"
    | "overlay.standby"
    | "queue.entry_added"
    | "queue.entry_updated"
    | "queue.entry_called"
    | "queue.entry_hold"
    | "queue.entry_skipped"
    | "queue.afk_tick"
    | "queue.afk_expired"
    | "match.started"
    | "match.finished"
    | "alert.vip_joined"
    | "ingestor.status"
    | string;
  session_id: string;
  timestamp: string;
  payload: T;
}

export interface AfkTickPayload {
  entry_id: string;
  remaining_sec: number;
}

export interface VipJoinedAlertPayload {
  display_name: string;
  package_label: string;
  matches_total: number;
  status: string;
  claim_code?: string | null;
}

export interface IngestorStatusPayload {
  source: string;
  status: string;
  message?: string | null;
}

export interface CreateSessionPayload {
  title: string;
  game_name: string;
  session_code?: string;
  party_size?: number;
  regular_queue_open?: boolean;
  max_regular_queue?: number;
  vip_to_regular_ratio?: number;
  afk_timeout_sec?: number;
  max_hold_count?: number;
  skip_consumes_match?: boolean;
  match_requeue_mode?: MatchRequeueMode;
}

export interface UpdateSessionPayload {
  title?: string;
  game_name?: string;
  party_size?: number;
  status?: SessionStatus;
  regular_queue_open?: boolean;
  max_regular_queue?: number;
  vip_to_regular_ratio?: number;
  afk_timeout_sec?: number;
  max_hold_count?: number;
  skip_consumes_match?: boolean;
  match_requeue_mode?: MatchRequeueMode;
}

export interface ManualQueuePayload {
  display_name: string;
  tiktok_unique_id?: string;
  game_id?: string;
  game_nickname?: string;
  game_server?: string;
  tier: QueueTier;
  matches_total?: number;
  priority_score?: number;
  notes?: string;
}

export interface CreatePackagePayload {
  source_type: string;
  trigger_key: string;
  min_amount?: number;
  label: string;
  tier_weight?: number;
  matches_granted: number;
}

export interface UpdatePackagePayload {
  trigger_key?: string;
  min_amount?: number;
  label?: string;
  tier_weight?: number;
  matches_granted?: number;
  is_active?: boolean;
}

export interface PublicClaimPayload {
  claim_code: string;
  game_id: string;
  game_nickname?: string;
  game_server?: string;
}

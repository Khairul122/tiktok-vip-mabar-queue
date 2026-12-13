import type {
  AuthClaims,
  CarryOverResult,
  CheckSlugResponse,
  CreateModeratorPayload,
  CreatePackagePayload,
  CreateProfanityWordPayload,
  CreateSessionPayload,
  IntegrationsResponse,
  LoginPayload,
  LoginResponse,
  ManualQueuePayload,
  ModeratorView,
  ProfanityWord,
  PublicClaimPayload,
  PublicQueueSnapshot,
  QueueEntryView,
  QueueSnapshot,
  RawIngestionEventView,
  RegisterPayload,
  StreamerProfile,
  StreamSession,
  UpdateIntegrationsPayload,
  UpdateModeratorPayload,
  UpdatePackagePayload,
  UpdateProfilePayload,
  UpdateSessionPayload,
  VipPackage,
} from "../types/api";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const TOKEN_STORAGE_KEY = "mabar_auth_token";
const PROFILE_STORAGE_KEY = "mabar_auth_profile";

export interface StoredAuthProfile {
  role: string;
  streamer_id: string;
  streamer_slug: string;
  username: string;
  display_name: string;
  overlay_token: string | null;
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getStoredProfile(): StoredAuthProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredAuthProfile) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(res: LoginResponse): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
  localStorage.setItem(
    PROFILE_STORAGE_KEY,
    JSON.stringify({
      role: res.role,
      streamer_id: res.streamer_id,
      streamer_slug: res.streamer_slug,
      username: res.username,
      display_name: res.display_name,
      overlay_token: res.overlay_token,
    } satisfies StoredAuthProfile)
  );
}

export function updateStoredProfile(patch: Partial<StoredAuthProfile>): void {
  const current = getStoredProfile();
  if (!current) return;
  localStorage.setItem(
    PROFILE_STORAGE_KEY,
    JSON.stringify({ ...current, ...patch })
  );
}

export function clearAuthSession(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(PROFILE_STORAGE_KEY);
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

async function request<T>(
  path: string,
  options: RequestInit & { auth?: boolean } = {}
): Promise<T> {
  const { auth = false, headers, ...rest } = options;
  const finalHeaders = new Headers(headers);
  if (!finalHeaders.has("Content-Type") && rest.body) {
    finalHeaders.set("Content-Type", "application/json");
  }
  if (auth) {
    const token = getStoredToken();
    if (token) {
      finalHeaders.set("Authorization", `Bearer ${token}`);
    }
  }

  const targetUrl = path.startsWith("http") ? path : `${API_BASE_URL}${path}`;
  const response = await fetch(targetUrl, {
    ...rest,
    headers: finalHeaders,
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errObj =
      parsed && typeof parsed === "object"
        ? (parsed as { error?: string; message?: string })
        : {};
    throw new ApiError(
      response.status,
      errObj.error ?? "HTTP_ERROR",
      errObj.message ?? `Permintaan gagal (${response.status})`
    );
  }

  return parsed as T;
}

export const api = {
  // ── Auth Multi-Tenant ──────────────────────────────────────────────────────
  register(payload: RegisterPayload): Promise<LoginResponse> {
    return request<LoginResponse>("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  checkSlug(slug: string): Promise<CheckSlugResponse> {
    return request<CheckSlugResponse>(
      `/api/v1/auth/check-slug?slug=${encodeURIComponent(slug)}`
    );
  },

  login(payload: LoginPayload): Promise<LoginResponse> {
    return request<LoginResponse>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  logout(): Promise<{ logged_out: boolean }> {
    return request<{ logged_out: boolean }>("/api/v1/auth/logout", {
      method: "POST",
      auth: true,
    });
  },

  me(): Promise<AuthClaims> {
    return request<AuthClaims>("/api/v1/auth/me", { auth: true });
  },

  // ── Streamer Profile, Tokens, Integrations & Moderators ────────────────────
  getStreamerProfile(): Promise<StreamerProfile> {
    return request<StreamerProfile>("/api/v1/streamer/profile", { auth: true });
  },

  updateStreamerProfile(payload: UpdateProfilePayload): Promise<StreamerProfile> {
    return request<StreamerProfile>("/api/v1/streamer/profile", {
      method: "PATCH",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  rotateOverlayToken(): Promise<{ overlay_token: string }> {
    return request<{ overlay_token: string }>("/api/v1/streamer/tokens/rotate-overlay", {
      method: "POST",
      auth: true,
    });
  },

  rotateWebhookKey(): Promise<{ webhook_key: string }> {
    return request<{ webhook_key: string }>("/api/v1/streamer/tokens/rotate-webhook", {
      method: "POST",
      auth: true,
    });
  },

  getIntegrations(): Promise<IntegrationsResponse> {
    return request<IntegrationsResponse>("/api/v1/streamer/integrations", { auth: true });
  },

  updateIntegrations(payload: UpdateIntegrationsPayload): Promise<IntegrationsResponse> {
    return request<IntegrationsResponse>("/api/v1/streamer/integrations", {
      method: "PUT",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  startIngestor(): Promise<{ status: string; tiktok_unique_id?: string; warning?: string }> {
    return request("/api/v1/streamer/ingestor/start", {
      method: "POST",
      auth: true,
    });
  },

  stopIngestor(): Promise<{ status: string }> {
    return request("/api/v1/streamer/ingestor/stop", {
      method: "POST",
      auth: true,
    });
  },

  listIngestionLogs(): Promise<RawIngestionEventView[]> {
    return request<RawIngestionEventView[]>("/api/v1/streamer/ingestion-logs", {
      auth: true,
    });
  },

  listModerators(): Promise<ModeratorView[]> {
    return request<ModeratorView[]>("/api/v1/streamer/moderators", { auth: true });
  },

  createModerator(payload: CreateModeratorPayload): Promise<ModeratorView> {
    return request<ModeratorView>("/api/v1/streamer/moderators", {
      method: "POST",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  updateModerator(id: string, payload: UpdateModeratorPayload): Promise<ModeratorView> {
    return request<ModeratorView>(`/api/v1/streamer/moderators/${id}`, {
      method: "PATCH",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  deleteModerator(id: string): Promise<{ deleted: boolean; id: string }> {
    return request<{ deleted: boolean; id: string }>(`/api/v1/streamer/moderators/${id}`, {
      method: "DELETE",
      auth: true,
    });
  },

  // ── Sessions, Packages & Profanity ─────────────────────────────────────────
  listSessions(): Promise<StreamSession[]> {
    return request<StreamSession[]>("/api/v1/sessions", { auth: true });
  },

  createSession(payload: CreateSessionPayload): Promise<StreamSession> {
    return request<StreamSession>("/api/v1/sessions", {
      method: "POST",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  updateSession(
    sessionId: string,
    payload: UpdateSessionPayload
  ): Promise<StreamSession> {
    return request<StreamSession>(`/api/v1/sessions/${sessionId}`, {
      method: "PATCH",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  endSession(
    sessionId: string,
    carryOverToNewTitle?: string
  ): Promise<CarryOverResult> {
    return request<CarryOverResult>(`/api/v1/sessions/${sessionId}/end`, {
      method: "POST",
      auth: true,
      body: JSON.stringify({
        carry_over_to_new_title: carryOverToNewTitle?.trim() || null,
      }),
    });
  },

  listPackages(): Promise<VipPackage[]> {
    return request<VipPackage[]>("/api/v1/packages", { auth: true });
  },

  createPackage(payload: CreatePackagePayload): Promise<VipPackage> {
    return request<VipPackage>("/api/v1/packages", {
      method: "POST",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  updatePackage(
    packageId: string,
    payload: UpdatePackagePayload
  ): Promise<VipPackage> {
    return request<VipPackage>(`/api/v1/packages/${packageId}`, {
      method: "PATCH",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  deletePackage(packageId: string): Promise<{ deleted: boolean; id: string }> {
    return request<{ deleted: boolean; id: string }>(`/api/v1/packages/${packageId}`, {
      method: "DELETE",
      auth: true,
    });
  },

  listProfanityWords(): Promise<ProfanityWord[]> {
    return request<ProfanityWord[]>("/api/v1/profanity-words", { auth: true });
  },

  createProfanityWord(payload: CreateProfanityWordPayload): Promise<ProfanityWord> {
    return request<ProfanityWord>("/api/v1/profanity-words", {
      method: "POST",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  deleteProfanityWord(wordId: string): Promise<{ deleted: boolean; id: string }> {
    return request<{ deleted: boolean; id: string }>(`/api/v1/profanity-words/${wordId}`, {
      method: "DELETE",
      auth: true,
    });
  },

  banPlayer(
    playerId: string,
    reason?: string
  ): Promise<{ banned: boolean; player_id: string }> {
    return request(`/api/v1/players/${playerId}/ban`, {
      method: "POST",
      auth: true,
      body: JSON.stringify({ reason: reason?.trim() || null }),
    });
  },

  unbanPlayer(
    playerId: string
  ): Promise<{ banned: boolean; player_id: string }> {
    return request(`/api/v1/players/${playerId}/ban`, {
      method: "DELETE",
      auth: true,
    });
  },

  // ── Queue Operations ───────────────────────────────────────────────────────
  getQueue(sessionId: string): Promise<QueueSnapshot> {
    return request<QueueSnapshot>(`/api/v1/sessions/${sessionId}/queue`, {
      auth: true,
    });
  },

  addManualEntry(
    sessionId: string,
    payload: ManualQueuePayload
  ): Promise<QueueEntryView> {
    return request<QueueEntryView>(
      `/api/v1/sessions/${sessionId}/queue/manual`,
      {
        method: "POST",
        auth: true,
        body: JSON.stringify(payload),
      }
    );
  },

  callNext(sessionId: string, count: number): Promise<QueueEntryView[]> {
    return request<QueueEntryView[]>(
      `/api/v1/sessions/${sessionId}/queue/call-next`,
      {
        method: "POST",
        auth: true,
        body: JSON.stringify({ count }),
      }
    );
  },

  batchStart(sessionId: string, entryIds: string[]): Promise<QueueEntryView[]> {
    return request<QueueEntryView[]>(
      `/api/v1/sessions/${sessionId}/matches/start`,
      {
        method: "POST",
        auth: true,
        body: JSON.stringify({ entry_ids: entryIds }),
      }
    );
  },

  finishMatch(sessionId: string): Promise<QueueEntryView[]> {
    return request<QueueEntryView[]>(
      `/api/v1/sessions/${sessionId}/matches/finish`,
      {
        method: "POST",
        auth: true,
      }
    );
  },

  startEntry(entryId: string): Promise<QueueEntryView> {
    return request<QueueEntryView>(`/api/v1/entries/${entryId}/start`, {
      method: "POST",
      auth: true,
    });
  },

  holdEntry(entryId: string): Promise<QueueEntryView> {
    return request<QueueEntryView>(`/api/v1/entries/${entryId}/hold`, {
      method: "POST",
      auth: true,
    });
  },

  requeueEntry(entryId: string): Promise<QueueEntryView> {
    return request<QueueEntryView>(`/api/v1/entries/${entryId}/requeue`, {
      method: "POST",
      auth: true,
    });
  },

  skipEntry(entryId: string): Promise<QueueEntryView> {
    return request<QueueEntryView>(`/api/v1/entries/${entryId}/skip`, {
      method: "POST",
      auth: true,
    });
  },

  updateEntry(
    entryId: string,
    payload: {
      game_id_snapshot?: string;
      game_nickname_snapshot?: string;
      game_server_snapshot?: string;
      sort_order?: number;
    }
  ): Promise<QueueEntryView> {
    return request<QueueEntryView>(`/api/v1/entries/${entryId}`, {
      method: "PATCH",
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  // ── Public Queue & Claim (Permanent per streamer_slug) ────────────────────
  getPublicQueue(streamerSlug: string): Promise<PublicQueueSnapshot> {
    return request<PublicQueueSnapshot>(
      `/api/v1/public/streamers/${encodeURIComponent(streamerSlug)}/queue`
    );
  },

  claimPublicCode(
    streamerSlug: string,
    payload: PublicClaimPayload
  ): Promise<QueueEntryView> {
    return request<QueueEntryView>(
      `/api/v1/public/streamers/${encodeURIComponent(streamerSlug)}/claim`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  },
};

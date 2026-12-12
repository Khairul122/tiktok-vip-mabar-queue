export type LiveSource =
  | "tiktok_sidecar"
  | "tiktok_native"
  | "tikfinity"
  | "saweria"
  | "socia_buzz";

export type LiveEventKind = "gift" | "chat" | "donation" | "join" | "status";

export interface NormalizedLiveEvent {
  streamer_id: string;
  source: LiveSource;
  kind: LiveEventKind;
  external_tx_id: string;
  tiktok_user_id: string | null;
  tiktok_unique_id: string | null;
  display_name: string;
  item_id: string | null;
  item_name: string | null;
  coin_value: number;
  amount_idr: number;
  repeat_count: number;
  message: string | null;
  raw_payload_json: string;
  occurred_at: string;
}

export interface RawTikTokUser {
  userId?: string | number;
  uniqueId?: string;
  nickname?: string;
}

export interface RawTikTokChatEvent {
  msgId?: string | number;
  userId?: string | number;
  uniqueId?: string;
  nickname?: string;
  comment?: string;
  user?: RawTikTokUser;
}

export interface RawTikTokGiftEvent {
  msgId?: string | number;
  groupId?: string | number;
  userId?: string | number;
  uniqueId?: string;
  nickname?: string;
  giftId?: string | number;
  giftName?: string;
  diamondCount?: number;
  repeatCount?: number;
  repeatEnd?: boolean;
  giftType?: number;
  user?: RawTikTokUser;
}

/**
 * Tracks combo/streak gifts so a single streak is never double-counted.
 * Returns the delta repeat count to grant when `repeatEnd` is true (or non-streak gift),
 * or `null` if the streak is still in progress and should wait.
 */
export class GiftStreakTracker {
  private lastCounted = new Map<string, number>();

  public resolveDelta(ev: RawTikTokGiftEvent): { txId: string; repeatDelta: number } | null {
    const msgId = String(ev.msgId ?? `${Date.now()}`);
    const groupKey = ev.groupId ? `${ev.userId ?? ev.user?.userId ?? "u"}_${ev.groupId}` : msgId;
    const count = Math.max(1, Number(ev.repeatCount ?? 1));
    const isStreakType = ev.giftType === 1;

    if (isStreakType && !ev.repeatEnd) {
      return null;
    }

    const prev = this.lastCounted.get(groupKey) ?? 0;
    const delta = count - prev;
    if (delta <= 0) {
      return null;
    }

    this.lastCounted.set(groupKey, count);
    if (this.lastCounted.size > 5000) {
      const firstKey = this.lastCounted.keys().next().value;
      if (firstKey !== undefined) {
        this.lastCounted.delete(firstKey);
      }
    }

    return {
      txId: `${groupKey}_${count}`,
      repeatDelta: delta,
    };
  }
}

export function normalizeChatEvent(
  streamerId: string,
  ev: RawTikTokChatEvent
): NormalizedLiveEvent {
  const userId = ev.userId ?? ev.user?.userId;
  const uniqueId = ev.uniqueId ?? ev.user?.uniqueId ?? null;
  const nickname = ev.nickname ?? ev.user?.nickname ?? uniqueId ?? "TikTok User";

  return {
    streamer_id: streamerId,
    source: "tiktok_sidecar",
    kind: "chat",
    external_tx_id: `chat_${String(ev.msgId ?? `${Date.now()}_${Math.random()}`)}`,
    tiktok_user_id: userId !== undefined ? String(userId) : null,
    tiktok_unique_id: uniqueId ? (uniqueId.startsWith("@") ? uniqueId : `@${uniqueId}`) : null,
    display_name: nickname,
    item_id: null,
    item_name: null,
    coin_value: 0,
    amount_idr: 0,
    repeat_count: 1,
    message: ev.comment ?? null,
    raw_payload_json: JSON.stringify(ev),
    occurred_at: new Date().toISOString(),
  };
}

export function normalizeGiftEvent(
  streamerId: string,
  ev: RawTikTokGiftEvent,
  txId: string,
  repeatDelta: number
): NormalizedLiveEvent {
  const userId = ev.userId ?? ev.user?.userId;
  const uniqueId = ev.uniqueId ?? ev.user?.uniqueId ?? null;
  const nickname = ev.nickname ?? ev.user?.nickname ?? uniqueId ?? "TikTok Supporter";

  return {
    streamer_id: streamerId,
    source: "tiktok_sidecar",
    kind: "gift",
    external_tx_id: txId,
    tiktok_user_id: userId !== undefined ? String(userId) : null,
    tiktok_unique_id: uniqueId ? (uniqueId.startsWith("@") ? uniqueId : `@${uniqueId}`) : null,
    display_name: nickname,
    item_id: ev.giftId !== undefined ? String(ev.giftId) : null,
    item_name: ev.giftName ?? null,
    coin_value: Number(ev.diamondCount ?? 0),
    amount_idr: 0,
    repeat_count: repeatDelta,
    message: null,
    raw_payload_json: JSON.stringify(ev),
    occurred_at: new Date().toISOString(),
  };
}

export function normalizeStatusEvent(
  streamerId: string,
  status:
    | "INGESTOR_CONNECTED"
    | "INGESTOR_CONNECTING"
    | "INGESTOR_DEGRADED"
    | "INGESTOR_STREAM_ENDED"
    | "INGESTOR_STOPPED",
  message: string
): NormalizedLiveEvent {
  return {
    streamer_id: streamerId,
    source: "tiktok_sidecar",
    kind: "status",
    external_tx_id: `status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    tiktok_user_id: null,
    tiktok_unique_id: null,
    display_name: "System Ingestor",
    item_id: null,
    item_name: status,
    coin_value: 0,
    amount_idr: 0,
    repeat_count: 1,
    message,
    raw_payload_json: JSON.stringify({ status, message }),
    occurred_at: new Date().toISOString(),
  };
}

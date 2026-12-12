import type { EventEmitter } from "node:events";
import { TikTokLiveConnection } from "tiktok-live-connector";
import type { EventForwarder } from "./forwarder.js";
import {
  GiftStreakTracker,
  normalizeChatEvent,
  normalizeGiftEvent,
  normalizeStatusEvent,
  type RawTikTokChatEvent,
  type RawTikTokGiftEvent,
} from "./normalizer.js";

export type RoomState =
  | "IDLE"
  | "CONNECTING"
  | "CONNECTED"
  | "DEGRADED"
  | "STREAM_ENDED"
  | "STOPPED";

export interface RoomWorkerStatus {
  streamer_id: string;
  tiktok_unique_id: string;
  state: RoomState;
  last_error: string | null;
  updated_at: string;
}

export class RoomWorker {
  public readonly streamerId: string;
  public readonly tiktokUniqueId: string;
  private readonly forwarder: EventForwarder;
  private readonly streakTracker = new GiftStreakTracker();
  private readonly scheduleConnect: () => Promise<void>;
  private readonly proxyUrl?: string;

  private state: RoomState = "IDLE";
  private lastError: string | null = null;
  private updatedAt: string = new Date().toISOString();
  private stopping = false;
  private activeConn: TikTokLiveConnection | null = null;

  constructor(params: {
    streamerId: string;
    tiktokUniqueId: string;
    forwarder: EventForwarder;
    scheduleConnect: () => Promise<void>;
    proxyUrl?: string;
  }) {
    this.streamerId = params.streamerId;
    this.tiktokUniqueId = params.tiktokUniqueId;
    this.forwarder = params.forwarder;
    this.scheduleConnect = params.scheduleConnect;
    this.proxyUrl = params.proxyUrl;
  }

  public getStatus(): RoomWorkerStatus {
    return {
      streamer_id: this.streamerId,
      tiktok_unique_id: this.tiktokUniqueId,
      state: this.state,
      last_error: this.lastError,
      updated_at: this.updatedAt,
    };
  }

  public start(): void {
    void this.runLoop();
  }

  public async stop(): Promise<void> {
    this.stopping = true;
    this.setState("STOPPED", null);
    if (this.activeConn) {
      try {
        await this.activeConn.disconnect();
      } catch {
        // ignore disconnect errors on shutdown
      }
      this.activeConn = null;
    }
  }

  private setState(state: RoomState, error: string | null): void {
    this.state = state;
    this.lastError = error;
    this.updatedAt = new Date().toISOString();
  }

  private isStreamEndedError(msg: string): boolean {
    const lower = msg.toLowerCase();
    return (
      lower.includes("not live") ||
      lower.includes("offline") ||
      lower.includes("stream has ended") ||
      lower.includes("live has ended") ||
      lower.includes("user is not hosting")
    );
  }

  private formatHelpfulError(msg: string): string {
    const lower = msg.toLowerCase();
    if (lower.includes("429") || lower.includes("rate limit") || lower.includes("blocked")) {
      return `Koneksi TikTok dibatasi (rate-limit/429): ${msg}. Anda tetap dapat menerima antrian VIP via webhook TikFinity/Saweria/SociaBuzz.`;
    }
    return `Koneksi TikTok terganggu: ${msg}`;
  }

  private async runLoop(): Promise<void> {
    let backoffMs = 2000;
    const maxBackoffMs = 60000;
    const cleanHandle = this.tiktokUniqueId.replace(/^@+/, "");

    while (!this.stopping) {
      await this.scheduleConnect();
      if (this.stopping) break;

      this.setState("CONNECTING", null);

      const webClientOptions: Record<string, unknown> = {};
      if (this.proxyUrl) {
        webClientOptions.proxy = this.proxyUrl;
      }

      const conn = new TikTokLiveConnection(cleanHandle, {
        processInitialData: false,
        enableExtendedGiftInfo: true,
        ...(Object.keys(webClientOptions).length > 0 ? { webClientOptions } : {}),
      });
      this.activeConn = conn;
      const emitter = conn as unknown as EventEmitter;

      let streamEnded = false;

      emitter.on("chat", (data: RawTikTokChatEvent) => {
        if (this.stopping) return;
        const normalized = normalizeChatEvent(this.streamerId, data);
        void this.forwarder.forward(normalized);
      });

      emitter.on("gift", (data: RawTikTokGiftEvent) => {
        if (this.stopping) return;
        const resolved = this.streakTracker.resolveDelta(data);
        if (!resolved) return;
        const normalized = normalizeGiftEvent(
          this.streamerId,
          data,
          resolved.txId,
          resolved.repeatDelta
        );
        void this.forwarder.forward(normalized);
      });

      emitter.on("streamEnd", () => {
        streamEnded = true;
      });

      try {
        const roomState = await conn.connect();
        if (this.stopping) {
          await conn.disconnect();
          break;
        }
        backoffMs = 2000;
        this.setState("CONNECTED", null);
        console.info(
          `[room:${this.streamerId}] connected to @${cleanHandle} (roomId=${roomState.roomId ?? "unknown"})`
        );
        await this.forwarder.forward(
          normalizeStatusEvent(
            this.streamerId,
            "INGESTOR_CONNECTED",
            `Connected to @${cleanHandle}`
          )
        );

        await new Promise<void>((resolve) => {
          emitter.once("disconnected", () => resolve());
          emitter.once("streamEnd", () => {
            streamEnded = true;
            resolve();
          });
        });

        if (this.stopping) break;

        if (streamEnded) {
          const msg = `Live @${cleanHandle} telah berakhir (streamEnd).`;
          this.setState("STREAM_ENDED", msg);
          await this.forwarder.forward(
            normalizeStatusEvent(this.streamerId, "INGESTOR_STREAM_ENDED", msg)
          );
          break;
        }

        const msg = `Terputus dari room @${cleanHandle}, mencoba menyambung ulang...`;
        this.setState("DEGRADED", msg);
        await this.forwarder.forward(
          normalizeStatusEvent(this.streamerId, "INGESTOR_DEGRADED", msg)
        );
      } catch (err) {
        if (this.stopping) break;
        const rawMsg = err instanceof Error ? err.message : String(err);

        if (this.isStreamEndedError(rawMsg)) {
          const msg = `Streamer @${cleanHandle} sedang tidak LIVE (${rawMsg}).`;
          console.warn(`[room:${this.streamerId}] ${msg}`);
          this.setState("STREAM_ENDED", msg);
          await this.forwarder.forward(
            normalizeStatusEvent(this.streamerId, "INGESTOR_STREAM_ENDED", msg)
          );
          break;
        }

        const helpful = this.formatHelpfulError(rawMsg);
        console.error(`[room:${this.streamerId}] ${helpful}`);
        this.setState("DEGRADED", helpful);
        await this.forwarder.forward(
          normalizeStatusEvent(this.streamerId, "INGESTOR_DEGRADED", helpful)
        );
      } finally {
        this.activeConn = null;
      }

      if (this.stopping) break;
      await new Promise((r) => setTimeout(r, backoffMs));
      backoffMs = Math.min(backoffMs * 2, maxBackoffMs);
    }
  }
}

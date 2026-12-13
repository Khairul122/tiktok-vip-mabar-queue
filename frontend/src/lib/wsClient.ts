import type { ServerWsMessage } from "../types/api";

export type WsConnectionStatus = "connecting" | "connected" | "disconnected";

export interface WsClientOptions {
  path: string;
  onMessage: (msg: ServerWsMessage) => void;
  onStatusChange?: (status: WsConnectionStatus) => void;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export function buildWsUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const envWsBase = (import.meta.env.VITE_WS_BASE_URL ?? "").replace(/\/+$/, "");
  if (envWsBase) {
    return `${envWsBase}${normalizedPath}`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${normalizedPath}`;
}

export class WsClient {
  private readonly url: string;
  private readonly onMessage: (msg: ServerWsMessage) => void;
  private readonly onStatusChange?: (status: WsConnectionStatus) => void;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;

  private ws: WebSocket | null = null;
  private retryCount = 0;
  private reconnectTimer: number | null = null;
  private manuallyClosed = false;

  constructor(options: WsClientOptions) {
    this.url = buildWsUrl(options.path);
    this.onMessage = options.onMessage;
    this.onStatusChange = options.onStatusChange;
    this.baseDelayMs = options.baseDelayMs ?? 1000;
    this.maxDelayMs = options.maxDelayMs ?? 30000;
  }

  connect(): void {
    this.manuallyClosed = false;
    this.clearReconnectTimer();
    this.openSocket();
  }

  close(): void {
    this.manuallyClosed = true;
    this.clearReconnectTimer();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.onStatusChange?.("disconnected");
  }

  private openSocket(): void {
    this.onStatusChange?.("connecting");
    const socket = new WebSocket(this.url);
    this.ws = socket;

    socket.onopen = () => {
      this.retryCount = 0;
      this.onStatusChange?.("connected");
    };

    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      try {
        const parsed = JSON.parse(event.data) as ServerWsMessage;
        this.onMessage(parsed);
      } catch {
        // Abaikan frame non-JSON
      }
    };

    socket.onerror = () => {
      // onclose akan menangani penjadwalan reconnect
    };

    socket.onclose = () => {
      this.ws = null;
      this.onStatusChange?.("disconnected");
      if (!this.manuallyClosed) {
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const expDelay = Math.min(
      this.maxDelayMs,
      this.baseDelayMs * Math.pow(2, this.retryCount)
    );
    const jitter = Math.floor(Math.random() * 400);
    this.retryCount += 1;
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.manuallyClosed) {
        this.openSocket();
      }
    }, expDelay + jitter);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
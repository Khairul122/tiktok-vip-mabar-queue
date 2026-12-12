import crypto from "node:crypto";
import type { NormalizedLiveEvent } from "./normalizer.js";

export interface ForwarderConfig {
  endpointUrl: string;
  batchEndpointUrl?: string;
  desiredRoomsUrl: string;
  hmacSecret: string;
}

export interface DesiredRoom {
  streamer_id: string;
  tiktok_unique_id: string;
}

export class EventForwarder {
  private readonly endpointUrl: string;
  private readonly batchEndpointUrl: string;
  private readonly desiredRoomsUrl: string;
  private readonly hmacSecret: string;

  constructor(config: ForwarderConfig) {
    this.endpointUrl = config.endpointUrl;
    this.batchEndpointUrl =
      config.batchEndpointUrl ?? `${config.endpointUrl.replace(/\/$/, "")}/batch`;
    this.desiredRoomsUrl = config.desiredRoomsUrl;
    this.hmacSecret = config.hmacSecret;
  }

  public signBody(timestampSec: number, rawBody: string): string {
    return crypto
      .createHmac("sha256", this.hmacSecret)
      .update(`${timestampSec}.${rawBody}`)
      .digest("hex");
  }

  public verifySignature(timestampSec: number, rawBody: string, signatureHex: string): boolean {
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - timestampSec) > 60) {
      return false;
    }
    const expected = this.signBody(timestampSec, rawBody);
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(signatureHex.trim(), "hex");
    if (a.length === 0 || a.length !== b.length) {
      return false;
    }
    return crypto.timingSafeEqual(a, b);
  }

  public async fetchDesiredRooms(): Promise<DesiredRoom[]> {
    const ts = Math.floor(Date.now() / 1000);
    const sig = this.signBody(ts, "GET:/internal/v1/ingestor/desired-rooms");
    const res = await fetch(this.desiredRoomsUrl, {
      method: "GET",
      headers: {
        "X-Ingest-Timestamp": String(ts),
        "X-Ingest-Signature": sig,
      },
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt}`);
    }
    return (await res.json()) as DesiredRoom[];
  }

  public async forward(event: NormalizedLiveEvent): Promise<void> {
    await this.postSigned(this.endpointUrl, JSON.stringify(event), event.external_tx_id);
  }

  public async forwardBatch(events: NormalizedLiveEvent[]): Promise<void> {
    if (events.length === 0) return;
    await this.postSigned(
      this.batchEndpointUrl,
      JSON.stringify(events),
      `batch_${events.length}`
    );
  }

  private async postSigned(url: string, rawBody: string, label: string): Promise<void> {
    const ts = Math.floor(Date.now() / 1000);
    const signature = this.signBody(ts, rawBody);

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Ingest-Timestamp": String(ts),
            "X-Ingest-Signature": signature,
          },
          body: rawBody,
        });

        if (res.ok) {
          return;
        }

        const errText = await res.text();
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          console.error(
            `[forwarder] non-retryable HTTP ${res.status} for ${label}: ${errText}`
          );
          return;
        }

        throw new Error(`HTTP ${res.status}: ${errText}`);
      } catch (err) {
        if (attempt === maxAttempts) {
          console.error(`[forwarder] failed after ${maxAttempts} attempts for ${label}:`, err);
          return;
        }
        await new Promise((r) => setTimeout(r, 250 * attempt));
      }
    }
  }
}

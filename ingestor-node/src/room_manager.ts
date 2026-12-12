import type { EventForwarder } from "./forwarder.js";
import { RoomWorker, type RoomWorkerStatus } from "./room_worker.js";

export class RoomManager {
  private readonly workers = new Map<string, RoomWorker>();
  private readonly forwarder: EventForwarder;
  private readonly maxConcurrentRooms: number;
  private readonly proxyUrls: string[];
  private proxyCursor = 0;

  // Staggered connection queue untuk mencegah thundering herd / IP block 429
  private connectChain: Promise<void> = Promise.resolve();

  constructor(params: {
    forwarder: EventForwarder;
    maxConcurrentRooms?: number;
    proxyUrls?: string[];
  }) {
    this.forwarder = params.forwarder;
    this.maxConcurrentRooms = params.maxConcurrentRooms ?? 50;
    this.proxyUrls = params.proxyUrls ?? [];
  }

  private scheduleConnectSlot(): Promise<void> {
    const slot = this.connectChain.then(async () => {
      const jitterMs = 200 + Math.floor(Math.random() * 600);
      await new Promise((r) => setTimeout(r, 1500 + jitterMs));
    });
    this.connectChain = slot.catch(() => {});
    return slot;
  }

  private nextProxy(): string | undefined {
    if (this.proxyUrls.length === 0) return undefined;
    const proxy = this.proxyUrls[this.proxyCursor % this.proxyUrls.length];
    this.proxyCursor += 1;
    return proxy;
  }

  public async startOrRestartRoom(
    streamerId: string,
    tiktokUniqueId: string
  ): Promise<RoomWorkerStatus> {
    const existing = this.workers.get(streamerId);
    if (existing) {
      const st = existing.getStatus();
      const sameHandle =
        st.tiktok_unique_id.toLowerCase() === tiktokUniqueId.trim().toLowerCase();
      if (sameHandle && (st.state === "CONNECTING" || st.state === "CONNECTED")) {
        return st;
      }
      await existing.stop();
      this.workers.delete(streamerId);
    }

    if (this.workers.size >= this.maxConcurrentRooms) {
      throw new Error(
        `Kapasitas maksimum room (${this.maxConcurrentRooms}) pada instance ingestor telah tercapai`
      );
    }

    const worker = new RoomWorker({
      streamerId,
      tiktokUniqueId: tiktokUniqueId.trim(),
      forwarder: this.forwarder,
      scheduleConnect: () => this.scheduleConnectSlot(),
      proxyUrl: this.nextProxy(),
    });

    this.workers.set(streamerId, worker);
    worker.start();
    return worker.getStatus();
  }

  public async stopRoom(streamerId: string): Promise<boolean> {
    const existing = this.workers.get(streamerId);
    if (!existing) {
      return false;
    }
    await existing.stop();
    this.workers.delete(streamerId);
    return true;
  }

  public listStatuses(): RoomWorkerStatus[] {
    return Array.from(this.workers.values()).map((w) => w.getStatus());
  }

  public async reconcile(): Promise<void> {
    try {
      const desired = await this.forwarder.fetchDesiredRooms();
      const desiredMap = new Map<string, string>();
      for (const room of desired) {
        desiredMap.set(room.streamer_id, room.tiktok_unique_id);
      }

      // Stop room yang tidak lagi desired
      for (const [sid] of this.workers) {
        if (!desiredMap.has(sid)) {
          await this.stopRoom(sid);
        }
      }

      // Start room yang belum berjalan (kecuali yang sudah STREAM_ENDED agar tidak loop)
      for (const [sid, handle] of desiredMap) {
        const existing = this.workers.get(sid);
        if (existing) {
          const st = existing.getStatus();
          if (st.state === "STREAM_ENDED" && st.tiktok_unique_id === handle) {
            continue;
          }
        }
        await this.startOrRestartRoom(sid, handle);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[reconciler] failed to fetch desired rooms: ${msg}`);
    }
  }

  public async shutdownAll(): Promise<void> {
    const stops = Array.from(this.workers.keys()).map((sid) => this.stopRoom(sid));
    await Promise.all(stops);
  }
}

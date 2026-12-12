import http from "node:http";
import { SignConfig } from "tiktok-live-connector";
import { EventForwarder } from "./forwarder.js";
import { RoomManager } from "./room_manager.js";

const BACKEND_BASE_URL = (
  process.env.BACKEND_BASE_URL ?? "http://127.0.0.1:8080"
).replace(/\/$/, "");
const BACKEND_INGEST_URL =
  process.env.BACKEND_INGEST_URL ?? `${BACKEND_BASE_URL}/internal/v1/events/tiktok`;
const BACKEND_DESIRED_ROOMS_URL =
  process.env.BACKEND_DESIRED_ROOMS_URL ??
  `${BACKEND_BASE_URL}/internal/v1/ingestor/desired-rooms`;
const INGEST_HMAC_SECRET =
  process.env.INGEST_HMAC_SECRET ?? "dev-internal-ingest-secret-change-me";
const INGESTOR_CONTROL_HOST = process.env.INGESTOR_CONTROL_HOST ?? "127.0.0.1";
const INGESTOR_CONTROL_PORT = Number(process.env.INGESTOR_CONTROL_PORT ?? "8090");
const MAX_CONCURRENT_ROOMS = Number(process.env.MAX_CONCURRENT_ROOMS ?? "50");
const EULERSTREAM_API_KEY = process.env.EULERSTREAM_API_KEY?.trim();
const TIKTOK_PROXY_URLS = (process.env.TIKTOK_PROXY_URLS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

if (EULERSTREAM_API_KEY) {
  SignConfig.apiKey = EULERSTREAM_API_KEY;
  console.info("[ingestor] EulerStream API key configured");
} else {
  console.info(
    "[ingestor] EULERSTREAM_API_KEY not set (optional); running without dedicated EulerStream key"
  );
}

const forwarder = new EventForwarder({
  endpointUrl: BACKEND_INGEST_URL,
  desiredRoomsUrl: BACKEND_DESIRED_ROOMS_URL,
  hmacSecret: INGEST_HMAC_SECRET,
});

const roomManager = new RoomManager({
  forwarder,
  maxConcurrentRooms: MAX_CONCURRENT_ROOMS,
  proxyUrls: TIKTOK_PROXY_URLS,
});

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function isAuthorized(req: http.IncomingMessage, body: string): boolean {
  const tsHeader = req.headers["x-ingest-timestamp"];
  const sigHeader = req.headers["x-ingest-signature"];
  const ts = Number(Array.isArray(tsHeader) ? tsHeader[0] : tsHeader);
  const sig = String(Array.isArray(sigHeader) ? sigHeader[0] : sigHeader ?? "");
  if (!Number.isFinite(ts) || !sig) {
    return false;
  }
  return forwarder.verifySignature(ts, body, sig);
}

const server = http.createServer(async (req, res) => {
  const url = req.url ?? "/";
  const method = req.method ?? "GET";

  if (method === "GET" && url === "/health") {
    return sendJson(res, 200, { status: "ok", rooms: roomManager.listStatuses().length });
  }

  try {
    const rawBody = await readRequestBody(req);

    if (method === "GET" && url === "/control/v1/rooms/status") {
      if (!isAuthorized(req, "GET:/control/v1/rooms/status")) {
        return sendJson(res, 401, { error: "UNAUTHORIZED" });
      }
      return sendJson(res, 200, { rooms: roomManager.listStatuses() });
    }

    if (method === "POST" && url === "/control/v1/rooms/start") {
      if (!isAuthorized(req, rawBody)) {
        return sendJson(res, 401, { error: "UNAUTHORIZED" });
      }
      const parsed = JSON.parse(rawBody) as {
        streamer_id?: string;
        tiktok_unique_id?: string;
      };
      if (!parsed.streamer_id || !parsed.tiktok_unique_id) {
        return sendJson(res, 400, {
          error: "BAD_REQUEST",
          message: "streamer_id and tiktok_unique_id are required",
        });
      }
      const status = await roomManager.startOrRestartRoom(
        parsed.streamer_id,
        parsed.tiktok_unique_id
      );
      return sendJson(res, 200, status);
    }

    if (method === "POST" && url === "/control/v1/rooms/stop") {
      if (!isAuthorized(req, rawBody)) {
        return sendJson(res, 401, { error: "UNAUTHORIZED" });
      }
      const parsed = JSON.parse(rawBody) as { streamer_id?: string };
      if (!parsed.streamer_id) {
        return sendJson(res, 400, {
          error: "BAD_REQUEST",
          message: "streamer_id is required",
        });
      }
      const stopped = await roomManager.stopRoom(parsed.streamer_id);
      return sendJson(res, 200, { stopped, streamer_id: parsed.streamer_id });
    }

    return sendJson(res, 404, { error: "NOT_FOUND" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return sendJson(res, 500, { error: "INTERNAL_ERROR", message: msg });
  }
});

server.listen(INGESTOR_CONTROL_PORT, INGESTOR_CONTROL_HOST, () => {
  console.info(
    `[ingestor] Multi-room control plane listening on http://${INGESTOR_CONTROL_HOST}:${INGESTOR_CONTROL_PORT}`
  );
  void roomManager.reconcile();
});

const reconcileTimer = setInterval(() => {
  void roomManager.reconcile();
}, 30000);

async function shutdown(): Promise<void> {
  clearInterval(reconcileTimer);
  await roomManager.shutdownAll();
  server.close(() => process.exit(0));
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

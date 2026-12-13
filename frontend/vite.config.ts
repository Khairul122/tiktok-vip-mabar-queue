import fs from "node:fs";
import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function resolveHttpsConfig(env: Record<string, string>) {
  const certPath = env.TLS_CERT_PATH || env.VITE_TLS_CERT_PATH;
  const keyPath = env.TLS_KEY_PATH || env.VITE_TLS_KEY_PATH;

  if (certPath && keyPath) {
    const resolvedCert = path.resolve(certPath);
    const resolvedKey = path.resolve(keyPath);
    if (fs.existsSync(resolvedCert) && fs.existsSync(resolvedKey)) {
      return {
        cert: fs.readFileSync(resolvedCert),
        key: fs.readFileSync(resolvedKey),
      };
    }
  }

  return undefined;
}

export default defineConfig(({ mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), "") } as Record<string, string>;

  const backendUrl = env.VITE_BACKEND_URL || "http://127.0.0.1:8080";
  const derivedWsUrl = backendUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
  const wsUrl = env.VITE_WS_URL || derivedWsUrl;
  const httpsConfig = resolveHttpsConfig(env);

  const proxyConfig = {
    "/api": {
      target: backendUrl,
      changeOrigin: true,
      secure: false,
    },
    "/ws": {
      target: wsUrl,
      ws: true,
      changeOrigin: true,
      secure: false,
    },
  };

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      ...(httpsConfig ? { https: httpsConfig } : {}),
      proxy: proxyConfig,
    },
    preview: {
      port: 4173,
      ...(httpsConfig ? { https: httpsConfig } : {}),
      proxy: proxyConfig,
    },
  };
});

// DuMate Bridge (Node, zero dependency)
// 把本机已登录的 DuMate 桌面客户端额度暴露成固定端口的 OpenAI 兼容接口，供 Codex / cc-switch / 其他软件调用。
//   DUMATE_BRIDGE_PORT  监听端口，默认 8787
//   DUMATE_BRIDGE_HOST  监听地址，默认 127.0.0.1
//   DUMATE_BRIDGE_KEY   调用方 Bearer Key，默认 dumate-local-key；设为空字符串则不校验
//   DUMATE_BACKEND_PORT 固定 DuMate 后端端口（默认自动发现）
import { createServer, request } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import net from "node:net";

export const appRoot = () => join(process.env.APPDATA || process.env.HOME || ".", "qianfan-desktop-app");
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return undefined; } };
export const profileDirs = () => {
  const xdg = join(appRoot(), "qianfan_desk_xdg");
  if (!existsSync(xdg)) return [];
  try { return readdirSync(xdg).map((e) => join(xdg, e)).filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } }); } catch { return []; }
};
export const opencodeConfigs = () => profileDirs()
  .map((dir) => join(dir, "config", "opencode", "opencode.json"))
  .filter((p) => existsSync(p))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);

export function discoverPort() {
  if (process.env.DUMATE_BACKEND_PORT) return Number(process.env.DUMATE_BACKEND_PORT);
  for (const cfg of opencodeConfigs()) {
    const base = readJson(cfg)?.provider?.QianfanPersonalQuota?.options?.baseURL;
    const m = typeof base === "string" ? /127\.0\.0\.1:(\d+)/.exec(base) : null;
    if (m) return Number(m[1]);
  }
  const log = join(appRoot(), "log", "electron.log");
  if (existsSync(log)) {
    try {
      const lines = readFileSync(log, "utf8").split("\n");
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const m = /\[Backend\] Started on port (\d+)/.exec(lines[i]);
        if (m) return Number(m[1]);
      }
    } catch { /* ignore */ }
  }
  return undefined;
}

export function readModels() {
  const models = []; const seen = new Set();
  for (const dir of profileDirs()) {
    for (const e of readJson(join(dir, "config", "desktop-main", "model-cache.json"))?.models ?? []) {
      const id = e.modelKey || e.modelID;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      models.push({ id, object: "model", owned_by: "dumate", display_name: e.displayName || id, context_window: e.contextTokens, max_output_tokens: e.outputTokens, vision: e.supportsImageUnderstanding === true });
    }
  }
  if (models.length) return models;
  for (const cfg of opencodeConfigs()) {
    const declared = readJson(cfg)?.provider?.QianfanPersonalQuota?.models;
    for (const id of Object.keys(declared ?? {})) if (!seen.has(id)) { seen.add(id); models.push({ id, object: "model", owned_by: "dumate" }); }
  }
  return models;
}

export const portAlive = (port, timeoutMs = 1200) => new Promise((resolve) => {
  if (!port) return resolve(false);
  const socket = net.connect({ host: "127.0.0.1", port });
  const done = (alive) => { socket.removeAllListeners(); socket.destroy(); resolve(alive); };
  socket.setTimeout(timeoutMs);
  socket.once("connect", () => done(true));
  socket.once("timeout", () => done(false));
  socket.once("error", () => done(false));
});

const sendJson = (res, status, obj) => {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Access-Control-Allow-Origin": "*" });
  res.end(body);
};

/**
 * 创建一个 bridge HTTP 服务。`onRequest` 返回 true 表示请求已被处理（GUI 用它挂自己的路由）。
 */
export function createBridge({ port = Number(process.env.DUMATE_BRIDGE_PORT || 8787), host = process.env.DUMATE_BRIDGE_HOST || "127.0.0.1", key = process.env.DUMATE_BRIDGE_KEY === undefined ? "dumate-local-key" : process.env.DUMATE_BRIDGE_KEY, onRequest } = {}) {
  const authorized = (req) => {
    if (!key) return true;
    const auth = req.headers.authorization || "";
    const supplied = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : auth.trim();
    return supplied === key || (req.headers["x-api-key"] || "").trim() === key;
  };

  const forward = (req, res, path, body, attempt = 0) => {
    const backendPort = discoverPort();
    if (!backendPort) return sendJson(res, 503, { error: { message: "DuMate desktop is not running. Start and log in to DuMate first." } });
    const up = request({
      host: "127.0.0.1",
      port: backendPort,
      path: "/api/qianfanproxy" + path,
      method: "POST",
      headers: {
        "Content-Type": req.headers["content-type"] || "application/json",
        Authorization: "Bearer nokey",
        Accept: req.headers.accept || "application/json",
        "Content-Length": body.length
      }
    }, (upRes) => {
      res.writeHead(upRes.statusCode || 502, { ...upRes.headers, "access-control-allow-origin": "*" });
      upRes.pipe(res);
    });
    up.on("error", (error) => {
      if (attempt === 0) return forward(req, res, path, body, 1);
      if (!res.headersSent) sendJson(res, 502, { error: { message: "backend unreachable: " + error.message } });
      else res.end();
    });
    up.end(body);
  };

  const server = createServer((req, res) => {
    const path = (req.url || "/").split("?")[0];
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization, x-api-key", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" });
      return res.end();
    }
    if (onRequest && onRequest(req, res, path)) return;
    if (req.method === "GET" && (path === "/healthz" || path === "/")) {
      const backendPort = discoverPort();
      return portAlive(backendPort).then((alive) => sendJson(res, 200, { status: "ok", backend_port: backendPort, backend_alive: alive }));
    }
    if (!authorized(req)) return sendJson(res, 401, { error: { message: "unauthorized", type: "invalid_api_key" } });
    if (req.method === "GET" && (path === "/v1/models" || path === "/models")) return sendJson(res, 200, { object: "list", data: readModels() });
    if (req.method === "POST" && path.startsWith("/v1/")) {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => forward(req, res, path, Buffer.concat(chunks)));
      return;
    }
    sendJson(res, 404, { error: { message: "not found: " + path } });
  });

  const listen = () => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve({ port, host, key }));
  });
  return { server, listen, port, host, key };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bridge = createBridge();
  bridge.listen().then(() => {
    console.log(`DuMate bridge listening on http://${bridge.host}:${bridge.port}/v1`);
    console.log(`DuMate backend port: ${discoverPort() ?? "not found"}  models: ${readModels().length}`);
    console.log(`Access key: ${bridge.key ? bridge.key : "open (loopback only)"}`);
  }).catch((error) => {
    console.error("failed to start:", error.message);
    process.exit(1);
  });
}

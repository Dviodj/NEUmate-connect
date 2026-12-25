// DuMate Connect 控制面板（本地网页 GUI）
// 启动：node gui/gui.mjs [--open]
// 复用 bridge 的 OpenAI 兼容接口，并额外提供状态查询与一键安装接口。
// 管理接口只监听本机回环，不做鉴权；bridge 的 /v1 接口仍按 Key 鉴权。
import { createBridge, discoverPort, readModels, portAlive, appRoot } from "../bridge/bridge.mjs";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const HOME = process.env.USERPROFILE || process.env.HOME || ".";
const DSH_PROFILE = join(HOME, ".dsh", "profiles", "desktop");
const CCSWITCH_DB = join(HOME, ".cc-switch", "cc-switch.db");
const PY_SCRIPT = join(ROOT, "ccswitch", "install-ccswitch.py");

const run = (cmd, args, timeout = 20000) => new Promise((res) => {
  execFile(cmd, args, { timeout, windowsHide: true }, (error, stdout, stderr) => {
    res({ ok: !error, code: error?.code ?? 0, stdout: String(stdout || ""), stderr: String(stderr || error?.message || "") });
  });
});
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return undefined; } };
const sendJson = (res, status, obj) => {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store" });
  res.end(body);
};
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
const readBody = (req) => new Promise((res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => res(Buffer.concat(chunks)));
});

function dumateState() {
  const auth = readJson(join(appRoot(), "auth.json"));
  const profile = auth?.accountProfiles?.find((p) => p.profileId === auth.activeProfileId) ?? auth?.accountProfiles?.[0];
  return {
    edition: auth?.activeProviderType === "enterprise" ? "企业版" : auth?.activeProviderType ? "个人版" : "未登录",
    apiBaseUrl: auth?.enterpriseApiBaseUrl,
    account: profile?.displayName
  };
}

function dshState() {
  const pkgPath = join(DSH_PROFILE, "package.json");
  const pkg = readJson(pkgPath);
  const deps = pkg?.dependencies ?? {};
  const bundles = pkg?.dsh?.profile?.bundles ?? [];
  return {
    profileDir: DSH_PROFILE,
    packageExists: existsSync(pkgPath),
    installed: Boolean(deps["dsh-dumate-connect"]),
    bundled: bundles.includes("dsh-dumate-connect"),
    version: deps["dsh-dumate-connect"] ?? null
  };
}

function codexState() {
  const home = join(ROOT, "codex", "codex-home");
  const launcher = join(ROOT, "codex", "start-codex-dumate.bat");
  const mainConfig = join(HOME, ".codex", "config.toml");
  return {
    home,
    launcher,
    ready: existsSync(join(home, "config.toml")) && existsSync(launcher),
    inMainConfig: existsSync(mainConfig) && readFileSync(mainConfig, "utf8").includes("[model_providers.dumate]")
  };
}

async function ccswitchState() {
  const exists = existsSync(CCSWITCH_DB);
  let running = false;
  if (process.platform === "win32") {
    const list = await run("tasklist", ["/FI", "IMAGENAME eq cc-switch.exe", "/NH"]);
    running = /cc-switch\.exe/i.test(list.stdout);
  }
  let installed = false;
  if (exists) {
    const check = await run("python", [PY_SCRIPT, "--check"]);
    try { installed = JSON.parse(check.stdout.trim().split("\n").pop()).exists === true; } catch { installed = false; }
  }
  return { db: CCSWITCH_DB, exists, running, installed };
}

async function buildState(bridge) {
  const backendPort = discoverPort();
  const running = await portAlive(backendPort);
  return {
    bridge: { host: bridge.host, port: bridge.port, key: bridge.key, baseUrl: `http://127.0.0.1:${bridge.port}/v1` },
    dumate: { running, backendPort, ...dumateState() },
    models: readModels(),
    hosts: { dsh: dshState(), codex: codexState(), ccswitch: await ccswitchState() }
  };
}

const handlers = {
  async "/api/state"(res, bridge) {
    sendJson(res, 200, await buildState(bridge));
  },
  async "/api/install/dsh"(res) {
    const pkgPath = join(DSH_PROFILE, "package.json");
    if (!existsSync(pkgPath)) return sendJson(res, 404, { ok: false, message: "未找到 DSH desktop profile：" + pkgPath });
    const pkg = readJson(pkgPath);
    const backup = pkgPath + ".bak-" + stamp();
    copyFileSync(pkgPath, backup);
    const pluginDir = join(ROOT, "dsh-dumate-connect");
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dependencies["dsh-dumate-connect"] = "file:" + pluginDir;
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    const bundles = pkg.dsh.profile.bundles ?? [];
    if (!bundles.includes("dsh-dumate-connect")) bundles.push("dsh-dumate-connect");
    pkg.dsh.profile.bundles = bundles;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
    sendJson(res, 200, {
      ok: true,
      backup,
      command: `cd "${DSH_PROFILE}" && pnpm install`,
      message: "已写入依赖并加入 bundles。请用桌面 App 自带的 pnpm 在该目录执行安装，然后重启 DSH。"
    });
  },
  async "/api/install/codex"(res) {
    const state = codexState();
    sendJson(res, state.ready ? 200 : 500, {
      ok: state.ready,
      launcher: state.launcher,
      message: state.ready ? "Codex 配置已就绪，用启动脚本即可进入 DuMate 模式" : "缺少 codex-home 或启动脚本"
    });
  },
  async "/api/install/ccswitch"(res) {
    const state = await ccswitchState();
    if (!state.exists) return sendJson(res, 404, { ok: false, message: "未找到 cc-switch 数据库：" + state.db });
    if (state.running) return sendJson(res, 409, { ok: false, message: "请先关闭 cc-switch 客户端，再点安装" });
    const result = await run("python", [PY_SCRIPT], 30000);
    sendJson(res, result.ok ? 200 : 500, { ok: result.ok, output: (result.stdout + result.stderr).trim() });
  }
};

const serveFile = (res, file, type) => {
  const body = readFileSync(file);
  res.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": "no-store" });
  res.end(body);
};

const bridge = createBridge({
  onRequest: (req, res, path) => {
    if (req.method === "GET" && (path === "/" || path === "/index.html")) {
      serveFile(res, join(HERE, "index.html"), "text/html; charset=utf-8");
      return true;
    }
    if (req.method === "GET" && path === "/gui.js") {
      serveFile(res, join(HERE, "gui.js"), "text/javascript; charset=utf-8");
      return true;
    }
    if (path.startsWith("/api/")) {
      const handler = handlers[path];
      if (!handler) {
        sendJson(res, 404, { ok: false, message: "not found: " + path });
        return true;
      }
      const done = () => handler(res, bridge).catch((error) => sendJson(res, 500, { ok: false, message: String(error?.message || error) }));
      if (req.method === "GET") done();
      else readBody(req).then(done);
      return true;
    }
    return false;
  }
});

bridge.listen().then(() => {
  const url = `http://127.0.0.1:${bridge.port}/`;
  console.log(`DuMate Connect 控制面板: ${url}`);
  console.log(`OpenAI 兼容接口: http://127.0.0.1:${bridge.port}/v1  key=${bridge.key || "(无)"}`);
  if (process.argv.includes("--open") && process.platform === "win32") {
    execFile("cmd", ["/c", "start", "", url], { windowsHide: true }, () => {});
  }
}).catch((error) => {
  console.error("failed to start:", error.message);
  process.exit(1);
});

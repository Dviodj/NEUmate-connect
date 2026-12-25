const $ = (id) => document.getElementById(id);
let state = null;
let tab = "cherry";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const kfmt = (n) => (n ? Math.round(n / 1024) + "K" : "—");
const log = (msg) => { $("log").textContent = `[${new Date().toLocaleTimeString()}] ${msg}\n` + $("log").textContent; };

async function api(path, method = "GET") {
  const res = await fetch(path, { method });
  const data = await res.json().catch(() => ({ ok: false, message: "bad json" }));
  return { status: res.status, ...data };
}

function snippets() {
  const b = state.bridge, m = $("modelSel").value || "glm-54";
  return {
    cherry: `提供商类型: OpenAI 兼容\nBase URL: ${b.baseUrl}\nAPI Key: ${b.key}\n模型: ${m}`,
    codex: `model_provider = "dumate"\nmodel = "${m}"\n\n[model_providers.dumate]\nname = "DuMate"\nbase_url = "${b.baseUrl}"\nwire_api = "chat"\nrequires_openai_auth = true`,
    ccswitch: JSON.stringify({ auth: { OPENAI_API_KEY: b.key }, config: `model_provider = "dumate"\nmodel = "${m}"\n\n[model_providers.dumate]\nname = "DuMate"\nbase_url = "${b.baseUrl}"\nwire_api = "chat"\nrequires_openai_auth = true\n` }, null, 2),
    sdk: `from openai import OpenAI\nclient = OpenAI(base_url="${b.baseUrl}", api_key="${b.key}")\nresp = client.chat.completions.create(model="${m}", messages=[{"role": "user", "content": "你好"}])\nprint(resp.choices[0].message.content)`,
    curl: `curl ${b.baseUrl}/chat/completions -H "Authorization: Bearer ${b.key}" -H "Content-Type: application/json" -d '{"model":"${m}","messages":[{"role":"user","content":"你好"}]}'`
  };
}

function render() {
  const d = state.dumate, b = state.bridge;
  $("dumateBadge").className = "badge " + (d.running ? "ok" : "bad");
  $("dumateText").textContent = d.running ? "DuMate 客户端运行中" : "DuMate 客户端未运行";
  const kv = [
    ["版本 / 账号", `${d.edition}${d.account ? " · " + d.account : ""}`],
    ["后端端口", d.backendPort ?? "未发现"],
    ["Base URL", b.baseUrl],
    ["API Key", b.key || "(无)"],
    ["模型数", state.models.length]
  ];
  $("statusGrid").innerHTML = kv.map(([k, v]) => `<div class="kv"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join("");

  $("modelSel").innerHTML = state.models.map((m) => `<option value="${esc(m.id)}">${esc(m.display_name || m.id)}</option>`).join("");
  const names = { cherry: "Cherry Studio / Chatbox", codex: "Codex", ccswitch: "cc-switch", sdk: "OpenAI SDK", curl: "curl" };
  $("snippetTabs").innerHTML = Object.keys(names).map((k) => `<button class="${k === tab ? "on" : ""}" data-tab="${k}">${names[k]}</button>`).join("");
  $("snippet").textContent = snippets()[tab];

  $("modelCount").textContent = `（${state.models.length}）`;
  $("models").innerHTML = state.models.map((m) => `<tr><td class="mono">${esc(m.id)}</td><td>${esc(m.display_name || m.id)}</td><td>${kfmt(m.context_window)}</td><td>${kfmt(m.max_output_tokens)}</td><td>${m.vision ? "支持" : "—"}</td></tr>`).join("");

  const h = state.hosts;
  const rows = [
    { key: "dsh", t: "DSH（DeepSeek Harness）", d: h.dsh.installed ? `已写入依赖（${h.dsh.version}）` : `profile：${h.dsh.profileDir}`, btn: h.dsh.installed ? "重新写入" : "写入依赖" },
    { key: "codex", t: "Codex", d: h.codex.ready ? `独立配置已就绪：${h.codex.launcher}` : "配置缺失", btn: "检查配置" },
    { key: "ccswitch", t: "cc-switch", d: !h.ccswitch.exists ? "未安装 cc-switch" : h.ccswitch.installed ? "已存在 DuMate 供应商" : h.ccswitch.running ? "cc-switch 正在运行，安装前需关闭" : "未添加 DuMate 供应商", btn: h.ccswitch.installed ? "重新安装" : "安装" }
  ];
  $("hosts").innerHTML = rows.map((r) => `<div class="host"><div><div class="t">${esc(r.t)}</div><div class="d">${esc(r.d)}</div></div><button data-install="${r.key}">${esc(r.btn)}</button></div>`).join("");
}

async function refresh() {
  try {
    state = await api("/api/state");
    render();
  } catch (e) {
    log("读取状态失败：" + e.message);
  }
}

document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("button");
  if (!t) return;
  if (t.id === "refresh") return refresh();
  if (t.dataset.tab) { tab = t.dataset.tab; return render(); }
  if (t.dataset.copy) {
    const b = state.bridge;
    const text = { baseUrl: b.baseUrl, apiKey: b.key, model: $("modelSel").value }[t.dataset.copy];
    await navigator.clipboard.writeText(text);
    return log("已复制：" + text);
  }
  if (t.dataset.install) {
    const key = t.dataset.install;
    if (key === "dsh" && !confirm("将备份并修改 DSH desktop profile 的 package.json（写入本地插件依赖）。继续？")) return;
    if (key === "ccswitch" && !confirm("将备份 cc-switch.db 并插入 DuMate 供应商。请确认 cc-switch 已关闭。继续？")) return;
    t.disabled = true;
    const r = await api("/api/install/" + key, "POST");
    t.disabled = false;
    log(`${key}: ${r.ok ? "成功" : "失败"} ${r.message || r.output || ""}${r.command ? "\n下一步：" + r.command : ""}`);
    return refresh();
  }
});

$("modelSel").addEventListener("change", () => { $("snippet").textContent = snippets()[tab]; });
refresh();
setInterval(refresh, 15000);

# NEUmate-connect

**把 DuMate 里用不完的额度，变成任何软件都能调用的 API。**

你的 DuMate 桌面端一直登录着，模型和额度就在里面。想让 Cherry Studio、Codex、cc-switch 或自己的脚本也用上这些模型？不用再申请账号，也不用再充一份钱——这个项目把本机已登录的 DuMate 客户端，变成一个 OpenAI 兼容接口。

做法和 `dsh-workbuddy-connect` 一样：不碰账号密码，只借客户端已经打开的那扇门。

## 一个面板，四种用法

双击 `start-gui.bat`，浏览器会自动打开控制面板（`http://127.0.0.1:8787/`），同一个进程也提供 OpenAI 兼容接口。

| 你想做的事 | 用哪一块 |
|---|---|
| 在 DSH 里直接选 DuMate 的模型 | `dsh-dumate-connect/` 插件 |
| 让 Codex 走 DuMate 的额度 | `codex/` 里的启动脚本 |
| 在 cc-switch 里多一个供应商 | `ccswitch/` 里的安装脚本 |
| 任何 OpenAI 兼容客户端 | 控制面板里复制 Base URL 和 Key |

面板上能看到：DuMate 是否在运行、当前账号、11 个模型及其上下文大小、现成的配置片段（Cherry Studio、Codex、cc-switch、OpenAI SDK、curl），以及三个一键安装按钮。

## 三步上手

1. 保持 DuMate 桌面端登录，别关。
2. 双击 `start-gui.bat`。
3. 在面板里复制 Base URL（`http://127.0.0.1:8787/v1`）和 Key（默认 `dumate-local-key`），粘到你要用的软件里。

想先试一把：

```bash
curl http://127.0.0.1:8787/v1/chat/completions \
  -H "Authorization: Bearer dumate-local-key" \
  -H "Content-Type: application/json" \
  -d '{"model":"glm-53-flash","messages":[{"role":"user","content":"只回复两个字：收到"}]}'
```

## 为什么不需要账号密码

DuMate 桌面端自己在本机起了一个 OpenAI 兼容代理，鉴权靠的是客户端的登录态：

```
POST http://127.0.0.1:<每次启动都变的端口>/api/qianfanproxy/v1/chat/completions
Authorization: Bearer nokey
```

本项目只做三件小事：

- **找端口**：从客户端的 `opencode.json` 里读，读不到就翻 `electron.log`；DuMate 重启换了端口也不用管。
- **补模型列表**：客户端的代理没有 `/v1/models`，我们从它的模型缓存里拼出来。
- **加一把钥匙**：对外固定端口 `8787` 和一个 Bearer Key，别的软件就能像用 OpenAI 一样用它。

DSH 插件更进一步，连固定端口都不需要：端口和模型由插件自己发现，DuMate 没运行时模型组自动隐藏，一启动就出现。

## 各部分怎么用

**DSH**：装好后，模型选择器里会多出一个 DuMate 分组。桌面版的 profile 由 App 独占管理，优先在 App 内置的插件管理界面安装；文件方式见 `dsh-dumate-connect/README.md`。

**Codex**：运行 `codex\start-codex-dumate.bat`。脚本用独立的 `CODEX_HOME`，不会动你的 `~/.codex/config.toml`；桥接没启动时会自动拉起。

**cc-switch**：先关掉 cc-switch 客户端，再运行 `python ccswitch\install-ccswitch.py`。脚本先备份数据库，然后插入一个 Codex 供应商「DuMate」。

**环境变量**：

| 变量 | 默认 | 作用 |
|---|---|---|
| `DUMATE_BRIDGE_PORT` | 8787 | 桥接监听端口 |
| `DUMATE_BRIDGE_HOST` | 127.0.0.1 | 监听地址 |
| `DUMATE_BRIDGE_KEY` | `dumate-local-key` | 调用方 Key，设为空字符串则不校验 |
| `DUMATE_BACKEND_PORT` | 自动发现 | 固定 DuMate 后端端口 |

## 它到底能不能用

实测通过的：

- 控制面板在浏览器里渲染正常；切到 Codex 标签页配置片段跟着换；点「检查配置」日志显示成功。
- 桥接：`/healthz` 正常；不带 Key 返回 401；`/v1/models` 返回 11 个模型；非流式对话补全返回「收到」；流式 SSE 正常，以 `data: [DONE]` 结束。
- DSH 插件：端口发现与连通性检测通过；读到 11 个模型；`listModels()`、`resolveModel()` 正常；DuMate 没运行时模型组为空。

还没实测的：

- 插件在 DSH 里的真实对话（没有擅自改动你的 profile）。
- Codex CLI 和 cc-switch 切换后的实际请求（两者都只是指向桥接的配置）。
- 面板里的 DSH「写入依赖」和 cc-switch「安装」按钮——它们会改本机文件或数据库，留给你自己点。

## 用之前先看这几条

- 调用消耗的是 DuMate 登录账号的额度。
- 桥接只监听本机回环，别把 `DUMATE_BRIDGE_HOST` 改成 `0.0.0.0`。
- 这是复用客户端本地代理的非官方做法，DuMate 更新后代理路径或鉴权可能变化，届时需要重新适配。
- 返回里的 `reasoning_content` 是模型的思考内容，部分客户端只读 `content`，属正常现象。

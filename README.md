# DuMate Connect — 把 DuMate 客户端额度接到 DSH / Codex / cc-switch

思路与 `dsh-workbuddy-connect` 相同：不碰账号密码，复用本机已登录的 DuMate 桌面客户端。

## 组成

| 目录 | 用途 |
|---|---|
| `dsh-dumate-connect/` | DSH 插件，模型与端口动态发现，注册为 `dumate` provider |
| `bridge/` | 零依赖 Node 网关，固定端口 `8787`，OpenAI 兼容，供 Codex / cc-switch / 其他软件调用 |
| `codex/` | Codex 专用配置（`CODEX_HOME` 隔离，不改主配置）与启动脚本 |
| `ccswitch/` | cc-switch 供应商插入脚本与配置片段 |
| `gui/` | 本地网页控制面板（状态、模型、接入配置复制、一键安装） |

前置条件：DuMate 桌面端已启动并保持登录（企业版或个人版均可）。

## 控制面板（推荐）

```bat
start-gui.bat
```

启动后自动打开 `http://127.0.0.1:8787/`，同一个进程同时提供 OpenAI 兼容接口（`/v1`）和控制面板：

- 状态：DuMate 客户端是否运行、版本与账号、后端端口、Base URL、API Key、模型数
- 接入配置：模型下拉选择，一键复制 Base URL / Key / 模型 ID，附 Cherry Studio、Codex、cc-switch、OpenAI SDK、curl 五种配置片段
- 一键安装：DSH 写入本地插件依赖（先备份 `package.json`）、Codex 检查配置、cc-switch 插入供应商（先备份数据库，客户端运行时拒绝执行）
- 模型表：模型 ID、名称、上下文、最大输出、是否支持图片
- 状态每 15 秒自动刷新；管理接口只监听本机回环，不做鉴权，`/v1` 仍按 Key 鉴权

## 一、DSH

见 `dsh-dumate-connect/README.md`。装好后模型选择器里出现 DuMate 分组，共 11 个模型；DuMate 未运行时该分组自动隐藏。

## 二、bridge（Codex / cc-switch / 任意 OpenAI 兼容客户端）

```bat
bridge\start-bridge.bat
```

| 配置项 | 值 |
|---|---|
| Base URL | `http://127.0.0.1:8787/v1` |
| API Key | `dumate-local-key` |
| 模型 | `glm-54`、`kimi-k3.2-flash`、`deepseek-v4-pro`、`minimax-m4`、`qwen4-max` 等，见 `GET /v1/models` |

环境变量：`DUMATE_BRIDGE_PORT`（8787）、`DUMATE_BRIDGE_HOST`（127.0.0.1）、`DUMATE_BRIDGE_KEY`（默认 `dumate-local-key`，设为空字符串则不校验）。

## 三、Codex

```bat
codex\start-codex-dumate.bat
```

脚本用 `CODEX_HOME` 指向 `codex/codex-home`，其中 `config.toml` 已配好 `[model_providers.dumate]`（`wire_api = "chat"`，因为 DuMate 本地代理不支持 OpenAI Responses 协议），`auth.json` 里的 Key 就是 bridge 的 Key。脚本会先确认 bridge 在跑，没在跑就自动拉起。你的 `~/.codex/config.toml` 不会被改动。

## 四、cc-switch

先关闭 cc-switch 客户端，再执行：

```bat
python ccswitch\install-ccswitch.py
```

脚本会先备份 `cc-switch.db`，然后插入一个 Codex 供应商「DuMate」。之后在 cc-switch 里选中它即可。`ccswitch/codex-dumate.json` 是同一份配置的 JSON，可手动粘贴。

## 已验证

- DSH 插件：端口发现 52493、连通性检测通过、读到 11 个模型、`adapter.listModels()` 与 `resolveModel()` 正常、离线时模型组为空
- 控制面板：浏览器实测渲染正常（状态卡、11 行模型表、三个宿主行）；切到 Codex 标签页后配置片段随之切换；点「检查配置」后日志显示成功
- bridge：`/healthz` 正常；无 Key 返回 401；`/v1/models` 返回 11 个模型；非流式对话补全返回「收到」；流式 SSE 正常并以 `data: [DONE]` 结束

## 未实测

- 插件在 DSH 内的真实对话（desktop profile 由桌面 App 独占管理，未擅自改动你的 profile）
- Codex CLI 与 cc-switch 切换后的实际请求（两者都只是配置，指向已实测的 bridge）

## 注意

- 调用消耗 DuMate 登录账号的额度（企业版资源点）
- bridge 只监听本机回环，不要改成 `0.0.0.0`
- 这是复用客户端本地代理的非官方做法，DuMate 更新后代理路径或鉴权可能变化，需要重新适配
- 返回里的 `reasoning_content` 是模型的思考内容，部分客户端只读 `content`

# dsh-dumate-connect

把百度搭子 DuMate 桌面客户端里的模型与额度接入 DeepSeek Harness，做法与 `dsh-workbuddy-connect` 一致：不碰账号密码，复用客户端已登录的本地通道。

## 工作方式

DuMate 桌面端在本机启动一个 OpenAI 兼容代理：

```
POST http://127.0.0.1:<动态端口>/api/qianfanproxy/v1/chat/completions
Authorization: Bearer nokey
```

- 端口每次启动都会变，插件从客户端的 `opencode.json` 读取，读不到时回退到 `electron.log` 里的 `[Backend] Started on port N`
- 模型列表取自客户端的 `model-cache.json`（含显示名、上下文长度、输出上限）
- 插件每 15 秒复查一次端口与连通性；DuMate 未运行时模型组自动隐藏，运行时自动出现
- 仅文本输入，不接图片附件

## 安装

DSH 桌面版的 `desktop` profile 由桌面 App 独占管理，`dsh plugin --profile desktop ...` 会被拒绝。两种方式：

1. 桌面 App 内置的插件管理界面安装（推荐）
2. 文件方式：备份 `~/.dsh/profiles/desktop/package.json` 与 `pnpm-lock.yaml` → 在 dependencies 加入 `"dsh-dumate-connect": "0.1.0"` → 用与该 profile 匹配的 pnpm 在该目录安装 → 重启 DSH

Web / TUI profile 可直接 `dsh plugin --profile web add dsh-dumate-connect`（需先发布到 npm，或用本地 link 安装）。

## 版本对应

| 插件 | DSH 内核 | pi-ai |
|---|---|---|
| 0.1.0 | 0.2.0-rc.2 | 0.87.1 |

## 已验证

- 端口发现：52493，连通性检测通过
- 模型：11 个（kimi-k3.2-flash、minimax-m4、ernie-v55-flash-preview、glm-54、qwen4-max、kimi-k31、glm-53、glm-53-flash、deepseek-v4-pro、deepseek-v41-flash、qwen38-flash）
- `adapter.listModels()` 返回 11 个模型，`resolveModel("dumate", "glm-54")` 正常
- 离线时模型组为空（隐藏）

注册进 DSH 后的真实对话未在本机实测（desktop profile 由 App 独占管理，未擅自改动你的 profile）。

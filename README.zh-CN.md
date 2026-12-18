<div align="center">

<img src="./assets/heymoss-logo.svg" width="96" height="96" alt="HeyMoss 云墨灵眸 Logo" />

# HeyMoss

**常驻 macOS 与 Windows 桌面的开源多模态 AI 伴侣**

*无底框 3D 表情灵体 · 灵动岛实时语音与办公静默双模 · 混合电脑自主操控 · 11 国语言热同步 · BYOK 与本地优先*

[![Cross-Platform CI](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-111319.svg)](#快速上手)
[![Built with Tauri v2](https://img.shields.io/badge/Built_with-Tauri_v2_%2B_Rust-24c8db.svg)](https://v2.tauri.app/)
[![Zero Python Runtime](https://img.shields.io/badge/Python_依赖-零运行时依赖-34d399.svg)](#技术架构)
[![Languages](https://img.shields.io/badge/多语言-11_语种_%2B_RTL-61dde6.svg)](#多语言与全局热同步)

[English](./README.md) · **简体中文**

</div>

<br />

![HeyMoss — 云墨小幽灵 6 态表情与桌面工作区](./assets/heymoss-companion-states.jpg)

---

## 为什么选择 HeyMoss？

传统 AI 工具往往把你困在浏览器标签页里，需要反复切窗、截图、复制粘贴。

**HeyMoss** 基于 **Tauri v2 + Rust + React 19** 构建，**零 Python 运行时依赖**，以一颗轻量化、无窗口底框的 **3D 表情灵体** 静静悬浮在你的桌面上：

- **能说能听，也能彻底安静**：内置本地 0-Token VAD 与强容错 `Hey, moss` 语音唤醒，也支持在安静办公室一键呼出静默图文指挥窗（`Cmd/Ctrl + Shift + Space`）。
- **看得见屏幕，也动得了手**：支持自主操控 macOS / Windows 本机软件、识别屏幕上下文、接入本地 MCP 工具，或在隔离画中画虚拟浏览器中查资料绝不抢占主屏鼠标。
- **回复直铺桌面，不弹烦人巨窗**：答案以流式打字机直接投影在全屏透明的 **无界空间输出画布** 上；纯动作指令更支持零弹窗静默执行完毕。
- **模型与密钥完全自主掌控**：支持 OpenAI、Claude、Gemini、DeepSeek、通义千问、智谱 GLM、Moonshot Kimi、硅基流动、OpenRouter、任意自定义协议接口，以及 100% 本地免 Key 的 **Ollama**。

---

## 核心功能全景

### 1. 无底框 3D 表情灵体（`< 1% 待机 CPU`）
- **零窗口边框打扰**：纯灵体直接悬浮在桌面，拖拽自带物理弹簧惯性，支持 `28px` – `180px` 无级缩放；悬停快捷工具坞默认隐藏（可在设置中自由配置为隐藏 / 顶部 / 底部）。
- **精简 6 项高频右键菜单**：快捷指令输入、自动语音监听开关、静音 / 语音播报开关、隐私休眠锁、设置中心与硬件急停。
- **6 大实时动态表情**：

  | 运行状态 | 灵体视觉表现 |
  | :--- | :--- |
  | **待机 (Idle)** | 轻盈悬浮呼吸、自然随机眨眼、视线自主漫游与可选跟随鼠标 |
  | **聆听 (Listening)** | 侧身歪头倾听 + 头顶灵动岛式迷你极光微药丸（`~73×22px`），开口即平滑展开字幕 |
  | **思考 (Thinking)** | 双眼化作闪烁四芒星（`✦ ✦`）+ 3D 前后遮挡极光星轨轻旋 |
  | **执行 (Acting)** | 切换电青色扫屏护目镜（Visor）+ 外圈精密进度刻度盘 |
  | **高危审批 (Approval)** | 通体转为暖琥珀警示光 + 警觉眼神，联动不可伪造参数硬确认卡片 |
  | **隐私锁定 / 休眠** | 柔和降暗 + 乖巧闭眼打盹（`︶ ︶`） |

- **内置 4 套可热切换形态**：**云墨小幽灵（Mist Wisp，默认）**、**黑曜灵珠（Obsidian Sprite）**、**青瓷琉璃灵（Celadon Spirit）**、**极简商务光环（Minimal Halo）**，支持通过 `@heymoss/orb-engine` 扩展自定义皮肤。

---

### 2. 新一代实时语音对话 & 灵动岛式交互
基于 Rust 原生音频引擎（`cpal`：macOS CoreAudio / Windows WASAPI），全程零 Python 依赖：

```text
[待命 / 自动监听] ─▶ [本地 0-Token VAD + 500ms 环形预录] ─▶ [双引擎 STT + 灵动岛微药丸]
                                                                      │
[自动续听 / 休眠] ◀── [空间画布 + 按需流式 TTS] ◀── [自主 Agent 循环] ◀── [唤醒词 / 声控守门]
```

- **0-Token 静音门控与 500ms 预录**：平时仅在本地内存循环缓冲音频，不上传云端、0 Token 消耗；本地能量 VAD 检出人声（自动丢弃 `< 220ms` 键盘声/咳嗽噪点）后，连同前 500ms 预录延迟启动识别，彻底告别开头吞字。
- **灵动岛式迷你微药丸**：等待开口时收窄为与精灵头部等宽的精致微药丸（`~73×22px`）承载极光声波；吐出实时文字瞬间弹簧横展为 `28px` 纤细字幕条（位置支持 `自动` / `上方` / `下方` 自由配置）。
- **静默待命与强容错唤醒双模式**：
  - 默认以 **`静默待命`** 启动（不占麦克风），也可一键切为后台 **`自动音频监听`** 并默认启用 **`Hey, moss`** 唤醒词守门。
  - **4 层发音与跨语种强容错引擎**：兼容英语口音误识（如 `Hey boss` / `Hey moth` / `Hey mars`）、中/日/韩/俄听写音译（如 `嘿莫斯` / `黑墨斯`）及自定义唤醒词，未唤醒时的日常聊天 0 LLM Token 本地丢弃；唤醒后开启 30 秒免重复唤醒热窗。
  - 支持 **连续对话（Continuous Live）**（停顿自动断句发送，说「先这样 / 结束对话」0-Token 本地退出）与 **按住说话（Push-to-Talk：`Alt/Option + Space`）**。
- **默认静音播报 & 自然声控口令**：
  - 出厂默认 **`静音画布（Silent HUD）`**，绝不在办公或公共场合突然出声；
  - 对话中直接用自然语言控制声音（「念给我听 / 用语音回复」按需朗读、「闭嘴 / 别念了 / 静音」立即停播），或点击回复卡片上的小喇叭随时点读；
  - 播报前自动清洗 Markdown 符号、代码块与 URL，由 `SentenceChunker` 按短句流式切分（支持本机系统语音与 OpenAI 兼容 TTS）。
- **毫秒级插话打断与中途纠偏**：播报中一开口即 `< 20ms` 停播（Barge-in）；多步任务执行中开口可直接 **中止**（「停 / 别做了」）或 **中途改向**（「换个关键词搜」），无需重启任务。

---

### 3. 无界空间输出画布 & 静默图文指挥窗
- **无界空间画布（Ambient Spatial Stage）**：回复以 50fps 打字机流式直接投影在桌面上，自适应轻胶囊、透明大字幕或可滚动半透明阅读卡片，平时零边框遮挡，悬停才浮现微控按钮。
- **三档回复详略风格**：
  - **`简洁直达（默认）`**：直奔结论，拒绝啰嗦长总结。
  - **`仅动作静默`**：纯桌面操控任务成功完成后零弹窗静默收尾。
  - **`详细解释`**：需要深入分析时输出完整步骤与说明。
- **静默图文指挥窗（`Cmd/Ctrl + Shift + Space`）**：随时打字、粘贴或拖拽截图，完整适配中文/日文输入法候选词回车防误发（IME-Safe），支持单轮使用 `/auto`、`/host`、`/virtual` 强制路由。

---

### 4. 混合电脑自主操控（`ExecutionRouter`）

| 模式 | 运行策略 |
| :--- | :--- |
| **`自动切换 (Auto)`** *（默认）* | 网页查资料智能走虚拟小窗，本地软件与系统操控自动走本机原生驱动 |
| **`仅本机原生 (Host Native)`** | 通过 macOS Accessibility / Windows UI Automation、原生键鼠注入、屏幕视觉/OCR 与本地 MCP 工具直接操作桌面软件 |
| **`仅虚拟小窗 (Virtual Stage PiP)`** | 复用本机 Chrome/Edge 拉起隔离画中画浏览器，后台运行绝不抢主屏鼠标；支持一键 **人工接管（Take Over）** 完成扫码登录/验证码，以及高频流程 **0-Token 技能缓存回放** |

---

### 5. 全开放模型生态（BYOK · 本地免 Key · 全自定义）

| 分类 | 内置预设服务商 |
| :--- | :--- |
| **国内直连** | DeepSeek、通义千问 (Qwen)、智谱 GLM、Moonshot Kimi、硅基流动 (SiliconFlow) |
| **国际主流** | OpenAI、Anthropic Claude、Google Gemini、OpenRouter |
| **本地隐私（免 Key）** | Ollama（`http://127.0.0.1:11434/v1`） |
| **完全自定义** | 5 种协议自由选择（`OpenAI Chat Completions` / `OpenAI Responses` / `Anthropic Messages` / `Google Interactions` / `Gemini`）、任意 `Base URL`、一键拉取 `/models` 列表与可选 API Key |

- **精细化 Token 成本控制**：
  - **Tier 0 本地确定性直答**：报时、打开 App 等简单指令 `< 20ms` 零 Token 秒执行；
  - **上下文强剪枝**：DOM/AX 树剪枝至 `≤ 255` 交互节点，历史视觉滑动仅保留最新 1 帧（`ContextCompactor`）；
  - **缓存感知预算熔断**：全协议识别 Prompt Cache（含 OpenAI `cached_tokens`、DeepSeek `prompt_cache_hit_tokens`、Anthropic `cache_read_input_tokens`、Gemini `cachedContentTokenCount`），缓存命中部分按 `20%` 等效权重折算记账，配合三档预算（`省电 40k` / `均衡 120k` / `性能 250k`）与停滞死循环检测。

---

### 6. 多语言与全局热同步
出厂默认 **English**，完整支持 **11 种国际主流语言**（及 `跟随系统` 自动识别），切换后实时热同步悬浮窗、右键菜单、设置中心、系统托盘与原生窗口标题：

> **English** · **简体中文** · **繁體中文** · **日本語** · **한국어** · **Español** · **Français** · **Deutsch** · **Português (BR)** · **Русский** · **العربية** *（完整原生 RTL 排版）*

---

### 7. 深空黑曜设置中心 & 原生安全护栏

![HeyMoss — 深空黑曜设置中心与桌面交互](./assets/heymoss-obsidian-studio.jpg)

- **极简 5 页控制中心**：模型与路由 · 外观与伴侣 · 语音与输入 · 操控与扩展 · 安全与隐私；6 大前端窗口按需 `React.lazy` 懒加载，常驻内存极低。
- **密钥零明文落盘（`credentials.vault`）**：API Key 绝不明文写入普通配置或日志；默认采用跨平台权限隔离加密凭证库（Windows 原生 DPAPI `CryptProtectData` / macOS `0600` 设备绑定 AES-256-GCM，免反复弹出系统钥匙串密码框），并保留可选系统原生钥匙串模式。
- **256-bit 本地鉴权 IPC**：Agent Core Sidecar 严格仅监听 `127.0.0.1`，强校验父进程通过 `stdin` 注入的一次性 256-bit Session Token。
- **防间接提示词注入**：所有外部网页、屏幕、文件与第三方 MCP 返回内容均隔离在防逃逸的 `<untrusted_data>` 边界内。
- **不可伪造原始参数审批**：支持 `每次询问` 与 `总是允许` 策略；敏感动作暂停执行并硬渲染真实文件路径、完整命令与目标域名等待用户确认。
- **杀软友好急停与权限自检**：待机零全局键盘钩子，仅在 `Acting` 期按需挂载双击 `ESC` 硬件急停；切入密码管理器自动暂停感知；设置页内置系统权限实时检测与一键跳转（屏幕录制 / 辅助功能 / 语音识别）。

---

## 常用快捷键与交互

| 操作 | macOS | Windows |
| :--- | :--- | :--- |
| 呼出 / 收起静默图文指挥窗 | `Cmd + Shift + Space` | `Ctrl + Shift + Space` |
| 语音对话 / 按住说话 | `Option + Space` | `Alt + Space` |
| 硬件级紧急停止 *（执行态生效）* | 连按两次 `ESC` | 连按两次 `ESC` |
| 唤起交互 / 切换语音与文字 | 单击 / 双击悬浮灵体 | 单击 / 双击悬浮灵体 |
| 快捷菜单（自动监听 / 静音 / 隐私锁 / 设置） | 右键点击悬浮灵体 | 右键点击悬浮灵体 |

---

## 技术架构

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  桌面原生壳 (Tauri v2 + Rust + React 19)                                    │
│  ├── 无底框 3D 表情灵体 · 无界空间输出画布（React.lazy 按窗口懒加载）        │
│  ├── 静默图文指挥窗 · 画中画虚拟小窗 · 5 页深空黑曜设置中心                  │
│  ├── 跨平台 Trait 隔离层 (platform/{macos,windows}/ 双端对等实现)            │
│  ├── 原生音频 + 0-Token VAD + 实时字幕 · 加密凭证库 · 按需 2×ESC 急停锁      │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ 127.0.0.1 HTTP/SSE (256-bit stdin 鉴权)
┌───────────────────────────────▼────────────────────────────────────────────┐
│  Agent Core Sidecar (Node.js 单文件 esbuild 打包产物)                       │
│  ├── 多协议统一 LLM 客户端 & 可选高速路由控制面                              │
│  ├── AutonomousAgentLoop · ContextCompactor · SkillCacheEngine             │
│  ├── ActionSecurityGuard · ApprovalGate · 缓存折算 LoopAndBudgetGuard       │
│  └── ExecutionRouter ──► Tier-0 规则 │ MCP (stdio) │ 本机原生 │ 虚拟小窗    │
└────────────────────────────────────────────────────────────────────────────┘
```

### 仓库结构

```text
heymoss/
├── apps/
│   └── desktop/             # Tauri v2 桌面端应用（Rust 原生核心 + React 19 前端）
├── packages/
│   ├── shared/              # 跨进程 Zod 契约、服务商预设、语音切分与唤醒词容错引擎
│   ├── orb-engine/          # 3D 表情灵体渲染引擎与可插拔形态注册表
│   ├── agent-core/          # 鉴权 Sidecar、多协议 LLM 适配器、自主执行循环
│   ├── drivers/             # ExecutionRouter、Tier-0 规则、MCP 客户端、虚拟浏览器驱动
│   ├── security-guard/      # 三色安全护栏、<untrusted_data> 隔离、审批门与预算熔断
│   └── extensions-api/      # 面向第三方模块的中立扩展接口
└── assets/                  # 官方 Logo、应用图标与展示素材
```

---

## 快速上手

### 环境要求
- **Rust** `1.82+`（`rustc` / `cargo`）
- **Node.js** `22+`
- **pnpm** `9+`

### 本地开发运行

```bash
# 1. 克隆仓库
git clone https://github.com/calmlim/heymoss.git
cd heymoss

# 2. 安装全仓依赖
pnpm install

# 3. 启动桌面端开发模式（自动构建 sidecar 并拉起 Vite 与 Tauri）
pnpm dev:desktop
```

### 全仓构建与校验

```bash
pnpm -r typecheck
pnpm -r test
pnpm --filter @heymoss/desktop build
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

---

## 参与贡献与安全披露

- **参与贡献**：请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 了解工程规范、PR 校验要求及贡献者许可协议（CLA）。
- **安全漏洞上报**：如发现安全问题，请勿公开提 Issue，请按 [SECURITY.md](./SECURITY.md) 通过 GitHub Security Advisories 私密上报。

---

## 开源协议与商标声明

- **源代码协议**：基于 **[Apache License 2.0](./LICENSE)** 开源（见 [NOTICE](./NOTICE)）。
- **商标声明**：Apache-2.0 仅授权源代码使用，不授权 **HeyMoss** 名称、Logo 及品牌资产的商标权，详见 [TRADEMARK.md](./TRADEMARK.md)。

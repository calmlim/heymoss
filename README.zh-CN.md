<div align="center">

<img src="./assets/heymoss-app-icon.png" width="96" height="96" alt="HeyMoss" />

# HeyMoss

**常驻 macOS 与 Windows 桌面的开源多模态 AI 伴侣**

*无底框 3D 伴侣（36 款原生形态）· 0-Token 静音门控与 AEC 语音 · 混合电脑自主操控 · 本地 Token 统计 · 11 国语言热同步 · BYOK 与本地优先*

[![Cross-Platform CI](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml)
[![Release](https://github.com/calmlim/heymoss/actions/workflows/release-community.yml/badge.svg)](https://github.com/calmlim/heymoss/releases)
[![License](https://img.shields.io/badge/License-Apache_2.0-2563eb.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS_%7C_Windows-0f172a.svg)](#快速上手)
[![Built with Tauri v2](https://img.shields.io/badge/Built_with-Tauri_v2_%2B_Rust-24c8db.svg)](https://v2.tauri.app/)
[![Zero Python Runtime](https://img.shields.io/badge/Python_依赖-零运行时依赖-10b981.svg)](#技术架构)
[![Languages](https://img.shields.io/badge/多语言-11_语种_%2B_RTL-38bdf8.svg)](#记忆历史与-11-国语言热同步)

[English](./README.md) · **简体中文**

[核心能力](#核心能力全景) · [技术架构](#技术架构) · [安全与隐私](#安全与隐私纵深防御) · [快捷键](#常用快捷键与交互) · [快速上手](#快速上手)

</div>

<br />

![HeyMoss — 6 大实时表情态与无界桌面交互工作区](./assets/heymoss-companion-states.png)

---

## 为什么选择 HeyMoss？

传统 AI 工具大多把你困在浏览器标签页里，每次提问都要反复切窗、截屏、复制粘贴上下文。

**HeyMoss** 基于 **Tauri v2 + Rust + React 19** 构建，**全程零 Python 运行时依赖**，以一颗轻量化、无底框的桌面原生 AI 伴侣常驻你的工作区：

- **无边框常驻，零杂乱打扰**：纯程序化 **3D 表情灵体**（待机 CPU `< 1%`），内置 **36 款可热切换形态**；回复以流式打字机直接铺在底色自适应的 **无界空间画布** 上，纯动作指令更支持零弹窗静默收尾。
- **能说能听，也能彻底静音办公**：本地 0-Token VAD、硬件回声消除、系统媒体播放避让与强容错 `Hey, moss` 语音唤醒一应俱全；在安静办公环境也可一键呼出纯净悬浮单行药丸命令栏（`Cmd/Ctrl + Shift + Space`）。
- **按需视觉感知，真手操控电脑**：非视觉问答严格 **0 视觉 Token**，仅在需要时零延迟复用预截屏帧或 Set-of-Marks 控件标注；支持自主操控 macOS / Windows 原生软件、接入本地 MCP 工具，或在隔离画中画虚拟浏览器中查资料绝不抢占主屏鼠标。
- **模型、密钥与消耗账本完全自主掌控**：自由管理无限套自定义模型档案（国内直连 / 国际主流 / 5 协议全自定义 / 免 Key 本地 **Ollama**），密钥本地加密落盘（`credentials.vault`），内置按自然日统计的 **Token 消耗看板**。

---

## 核心能力全景

### 1. 无底框 3D 伴侣与 36 款原生程序化形态

由 `@heymoss/orb-engine` 驱动，悬浮在透明无边框画布上，拖拽自带物理弹簧惯性，支持 `28px` – `180px` 无级缩放；悬停快捷工具坞默认隐藏（可在设置中自由配置为 `隐藏` / `顶部` / `底部`）。

| 运行状态 | 实时动态表现 |
| :--- | :--- |
| **待机 (Idle)** | 轻盈呼吸悬浮、自然随机眨眼、视线自主漫游与可选鼠标跟随 |
| **聆听 (Listening)** | 侧身歪头倾听 + 头顶灵动岛式极光微药丸（`~73×22px`），开口即平滑展宽显示实时字幕 |
| **思考 (Thinking)** | 双眼化作闪烁四芒星（`✦ ✦`）+ 3D 前后遮挡极光星轨轻旋 |
| **执行 (Acting)** | 切换电青色扫屏护目镜（Visor）+ 外圈精密进度刻度盘 |
| **高危审批 (Approval)** | 暖琥珀双环警示光 + 警觉眼神，联动不可伪造参数硬确认卡片 |
| **隐私休眠 (Sleep)** | 柔和降暗 + 乖巧闭眼打盹（`︶ ︶`），自动暂停屏幕视觉感知 |

- **8 大美学分类、36 款内置形态**：*灵兽 (8)* · *经典 (4)* · *科幻 (7)* · *光影 (3)* · *东方 (6)* · *西方 (3)* · *中东 (2)* · *角色 (3)* —— 从默认 **云墨小幽灵（Mist Wisp）**、办公低调 **极简光环（Minimal Halo）**，到 **水墨锦鲤**、**方舟反应堆**、**量子超立方**、**太极八卦**，在设置中心支持搜索筛选与实时画廊一键切换。
- **分层悬浮右键菜单**：一键切换自动语音监听、静音/语音播报、**视觉屏蔽（Vision Shield，一键暂停一切截屏）** 与隐私休眠锁；内置 **模型快切子菜单** 热切换已保存模型，并直达指令栏、历史与记忆、设置中心、硬件急停与退出应用。

![HeyMoss — 36 款伴侣形态实时画廊](./assets/heymoss-themes-gallery.png)

---

### 2. 新一代实时语音管道与声学抗干扰

基于 Rust 原生音频引擎（`cpal`：macOS CoreAudio / Windows WASAPI），零 Python 依赖：

- **0-Token 本地静音门控 + 500ms 预录**：平时音频只在本地 500ms 环形内存中循环缓冲，不上传云端；本地能量 VAD 结合声学人声判别器（自动剔除键盘敲击、50/60Hz 电源哼声与白噪）确认开口后再启动识别，空闲态 **0 Token 消耗**且绝不吞首字。
- **硬件级回声消除与外放避让**：macOS 启用原生 `VoiceProcessingIO`（AEC）回声消除，并结合系统音频播放状态检测（播放音乐、视频或开会时可选自动暂停唤醒监听），有效避免电脑外放声触发误唤醒。
- **4 层跨语种强容错唤醒引擎**：默认以安静的 **`静默待命`** 启动；切为 **`自动音频监听`** 后默认启用 **`Hey, moss`** 守门，兼容英语口音漂移（`Hey boss` / `Hey moth` / `Hey mars`）、中/日/韩/俄音译听写及自定义唤醒词，日常闲聊 0 LLM Token 本地丢弃；唤醒后开启 30 秒免重复唤醒热窗。
- **灵动岛式迷你微药丸**：待听态仅呈现与精灵头部等宽的 `~73×22px` 极光声波微药丸，开口即弹簧横展为 `28px` 实时字幕条（位置支持 `自动` / `上方` / `下方`）。
- **默认静音、毫秒插话打断与中途纠偏**：
  - 出厂默认 **`静音画布（Silent HUD）`**，绝不在公共或办公场合突然出声；
  - 对话中随时自然口令控音（「念给我听 / 用语音回复」按需朗读，「闭嘴 / 别念了 / 静音」立即停播），或点击卡片小喇叭点读；`SentenceChunker` 自动清洗 Markdown、代码块与 URL 并按短句流式播报；
  - 播报中开口 `< 20ms` 瞬停（Barge-in）；多步自主任务执行中开口可直接 **中途改向**（「换个关键词搜」）或 **立即中止**（「停」）。

---

### 3. 底色自适应空间画布 & 纯净悬浮药丸命令栏

- **无界空间输出画布（Ambient Spatial Canvas）**：回复以 50fps 打字机流式直铺桌面，自适应轻胶囊、无框大字幕或可滚动半透明阅读纸。轻量级区域亮度采样自动识别浅色 / 深色 / 混合壁纸并调整文字对比度与柔和羽化衬底，**零 LLM 开销**。
- **三档回复详略风格**：**`简洁直达（默认）`** 拒绝啰嗦总结；**`仅动作静默`** 让纯桌面操控任务零弹窗静默完成；**`详细解释`** 在需要深度拆解时输出完整说明。
- **极简透明单行药丸命令栏（`Cmd/Ctrl + Shift + Space`）**：彻底去除厚重灰底方框，支持截图粘贴与拖拽、中文/日文输入法候选词回车防误发（IME-Safe），并支持单轮 `/auto`、`/host`、`/virtual` 路由覆盖。

---

### 4. 混合电脑自主操控与按需视觉感知

通过 `ExecutionRouter` 随时切换三种执行模式：

| 模式 | 运行策略 |
| :--- | :--- |
| **`自动切换 (Auto)`** *（默认）* | 网页信息检索自动走隔离虚拟小窗，本机应用与系统操作自动走原生桌面驱动 |
| **`仅本机原生 (Host Native)`** | 结合 macOS Accessibility / Windows UI Automation、平滑贝塞尔光标滑行与拖拽、缓动滚轮翻页、窗口贴靠与跨屏排布、剪贴板读写、媒体控制、OS 原生 OCR 与本地 MCP 工具直接操作软件 |
| **`仅虚拟小窗 (Virtual Stage PiP)`** | 复用系统 Chrome/Edge 拉起隔离画中画浏览器，后台执行绝不抢主屏鼠标；支持一键 **人工接管（Take Over）** 完成扫码登录/验证码，以及高频操作 **0-Token 技能缓存直放** |

- **按需零延迟混合视觉（零闲置视觉税）**：
  - 纯文本问答、系统命令与非视觉指令严格 **0 张图片、0 视觉 Token**；
  - 语音提问触发时后台并行预捕获 `960px` 轻帧，仅当意图涉及屏幕视觉时零延迟复用，避免重复截屏；
  - 执行期支持 **Set-of-Marks (SoM)** 可交互控件红框编号标注、局部区域高清放大截图（`desktop_screenshot` region）与动作后局部像素 Diff 视觉闭环验证（macOS 原生 ScreenCaptureKit + Windows 纯 Rust Win32 GDI32 与持久化 UIA/OCR Worker，双端毫秒级对等）。
- **极致纯净操控反馈层（Action Overlay）**：执行原生操控时仅展示克制的几何点击涟漪、平滑拖拽轨迹与滚动指向，告别杂乱文字横幅。
- **5 大内置免 Python 社区 MCP 预设**：支持一键添加与在线健康探测（延迟与工具数）的 `filesystem`、`memory`、`sequential-thinking`、`playwright`、`github`（`npx` 免 Python），同时兼容任意自定义 `stdio` MCP Server。

---

### 5. 多模型配置库、本地 Token 消耗统计与成本工程

![HeyMoss — 深空黑曜设置中心、Token 消耗统计与多模型档案库](./assets/heymoss-settings-models.png)

- **已保存模型档案库（Saved Model Profiles）**：自由新建、自定义名称、复制、测速连通性、一键拉取 `/models`、配置思考深度（`off / low / medium / high`）并热切换多套模型配置；每套档案拥有独立加密密钥槽，并同步至悬浮球右键菜单一键秒切。

| 分类 | 内置预设与协议支持 |
| :--- | :--- |
| **国内直连** | DeepSeek、通义千问 (Qwen)、智谱 GLM、Moonshot Kimi、硅基流动 (SiliconFlow) |
| **国际主流** | OpenAI、Anthropic Claude、Google Gemini、OpenRouter |
| **本地隐私（免 Key）** | Ollama（`http://127.0.0.1:11434/v1`） |
| **完全自定义** | 5 种协议自由切换（`OpenAI Chat Completions` / `OpenAI Responses` / `Anthropic Messages` / `Google Interactions` / `Gemini`）、任意 `Base URL` 与可选 API Key |

- **零数据库本地 Token 用量统计（`token_usage.json`）**：
  - 按本机自然日分桶原子落盘（自动保留近 400 天，无需 SQLite 膨胀依赖）；
  - 实时聚合 **今日 / 本周（自然周周一至今）/ 本月（1 号至今）/ 累计** 总量及入/出拆分，统一校准 OpenAI / DeepSeek / Anthropic / Gemini 缓存口径并计算 **Prompt Cache 命中率**，同步统计 **0-Token 省流次数**、**近 7 天趋势柱状图**、**按模型消耗分布**，并在历史对话中展示每条回复的单次消耗微标。
- **三层 Token 成本防线**：
  - **Tier-0 本地规则直答**：高频确定性指令 `< 20ms` 零 Token 秒回；
  - **强剪枝上下文**：DOM/AX 树剪枝至 `≤ 255` 交互节点，历史视觉滑动仅保留最新 1 步（`ContextCompactor`）；
  - **缓存感知预算熔断**：缓存命中输入按 `20%` 等效权重折算，配合三档任务预算（`省电 40k` / `均衡 120k` / `性能 250k`）与停滞循环自动熔断。

---

### 6. 记忆、历史与 11 国语言热同步

- **独立「历史与记忆」页**：
  - **持久化对话历史**：跨重启保留、支持关键词检索、一键复制/删除与单轮 Token 消耗徽标（`1.5K tok` / `0 tok ⚡`），落盘前自动对意外出现的 API Key / 私钥进行脱敏；
  - **长期个人记忆库（`memory.json`）**：按偏好、个人资料、工作流、环境分类管理，支持手动维护与 Agent 自主学习更新，并内置明文密钥拦截护栏。
- **6 页深空黑曜控制中心**：模型 · 外观 · 语音与输入 · 操控与扩展 · 历史与记忆 · 安全与隐私；6 大窗口按需 `React.lazy` 懒加载，侧边栏内置 **开源版本更新一键检测**。
- **11 国语言全局热同步**（默认 **English**，支持 `跟随系统`）：一键切换后同步刷新全部窗口、右键菜单、语音状态提示、系统托盘与原生窗口标题：

> **English** · **简体中文** · **繁體中文** · **日本語** · **한국어** · **Español** · **Français** · **Deutsch** · **Português (BR)** · **Русский** · **العربية** *（原生 RTL 排版）*

---

## 安全与隐私纵深防御

| 安全防线 | 工程实现 |
| :--- | :--- |
| **加密凭证库 (`credentials.vault`)** | API Key 绝不明文写入普通配置或日志；Windows 使用原生 DPAPI（`CryptProtectData`），macOS 使用 `0600` 设备绑定 AES-256-GCM（免系统钥匙串密码框反复打扰），并保留可选系统钥匙串模式。 |
| **256-bit 本地鉴权 IPC** | Agent Core Sidecar 严格仅监听 `127.0.0.1`，强校验父进程经 `stdin` 注入的一次性 256-bit Session Token。 |
| **OS 级 Shell 内核沙箱** | `shell.exec` 执行前剥离全部敏感环境变量（`*_API_KEY`、`*_TOKEN`、`SSH_AUTH_SOCK` 等），并在 macOS 通过 Seatbelt（`sandbox-exec`）核级封锁 `~/.ssh`、`~/.aws`、`Keychains`、主浏览器 Cookie/密码库及 HeyMoss 凭证/历史/记忆/用量文件。 |
| **防间接提示词注入** | 所有外部网页、截屏/OCR、文件与第三方 MCP 返回结果均包裹在防逃逸 `<untrusted_data>` 数据隔离边界内。 |
| **不可伪造参数硬审批** | 变更类操作展示真实机械参数（真实路径、完整命令、目标域名）；发消息、发邮件、删除文件等不可逆外部操作即使在 `总是允许` 模式下仍强制触发硬确认。 |
| **杀软友好硬件急停** | 待机态零全局键盘钩子（绝不常驻 `WH_KEYBOARD_LL`），仅在自主执行窗口期按需挂载双击 `ESC` 硬件级急停锁。 |
| **隐私黑名单与视觉屏蔽** | 切入密码管理器（`1Password`、`Bitwarden`、`Keychain Access`、`KeePassXC`）自动暂停感知并休眠；支持右键一键开启 **视觉屏蔽（Vision Shield）** 与设置页系统权限实时自检。 |

---

## 技术架构

```mermaid
flowchart TB
  subgraph Shell["桌面原生壳 (Tauri v2 + Rust + React 19)"]
    direction LR
    UI["6 大按需懒加载窗口<br/>3D 伴侣 · 无界空间画布 · 纯净药丸命令栏<br/>画中画浏览器 · 操控反馈层 · 6 页黑曜设置中心"]
    Native["跨平台 Trait 隔离层 (platform/{macos,windows}/)<br/>ScreenCaptureKit / GDI32 · AX / UIA · Vision / WinRT OCR<br/>cpal + VPIO AEC · DPAPI / AES-GCM 凭证库 · 按需 2×ESC 急停"]
    Stores["本地原子持久化（零数据库依赖）<br/>config.json · credentials.vault · token_usage.json<br/>history.json · memory.json"]
  end

  subgraph Core["Agent Core Sidecar (Node.js 单文件 esbuild 产物)"]
    direction LR
    LLM["多协议统一 LLM 客户端<br/>OpenAI · Responses · Anthropic · Gemini · Interactions"]
    Loop["AutonomousAgentLoop<br/>ContextCompactor · SkillCacheEngine · SteeringQueue"]
    Guard["安全与成本护栏<br/>三色策略 · 不可逆硬确认 · &lt;untrusted_data&gt; · 缓存折算预算"]
    Router["ExecutionRouter<br/>Tier-0 规则 · Host 桌面桥 · MCP (stdio) · 虚拟浏览器 PiP"]
  end

  Shell <-->|"127.0.0.1 HTTP/SSE<br/>256-bit stdin Session Token 鉴权"| Core
```

### 仓库结构

```text
heymoss/
├── apps/
│   └── desktop/             # Tauri v2 桌面端应用（Rust 原生核心 + React 19 前端）
├── packages/
│   ├── shared/              # 跨进程 Zod 契约、服务商预设、用量类型、语音与唤醒引擎
│   ├── orb-engine/          # 36 款程序化伴侣渲染引擎与可插拔主题注册表
│   ├── agent-core/          # 鉴权 Sidecar、多协议 LLM 适配器、自主执行循环
│   ├── drivers/             # ExecutionRouter、Tier-0 规则、OS 沙箱、MCP 客户端、虚拟浏览器
│   ├── security-guard/      # 三色安全护栏、<untrusted_data> 隔离、审批门与预算熔断
│   └── extensions-api/      # 面向第三方模块的中立扩展接口
└── assets/                  # 官方应用图标、品牌标识与 README 产品展示素材
```

---

## 常用快捷键与交互

| 操作 | macOS | Windows |
| :--- | :--- | :--- |
| 呼出 / 收起纯净药丸命令栏 | `Cmd + Shift + Space` | `Ctrl + Shift + Space` |
| 语音对话 / 按住说话 | `Option + Space` | `Alt + Space` |
| 硬件级紧急停止 *（执行态生效）* | 连按两次 `ESC` | 连按两次 `ESC` |
| 唤起交互 / 切换语音与文字 | 单击 / 双击悬浮灵体 | 单击 / 双击悬浮灵体 |
| 快捷菜单（监听 / 静音 / 视觉屏蔽 / 快切模型 / 历史） | 右键点击悬浮灵体 | 右键点击悬浮灵体 |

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

# 3. 启动桌面端开发模式（自动打包 sidecar 并拉起 Vite 与 Tauri）
pnpm dev:desktop
```

### 全仓构建与 CI 校验

```bash
pnpm -r typecheck
pnpm -r test
pnpm --filter @heymoss/desktop build
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### 安装包与更新
- 面向 **macOS（Apple Silicon / Intel）** 与 **Windows（x64）** 的社区版安装包通过 [GitHub Releases](https://github.com/calmlim/heymoss/releases) 持续发布。
- 在应用内点击 **设置 → 检查更新** 即可直连 GitHub Releases API 检查最新版本，全程零遥测上报。

---

## 参与贡献与安全披露

- **参与贡献**：请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 了解工程规范、PR 门禁校验与贡献者许可协议（CLA）。
- **安全漏洞上报**：如发现安全问题，请勿公开提 Issue，请按 [SECURITY.md](./SECURITY.md) 通过 GitHub Security Advisories 私密上报。

---

## 开源协议与商标声明

- **源代码协议**：基于 **[Apache License 2.0](./LICENSE)** 开源（见 [NOTICE](./NOTICE)）。
- **商标声明**：Apache-2.0 仅授权源代码使用，不授权 **HeyMoss** 名称、Logo 及品牌资产的商标权，详见 [TRADEMARK.md](./TRADEMARK.md)。

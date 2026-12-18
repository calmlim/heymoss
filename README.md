<div align="center">

<img src="./assets/heymoss-logo.svg" width="96" height="96" alt="HeyMoss Logo" />

# HeyMoss

**An Open-Source Ambient Desktop AI Companion for macOS & Windows**

*Frameless 3D Companion · Dynamic-Island Voice & Silent Office Mode · Autonomous Hybrid Computer Control · 11 Languages · BYOK & Local-First*

[![Cross-Platform CI](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-111319.svg)](#quick-start)
[![Built with Tauri v2](https://img.shields.io/badge/Built_with-Tauri_v2_%2B_Rust-24c8db.svg)](https://v2.tauri.app/)
[![Zero Python Runtime](https://img.shields.io/badge/Python_Runtime-Zero_Dependency-34d399.svg)](#architecture)
[![Languages](https://img.shields.io/badge/Languages-11_Locales_%2B_RTL-61dde6.svg)](#globalization--11-live-synced-languages)

**English** · [简体中文](./README.zh-CN.md)

</div>

<br />

![HeyMoss — Mist Wisp 3D Companion States & Workspace](./assets/heymoss-companion-states.jpg)

---

## Why HeyMoss?

Most AI tools trap you inside a browser tab and force you to copy-paste screenshots, tabs, and context back and forth.

**HeyMoss** lives directly on your desktop as a lightweight, frameless **3D expressive companion** built with **Tauri v2, Rust, and React 19** — with **zero Python runtime dependency**:

- **Speak naturally or stay 100% silent**: Use 0-token local VAD + fuzzy `Hey, moss` wake-word voice conversations, or press `Cmd/Ctrl + Shift + Space` for a silent multimodal command bar in the office.
- **See your desktop and take action**: Autonomously operate native macOS / Windows apps, read on-screen context, call local MCP tools, or research the web inside an isolated Picture-in-Picture browser without stealing your mouse cursor.
- **Keep your desktop clean**: Answers stream directly onto a frameless transparent **Ambient Spatial Canvas** — and pure desktop actions can even finish silently with zero popups.
- **Own your models & keys**: Connect any OpenAI, Claude, Gemini, DeepSeek, Qwen, GLM, Kimi, SiliconFlow, OpenRouter, custom OpenAI/Anthropic/Gemini endpoint, or keyless local **Ollama**.

---

## Feature Overview

### 1. Frameless 3D Expressive Companion (`< 1% Idle CPU`)
- **Zero boxy window chrome**: Floats seamlessly on your desktop with spring-inertia drag physics and continuous scaling (`28px` – `180px`). The hover quick-action dock stays hidden by default (configurable as `Hidden` / `Top` / `Bottom` in Settings).
- **Streamlined 6-item right-click menu**: Command Bar, Auto Voice Listen toggle, Mute / Speak toggle, Privacy Lock, Settings, and Hardware Emergency Stop.
- **6 Real-Time Expressive States**:

  | State | Visual Expression |
  | :--- | :--- |
  | **Idle** | Gentle breathing hover, natural blinking, autonomous gaze drift & optional pointer tracking |
  | **Listening** | Curious head tilt + compact Dynamic-Island micro-pill (`~73×22px`) that expands smoothly as speech streams |
  | **Thinking** | Glowing 4-point star eyes (`✦ ✦`) + 3D orbiting aurora ring |
  | **Acting** | Electric-cyan scanner visor + outer precision progress dial |
  | **Approval** | Warm amber rim glow + alert gaze paired with an unforgeable parameter confirmation card |
  | **Privacy Lock / Sleep** | Dimmed matte silhouette + peaceful closed eyes (`︶ ︶`) |

- **4 Built-In Forms**: **Mist Wisp** *(default)*, **Obsidian Sprite**, **Celadon Spirit**, and **Minimal Halo** *(discreet office mode)* — extensible via `@heymoss/orb-engine`.

---

### 2. Next-Gen Real-Time Voice & Dynamic-Island Interaction
Built on native Rust audio (`cpal`: macOS CoreAudio / Windows WASAPI) with zero Python dependencies:

```text
[Standby or Auto-Listen] ─▶ [Local 0-Token VAD + 500ms Ring Buffer] ─▶ [Dual-Engine STT + Micro-Pill]
                                                                                   │
[Auto-Resume / Sleep] ◀── [Spatial Canvas + On-Demand Streaming TTS] ◀── [Agent Loop] ◀── [Wake-Word / Voice Control]
```

- **Zero-Token Idle Listening & 500ms Pre-Roll**: Audio stays in a local 500ms ring buffer until local energy VAD detects real speech (discarding `< 220ms` clicks/coughs), so even cloud STT models consume **0 tokens while idle** and never clip the first syllable.
- **Dynamic-Island Micro-Pill**: Awaiting speech shows only a refined companion-width micro-pill (`~73×22px`) with an ambient aurora ribbon; the instant speech begins, it springs open into a clean `28px` live transcript pill (placement configurable: `Auto` / `Top` / `Bottom`).
- **Flexible Wake & Trigger Modes**:
  - Starts in quiet **`Standby`** by default, or switch to background **`Auto Listen`** with built-in **`Hey, moss`** wake-word gating (enabled by default).
  - **4-Layer Accent & Multilingual Fuzzy Wake Engine**: Accurately recognizes `Hey, moss` despite accent variations (`Hey boss` / `Hey moth` / `Hey mars`), cross-language phonetic transcriptions (Chinese, Japanese, Korean, Russian), and custom wake phrases while ignoring ordinary conversation with **0 LLM tokens**; opens a 30-second follow-up window after waking.
  - Supports **Continuous Live** turn-taking (auto-segments on pause, 0-token local exit phrases like *"stop listening"* / *"先这样"*) and **Push-to-Talk** (`Alt/Option + Space`).
- **Default-Quiet Playback & Natural Voice Control**:
  - Ships in **`Silent HUD`** mode by default — never talks unexpectedly in public or at work.
  - Control speech naturally mid-conversation (*"read that aloud"* / *"reply with voice"* for one-shot or persistent speech; *"mute"* / *"be quiet"* to stop immediately), or tap the speaker button on any response card.
  - Streaming sentence-level TTS (`SentenceChunker`) automatically strips Markdown, code fences, and raw URLs before playback (supports native OS speech & OpenAI-compatible TTS).
- **Millisecond Barge-In & Mid-Flight Steering**: Speaking while TTS plays stops audio in `< 20ms`. Speaking while an autonomous task is running lets you **steer** (*"search on Google instead"*) or **abort** (*"stop"*) without restarting.

---

### 3. Frameless Spatial Canvas & Silent Multimodal Command Bar
- **Ambient Spatial Canvas**: Replies stream word-by-word at 50fps directly over your desktop in adaptive styles (floating pill, large transparent subtitle typography, or scrollable translucent reading sheet) — zero persistent chrome until hovered.
- **3 Reply Verbosity Styles**:
  - **`Concise`** *(default)*: Direct, tight answers without rambling wrap-ups.
  - **`Action Silent`**: Pure action commands execute cleanly with zero trailing popup once completed.
  - **`Detailed`**: Step-by-step explanations and structured breakdowns when you want depth.
- **Silent Multimodal Command Bar (`Cmd/Ctrl + Shift + Space`)**: Type instructions, paste or drag-and-drop screenshots, use IME-safe Enter handling (won't accidentally send while selecting CJK candidates), and override execution per turn with `/auto`, `/host`, or `/virtual`.

---

### 4. Hybrid Autonomous Computer Control
Switch seamlessly between execution strategies at any time via `ExecutionRouter`:

| Mode | Behavior |
| :--- | :--- |
| **`Auto`** *(Default)* | Routes web research to the isolated virtual browser and native app control to your OS |
| **`Host Native`** | Directly controls macOS / Windows apps via Accessibility / UI Automation, keyboard/mouse injection, screen perception, OCR, and local MCP servers |
| **`Virtual Stage (Browser PiP)`** | Runs an isolated Picture-in-Picture browser reusing your system Chrome/Edge without hijacking your cursor, with one-click **Take Over** for logins/CAPTCHAs and **0-Token Skill Caching** for repeated flows |

---

### 5. Bring Your Own Model (BYOK, Local & Full Custom)
No vendor lock-in and zero mandatory subscriptions:

| Category | Built-in Presets |
| :--- | :--- |
| **Global** | OpenAI, Anthropic Claude, Google Gemini, OpenRouter |
| **China Direct** | DeepSeek, Qwen (DashScope), Zhipu GLM, Moonshot Kimi, SiliconFlow |
| **Local (Keyless)** | Ollama (`http://127.0.0.1:11434/v1`) |
| **Full Custom** | 5 selectable protocols (`OpenAI Chat Completions` / `OpenAI Responses` / `Anthropic Messages` / `Google Interactions` / `Gemini`), custom `Base URL`, one-click `/models` discovery, optional API key |

- **Smart Token & Cost Efficiency**:
  - **Tier-0 Local Rules**: Instant deterministic commands (`< 20ms`, `0` tokens).
  - **Pruned Context**: Compact DOM/AX trees (`≤ 255` interactive nodes) and single-step visual history sliding (`ContextCompactor`).
  - **Cache-Aware Budget Guard**: Prompt Caching enabled across providers (including OpenAI `cached_tokens`, DeepSeek `prompt_cache_hit_tokens`, Anthropic `cache_read_input_tokens`, and Gemini `cachedContentTokenCount`), discounting cached inputs at `20%` effective weight under `Eco (40k)` / `Balanced (120k)` / `Performance (250k)` task caps + stagnation loop protection.

---

### 6. Globalization & 11 Live-Synced Languages
Ships in **English** by default and live-syncs all windows, context menus, voice notices, system tray items, and native window titles across **11 languages** (plus `Follow System` auto-detection):

> **English** · **简体中文** · **繁體中文** · **日本語** · **한국어** · **Español** · **Français** · **Deutsch** · **Português (BR)** · **Русский** · **العربية** *(full RTL layout)*

---

### 7. Obsidian Settings Center & Security by Design

![HeyMoss — Obsidian Settings Center & Desktop Interactions](./assets/heymoss-obsidian-studio.jpg)

- **5-Tab Control Center**: *Models & Routing* · *Appearance & Companion* · *Voice & Interaction* · *Automation & Extensions* · *Security & Privacy* — lazy-loaded per window via `React.lazy`.
- **Zero-Plaintext Encrypted Vault (`credentials.vault`)**: API keys are never written in plaintext. Stored encrypted at rest using Windows native DPAPI (`CryptProtectData`) or macOS `0600` device-bound AES-256-GCM (zero repeated OS keychain password popups), with optional OS Keychain mode.
- **256-bit Authenticated Local IPC**: The local Agent Core sidecar binds strictly to `127.0.0.1` and enforces a one-time 256-bit session token passed over `stdin`.
- **Prompt Injection Boundary**: All external web pages, screenshots/OCR, files, and third-party MCP responses are isolated inside escaped `<untrusted_data>` delimiters.
- **Unforgeable Parameter Approvals**: Configurable approval policy (`Ask Every Time` or `Auto Allow`); sensitive actions render exact raw mechanical parameters (paths, commands, target domains) before execution.
- **Antivirus-Friendly Hardware Kill Switch**: Zero idle global keyhooks. Double-`ESC` hardware stop is armed exclusively during active automation windows. Built-in privacy blacklist pauses perception when password managers are focused, and Settings includes live OS permission checks (Screen Recording, Accessibility, Speech Recognition).

---

## Shortcuts & Quick Controls

| Action | macOS | Windows |
| :--- | :--- | :--- |
| Toggle Silent Command Bar | `Cmd + Shift + Space` | `Ctrl + Shift + Space` |
| Voice Conversation / Push-to-Talk | `Option + Space` | `Alt + Space` |
| Hardware Emergency Stop *(while acting)* | Double-tap `ESC` | Double-tap `ESC` |
| Invoke / Switch Companion Mode | Click / Double-click Companion | Click / Double-click Companion |
| Quick Menu (Auto-Listen, Mute, Privacy, Settings) | Right-click Companion | Right-click Companion |

---

## Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  Desktop Shell (Tauri v2 + Rust + React 19)                                │
│  ├── Frameless 3D Companion · Ambient Spatial Canvas (React.lazy windows)  │
│  ├── Silent Command Bar · Virtual Browser PiP · 5-Tab Obsidian Settings    │
│  ├── Cross-Platform Trait Layer (platform/{macos,windows}/ parity modules) │
│  ├── Native Audio + 0-Token VAD + Live STT · Encrypted Vault · 2×ESC Lock  │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ 127.0.0.1 HTTP/SSE (256-bit stdin token)
┌───────────────────────────────▼────────────────────────────────────────────┐
│  Agent Core Sidecar (Node.js single-file esbuild bundle)                   │
│  ├── Unified Multi-Protocol LLM Client & Optional Fast Decision Router     │
│  ├── AutonomousAgentLoop · ContextCompactor · SkillCacheEngine             │
│  ├── ActionSecurityGuard · ApprovalGate · Cache-Aware LoopAndBudgetGuard   │
│  └── ExecutionRouter ──► Tier-0 Rules │ MCP (stdio) │ Native │ Browser PiP │
└────────────────────────────────────────────────────────────────────────────┘
```

### Workspace Layout

```text
heymoss/
├── apps/
│   └── desktop/             # Tauri v2 desktop app (Rust native core + React 19 UI)
├── packages/
│   ├── shared/              # Cross-process Zod schemas, provider presets, voice & wake engine
│   ├── orb-engine/          # 3D expressive companion renderer & pluggable theme registry
│   ├── agent-core/          # Authenticated sidecar, LLM protocol adapters, autonomous loop
│   ├── drivers/             # ExecutionRouter, Tier-0 engine, MCP client, Browser PiP driver
│   ├── security-guard/      # Risk guard, <untrusted_data> wrapper, approval gate, budget guard
│   └── extensions-api/      # Neutral extension interfaces for third-party modules
└── assets/                  # Logos, icons, and README showcase media
```

---

## Quick Start

### Prerequisites
- **Rust** `1.82+` (`rustc` & `cargo`)
- **Node.js** `22+`
- **pnpm** `9+`

### Run Locally

```bash
# 1. Clone the repository
git clone https://github.com/calmlim/heymoss.git
cd heymoss

# 2. Install dependencies
pnpm install

# 3. Start the desktop app in development mode
#    (bundles the agent-core sidecar, starts Vite, and launches Tauri)
pnpm dev:desktop
```

### Build & Verify

```bash
pnpm -r typecheck
pnpm -r test
pnpm --filter @heymoss/desktop build
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

---

## Contributing & Security

- **Contributing**: See [CONTRIBUTING.md](./CONTRIBUTING.md) for engineering guidelines, pull request checks, and the Contributor License Agreement (CLA).
- **Security**: Please report vulnerabilities privately via GitHub Security Advisories as described in [SECURITY.md](./SECURITY.md).

---

## License & Trademarks

- **Source Code**: Licensed under the **[Apache License 2.0](./LICENSE)** (see [NOTICE](./NOTICE)).
- **Trademarks**: Apache-2.0 grants rights to the source code only and does not grant rights to the **HeyMoss** name, logos, or brand assets. See [TRADEMARK.md](./TRADEMARK.md) for details.

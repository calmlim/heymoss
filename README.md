<div align="center">

<img src="./assets/heymoss-app-icon.png" width="96" height="96" alt="HeyMoss" />

# HeyMoss

**An Open-Source Ambient Desktop AI Companion for macOS & Windows**

*Frameless 3D Companion (36 Forms) · 0-Token VAD & AEC Voice · Hybrid Computer Control · Local Token Analytics · 11 Languages · BYOK & Local-First*

[![Cross-Platform CI](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/calmlim/heymoss/actions/workflows/ci-cross-platform.yml)
[![Release](https://github.com/calmlim/heymoss/actions/workflows/release-community.yml/badge.svg)](https://github.com/calmlim/heymoss/releases)
[![License](https://img.shields.io/badge/License-Apache_2.0-2563eb.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS_%7C_Windows-0f172a.svg)](#quick-start)
[![Built with Tauri v2](https://img.shields.io/badge/Built_with-Tauri_v2_%2B_Rust-24c8db.svg)](https://v2.tauri.app/)
[![Zero Python Runtime](https://img.shields.io/badge/Python_Runtime-Zero_Dependency-10b981.svg)](#architecture)
[![Languages](https://img.shields.io/badge/Languages-11_Locales_%2B_RTL-38bdf8.svg)](#memory-history--11-live-synced-languages)

**English** · [简体中文](./README.zh-CN.md)

[Features](#core-capabilities) · [Architecture](#architecture) · [Security](#security--privacy-by-design) · [Shortcuts](#shortcuts--quick-controls) · [Quick Start](#quick-start)

</div>

<br />

![HeyMoss — 6 Live Expressive States & Ambient Desktop Workspace](./assets/heymoss-companion-states.png)

---

## Why HeyMoss?

Most AI tools trap you inside a browser tab and force you to copy-paste screenshots, window titles, and terminal output back and forth.

**HeyMoss** is a lightweight, native desktop AI companion built with **Tauri v2, Rust, and React 19** — requiring **zero Python runtime**:

- **Ambient presence, zero window clutter**: Lives directly on your desktop as a frameless **3D procedural companion** (`< 1%` idle CPU) with **36 built-in forms**, streaming answers onto a backdrop-adaptive **Spatial Canvas** or executing pure actions silently with zero popups.
- **Natural voice or 100% silent office mode**: Combines 0-token local VAD, hardware acoustic echo cancellation, system-media ducking, and fuzzy `Hey, moss` wake-word gating with a sleek single-pill silent command bar (`Cmd/Ctrl + Shift + Space`).
- **On-demand vision & real computer control**: Keeps non-visual chat strictly at **0 vision tokens**, attaches pre-captured frames or Set-of-Marks annotations only when needed, operates native macOS / Windows apps, invokes local MCP servers, or researches inside an isolated Picture-in-Picture browser without hijacking your cursor.
- **Own your models, keys, and usage data**: Manage unlimited custom model profiles across global, China-direct, custom-protocol, or keyless local **Ollama** endpoints — with encrypted local key storage (`credentials.vault`) and built-in daily/weekly/monthly **Token Usage Analytics**.

---

## Core Capabilities

### 1. Frameless 3D Companion & 36 Built-In Procedural Forms

Powered by `@heymoss/orb-engine`, HeyMoss renders directly on a transparent frameless canvas with spring-inertia drag physics, continuous scaling (`28px` – `180px`), and an optional hover quick-action dock (hidden by default; configurable as `Hidden` / `Top` / `Bottom`).

| Live State | Real-Time Expression |
| :--- | :--- |
| **Idle** | Gentle breathing hover, natural blinking, autonomous gaze drift & optional pointer tracking |
| **Listening** | Curious head tilt + compact Dynamic-Island micro-pill (`~73×22px`) that springs open as live speech streams |
| **Thinking** | Glowing 4-point star eyes (`✦ ✦`) + 3D depth-occluded orbiting aurora ring |
| **Acting** | Electric-cyan scanner visor + outer precision progress dial |
| **Approval** | Warm amber rim glow + alert gaze synchronized with an unforgeable confirmation card |
| **Privacy Sleep** | Dimmed matte silhouette + peaceful closed eyes (`︶ ︶`) with perception paused |

- **36 Built-In Forms across 8 Aesthetic Categories**: *Spirits (8)* · *Classic (4)* · *Sci-Fi (7)* · *Light FX (3)* · *Eastern (6)* · *Western (3)* · *Middle East (2)* · *Character (3)* — from **Mist Wisp** *(default)* and **Minimal Halo** *(discreet office mode)* to **Ink Koi**, **Arc Reactor**, **Quantum Tesseract**, and **Taiji Bagua**.
- **Layered Right-Click Menu**: Instant toggles for Auto Voice Listen, Mute / Speak, **Vision Shield** (one-click pause of all screen capture), and Privacy Lock — plus a **Quick Model Switcher submenu** for saved profiles, Command Bar, History & Memory, Settings, Emergency Stop, and Quit.

![HeyMoss — 36-Form Companion Gallery](./assets/heymoss-themes-gallery.png)

---

### 2. Real-Time Voice Pipeline & Acoustic Interference Guard

Built on native Rust audio (`cpal`: macOS CoreAudio / Windows WASAPI) with zero Python runtime dependencies:

- **Zero-Token Idle Listening & 500ms Pre-Roll**: Audio circulates in a local 500ms ring buffer until local energy VAD + an acoustic speech discriminator (filtering keyboard taps, 50/60Hz hum, and hiss) detects genuine speech — consuming **0 cloud STT/LLM tokens while idle** and never clipping the first syllable.
- **Hardware Echo Cancellation & Media-Playback Guard**: Uses native macOS `VoiceProcessingIO` (AEC) and OS audio playback detection to avoid false wake-ups from music, videos, or calls playing through your speakers.
- **4-Layer Multilingual Fuzzy Wake Engine**: Ships in quiet **`Standby`** by default; switch to **`Auto Listen`** with built-in **`Hey, moss`** gating that tolerates accent drift (`Hey boss` / `Hey moth` / `Hey mars`), cross-language phonetic transcriptions (Chinese, Japanese, Korean, Russian), and custom wake phrases — opening a 30-second follow-up window after waking.
- **Dynamic-Island Micro-Pill**: Shows a subtle companion-width aurora wave (`~73×22px`) while awaiting speech, expanding smoothly into a `28px` live transcript strip (`Auto` / `Top` / `Bottom` placement).
- **Default-Quiet Playback, Barge-In & Mid-Flight Steering**:
  - Starts in **`Silent HUD`** mode by default — never speaks unexpectedly in meetings or open offices.
  - Use natural voice commands (*"read that aloud"*, *"reply with voice"*, *"be quiet"*) or click the speaker icon on any card for streaming sentence-level TTS (`SentenceChunker` strips Markdown, code blocks, and URLs).
  - Speaking during TTS halts playback in `< 20ms` (barge-in); speaking during a multi-step task lets you **steer** (*"search on GitHub instead"*) or **abort** (*"stop"*) mid-flight.

---

### 3. Backdrop-Adaptive Spatial Canvas & Pure Pill Command Bar

- **Ambient Spatial Canvas**: Replies stream at 50fps directly onto the desktop in adaptive formats (compact pill, frameless large typography, or scrollable translucent reading sheet). Lightweight ROI luminance sampling automatically adapts text contrast and soft edge feathering across light, dark, and split wallpapers with **zero LLM cost**.
- **3 Reply Verbosity Modes**: **`Concise`** *(default)* for tight direct answers, **`Action Silent`** for popup-free completion of pure desktop actions, and **`Detailed`** for structured step-by-step analysis.
- **Pure Single-Pill Command Bar (`Cmd/Ctrl + Shift + Space`)**: Frameless translucent pill with screenshot paste/drop support, IME-safe `Enter` handling for CJK composition candidates, and per-turn routing overrides (`/auto`, `/host`, `/virtual`).

---

### 4. Hybrid Autonomous Computer Control & On-Demand Vision

Switch freely between execution modes via `ExecutionRouter`:

| Mode | Behavior |
| :--- | :--- |
| **`Auto`** *(Default)* | Routes web research to the isolated virtual browser and local app / OS tasks to native desktop drivers |
| **`Host Native`** | Operates native macOS & Windows apps via Accessibility / UI Automation, smooth Bézier cursor glide & drag, eased wheel scrolling, window snapping & cross-display layout, clipboard, media control, OS-native OCR, and local MCP tools |
| **`Virtual Stage (Browser PiP)`** | Runs an isolated Picture-in-Picture browser over your system Chrome/Edge without stealing your mouse cursor, supporting one-click **Take Over** for logins/CAPTCHAs and **0-Token Skill Caching** for recurring flows |

- **On-Demand Hybrid Vision (Zero Idle Vision Tax)**:
  - Text chats, shell queries, and non-visual commands strictly attach **0 images**.
  - Voice turns pre-capture a lightweight `960px` frame in parallel with STT and reuse it only if the utterance requires visual grounding.
  - Visual tasks support **Set-of-Marks (SoM)** interactive bounding-box overlays, zoomed regional screenshots (`desktop_screenshot` region), and post-action local RGB pixel-diff verification (macOS native ScreenCaptureKit & Windows pure-Rust Win32 GDI32 + persistent UIA/OCR worker).
- **Minimalist Action Overlay**: Pure geometric click ripples, drag trails, and scroll chevrons provide calm visual feedback during native control without noisy text banners.
- **5 Built-In Zero-Python MCP Presets**: One-click installation and live health probing (latency & tool count) for `filesystem`, `memory`, `sequential-thinking`, `playwright`, and `github` via `npx`, plus custom `stdio` MCP servers.

---

### 5. Multi-Model Profiles, Local Token Analytics & Cost Engineering

![HeyMoss — Obsidian Settings Center, Token Usage Analytics & Saved Model Profiles](./assets/heymoss-settings-models.png)

- **Saved Model Profiles Warehouse**: Create, name, duplicate, test, discover `/models`, configure thinking depth (`off` / `low` / `medium` / `high`), and hot-switch unlimited model configurations — each with its own isolated encrypted key slot and instant access from the companion right-click menu.

| Category | Built-In Providers & Protocols |
| :--- | :--- |
| **Global** | OpenAI, Anthropic Claude, Google Gemini, OpenRouter |
| **China Direct** | DeepSeek, Qwen (DashScope), Zhipu GLM, Moonshot Kimi, SiliconFlow |
| **Local (Keyless)** | Ollama (`http://127.0.0.1:11434/v1`) |
| **Custom Endpoint** | 5 selectable protocols (`OpenAI Chat Completions` / `OpenAI Responses` / `Anthropic Messages` / `Google Interactions` / `Gemini`), custom `Base URL`, optional key |

- **Zero-Database Local Token Usage Analytics**:
  - Atomically persisted to `token_usage.json` in local calendar day buckets (400-day rolling retention, zero SQLite overhead).
  - Real-time **Today / This Week / This Month / All-Time** totals, **Input / Output** splits, normalized **Prompt Cache hit rate** across OpenAI/DeepSeek/Anthropic/Gemini conventions, **0-Token shortcut savings**, a **7-day trend chart**, **per-model share bars**, and per-turn token badges inside conversation history.
- **3-Layer Cost Protection**:
  - **Tier-0 Local Rules**: Deterministic local commands execute in `< 20ms` with `0` tokens.
  - **Pruned Context**: DOM/AX trees capped at `≤ 255` interactive nodes with single-step visual history compaction (`ContextCompactor`).
  - **Cache-Aware Budget Guard**: Discounts cached input tokens at `20%` effective weight under `Eco (40k)` / `Balanced (120k)` / `Performance (250k)` task caps + stagnation loop detection.

---

### 6. Memory, History & 11 Live-Synced Languages

- **Dedicated History & Memory Tab**:
  - **Persistent Conversation History**: Searchable cross-restart timeline with per-turn token badges (`1.5K tok` / `0 tok ⚡`), copy/delete actions, and automatic secret-token redaction before disk writes.
  - **Long-Term User Memory (`memory.json`)**: Categorized preferences, profile facts, workflows, and environment notes editable by you or autonomously updated by the agent — with built-in guards rejecting plaintext API keys or private keys.
- **6-Tab Obsidian Control Center**: *Models* · *Appearance* · *Voice & Input* · *Control & Tools* · *History & Memory* · *Security & Privacy* — lazy-loaded per window via `React.lazy`, with built-in **GitHub Release update checks**.
- **11 Live-Synced Languages** *(English default + `Follow System`)*: Instantly updates all windows, right-click menus, voice status prompts, system tray items, and native window titles:

> **English** · **简体中文** · **繁體中文** · **日本語** · **한국어** · **Español** · **Français** · **Deutsch** · **Português (BR)** · **Русский** · **العربية** *(full native RTL layout)*

---

## Security & Privacy by Design

| Defense Layer | Implementation |
| :--- | :--- |
| **Encrypted Secret Vault** | API keys are never stored in plaintext configs or logs. Protected at rest inside `credentials.vault` via Windows native DPAPI (`CryptProtectData`) or macOS `0600` device-bound AES-256-GCM, with optional OS Keychain mode. |
| **256-bit Local IPC Auth** | Agent Core sidecar binds exclusively to `127.0.0.1` and requires a one-time 256-bit session token injected via `stdin`. |
| **OS-Level Shell Sandbox** | `shell.exec` strips sensitive environment variables (`*_API_KEY`, `*_TOKEN`, `SSH_AUTH_SOCK`, etc.) and wraps commands with macOS Seatbelt (`sandbox-exec`) to block access to `~/.ssh`, `~/.aws`, Keychains, browser Cookie/Login DBs, and HeyMoss local vault/history/memory/usage files. |
| **Prompt Injection Isolation** | All external web pages, OCR/screen captures, files, and third-party MCP tool outputs are wrapped inside escaped `<untrusted_data>` boundaries. |
| **Unforgeable Hard Approvals** | Mutating actions render exact raw mechanical parameters (real paths, full commands, target domains). Irreversible external actions (sending messages/emails, deleting files) always require explicit confirmation even when `Auto Allow` is enabled. |
| **AV-Friendly Kill Switch** | Zero idle global keyboard hooks (`WH_KEYBOARD_LL` is never resident). Hardware double-`ESC` lock arms exclusively during active automation windows. |
| **Privacy & Vision Shield** | Automatic privacy lock when focusing blacklisted password managers (`1Password`, `Bitwarden`, `Keychain Access`, `KeePassXC`), plus one-click **Vision Shield** and live OS permission diagnostics in Settings. |

---

## Architecture

```mermaid
flowchart TB
  subgraph Shell["Desktop Native Shell (Tauri v2 + Rust + React 19)"]
    direction LR
    UI["6 Lazy-Loaded Windows<br/>3D Companion · Spatial Canvas · Command Bar<br/>Browser PiP · Action Overlay · 6-Tab Settings"]
    Native["Cross-Platform Trait Layer (platform/{macos,windows}/)<br/>ScreenCaptureKit / GDI32 · AX / UIA · Vision / WinRT OCR<br/>cpal + VPIO AEC · DPAPI / AES-GCM Vault · 2×ESC Lock"]
    Stores["Local Atomic Stores (Zero DB)<br/>config.json · credentials.vault · token_usage.json<br/>history.json · memory.json"]
  end

  subgraph Core["Agent Core Sidecar (Node.js Single-File esbuild Bundle)"]
    direction LR
    LLM["Unified Multi-Protocol LLM Client<br/>OpenAI · Responses · Anthropic · Gemini · Interactions"]
    Loop["AutonomousAgentLoop<br/>ContextCompactor · SkillCacheEngine · SteeringQueue"]
    Guard["Security & Budget Guard<br/>3-Tier Policy · Hard Confirm · &lt;untrusted_data&gt; · Cache-Aware Caps"]
    Router["ExecutionRouter<br/>Tier-0 Rules · Host Desktop Bridge · MCP (stdio) · Browser PiP"]
  end

  Shell <-->|"127.0.0.1 HTTP/SSE<br/>256-bit stdin Session Token"| Core
```

### Workspace Layout

```text
heymoss/
├── apps/
│   └── desktop/             # Tauri v2 desktop app (Rust native core + React 19 UI)
├── packages/
│   ├── shared/              # Cross-process Zod schemas, provider presets, usage types, wake engine
│   ├── orb-engine/          # 36-form procedural companion engine & pluggable theme registry
│   ├── agent-core/          # Authenticated sidecar, multi-protocol LLM adapters, autonomous loop
│   ├── drivers/             # ExecutionRouter, Tier-0 engine, OS shell sandbox, MCP client, Browser PiP
│   ├── security-guard/      # Risk guard, <untrusted_data> wrapper, approval gate, budget guard
│   └── extensions-api/      # Neutral extension interfaces for third-party modules
└── assets/                  # App icon, brand marks, and README product showcase media
```

---

## Shortcuts & Quick Controls

| Action | macOS | Windows |
| :--- | :--- | :--- |
| Toggle Pure Pill Command Bar | `Cmd + Shift + Space` | `Ctrl + Shift + Space` |
| Voice Conversation / Push-to-Talk | `Option + Space` | `Alt + Space` |
| Hardware Emergency Stop *(while acting)* | Double-tap `ESC` | Double-tap `ESC` |
| Invoke / Switch Companion Action | Click / Double-click Companion | Click / Double-click Companion |
| Quick Menu (Listen, Mute, Vision Shield, Models, History) | Right-click Companion | Right-click Companion |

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

# 2. Install workspace dependencies
pnpm install

# 3. Launch the desktop app in development mode
#    (bundles agent-core sidecar, starts Vite, and runs Tauri)
pnpm dev:desktop
```

### Build & Full CI Verification

```bash
pnpm -r typecheck
pnpm -r test
pnpm --filter @heymoss/desktop build
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### Releases & Updates
- Pre-built community installers for **macOS (Apple Silicon & Intel)** and **Windows (x64)** are built and published via [GitHub Releases](https://github.com/calmlim/heymoss/releases).
- Check for new releases anytime from **Settings → Check for Updates** (queries GitHub Releases API directly with zero telemetry).

---

## Contributing & Security

- **Contributing**: See [CONTRIBUTING.md](./CONTRIBUTING.md) for engineering standards, PR verification checks, and the Contributor License Agreement (CLA).
- **Security**: Please report vulnerabilities privately via GitHub Security Advisories as outlined in [SECURITY.md](./SECURITY.md).

---

## License & Trademarks

- **Source Code**: Licensed under the **[Apache License 2.0](./LICENSE)** (see [NOTICE](./NOTICE)).
- **Trademarks**: Apache-2.0 applies solely to the source code and does not grant rights to the **HeyMoss** name, logos, or brand assets. See [TRADEMARK.md](./TRADEMARK.md) for details.

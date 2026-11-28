# Multi-Agent Lounge

A lightweight **2D Pixel-Art Multi-Agent Lounge & Live Hive Companion** built with **React 19, Vite, HTML5 Canvas (A\* pathfinding), and Express**.

It combines three workflows in one browser app:
1. **Huddle Mode (Talk & Decide First):** Watch customizable AI personas gather around a cozy 16-bit pixel lounge to brainstorm features, run a **CSP109 / Thesis Defense Mock Panel**, or study together — with **Single (`1 Bot`)**, **All · Relay**, and **All · Parallel (`@all`)** simultaneous speech bubbles powered by your signed-in **Antigravity CLI (`agy`)**, **Gemini API**, **Local Ollama**, or built-in **Zero-Key Demo Mode**.
2. **Coding Team Mode (Built-In Concurrent `agy` Coding Floor):** Point your agents at any local coding repository (`PROJECT_ROOT`), launch all 4 agents **concurrently in parallel** (with persistent per-agent `conversation_id` memory), watch pixel avatars walk to glowing workstations as they edit/review files, inspect **live streaming terminal logs**, manage a Kanban task board, and route file-based **inbox/outbox** messages (`.lounge-hive/`).
3. **External Hive Mode (Watch Standalone Munder Difflin):** Connects read-only + dispatch to an external **Munder Difflin** hive (`fleet.json`, `tasks.json`, `agents/*/inbox`).

---

## Features
- **2D Pixel Lounge Engine:** Custom 16-bit cozy studio/café tilemap, A\* obstacle-avoiding pathfinding, walking & speaking animations, floating pixel speech bubbles, and click-to-edit avatars.
- **Built-In Presets:**
  - *Creative Dev Lounge* (Product Manager, Backend Architect, Frontend/UX, QA Critic)
  - *CSP109 Defense Panel* (Panel Chair, Database/3NF Critic, UI/UX Panelist, Security Panelist)
  - *CS Study Café* (Concept Explainer, Quiz Master, Real-World Example Builder)
- **Pluggable AI Router + Auto-Fallback:** Antigravity CLI (`agy`) → Gemini API → Local Ollama → Zero-Key Demo Mode so quota limits never freeze the room.
- **Obsidian Integration:** One-click **Export to Obsidian** saves a formatted YAML-frontmatter Markdown summary + transcript directly into your vault's `00-Inbox/` (or downloads `.md` if no local vault is configured).
- **Audio Controls:** Toggleable Web Audio retro dialogue SFX and browser Web Speech TTS voices.

---

## Quick Start

```powershell
npm install
copy .env.example .env
npm run dev
```

Open the Vite URL printed in your terminal (default `http://localhost:5175`).

### Environment Variables (`.env`)
`.env` is git-ignored so your keys never reach GitHub.

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | Express API port | `4175` |
| `AGY_BIN` | Optional path to `agy` / `agy.exe` (auto-detected if blank) | *(auto-detect)* |
| `AGY_MODEL` | Default Antigravity CLI model ID | `gemini-3.8-flash-low` |
| `GEMINI_API_KEY` | Optional Gemini API key (leave blank for Antigravity/Demo Mode) | *(empty)* |
| `GEMINI_MODEL` | Gemini model ID | `gemini-2.5-flash` |
| `OLLAMA_URL` | Optional local Ollama endpoint | `http://127.0.0.1:11434` |
| `OLLAMA_MODEL` | Local Ollama model name | `llama3.2` |
| `PROJECT_ROOT` | Default target coding repo for built-in **Coding Team** mode | *(current repo)* |
| `HIVE_ROOT` | Path to local Munder Difflin `hive` folder | *(optional)* |
| `OBSIDIAN_VAULT_PATH` | Path to local Obsidian vault for direct export | *(optional)* |

---

## Scripts
- `npm run dev` — Starts both the Express API (`4175`) and Vite frontend (`5175`)
- `npm run lint` — Runs ESLint across `src/` and `server/`
- `npm run build` — Builds the production frontend into `dist/`
- `npm start` — Serves the built production app + API from Express

## License & Acknowledgements
MIT.

- Hive coordination architecture (`PROTOCOL.md`, `board.md` shared blackboard, per-agent `identity.md` / `memory.md`, FIPA-lite `outbox/` → `inbox/` routing with hop cap, Lead Orchestrator `isGod` delegation, **Ask Me** HITL queue, and runaway circuit breaker) adapted from [**Munder Difflin**](https://github.com/HarnessMD/munder-difflin) (MIT License) while preserving Multi-Agent Lounge's original 2D pixel lounge design and lightweight browser stack.

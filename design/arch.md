# Architectural Specification: ZenMux Chat Distributed Workstation

This document serves as the canonical technical architectural specification for ZenMux Chat. It details the distributed topology, compute planes, multimodal model orchestration pipelines, universal client convergence runtime, and automated GitOps release lifecycle.

---

## 1. System Mission & Core Architectural Principles

ZenMux Chat is architected as an edge-native, zero-infrastructure AI computing workstation. It diverges deliberately from conventional heavy full-stack frameworks, adopting a minimalist, high-velocity paradigm governed by the following core dogmas:

1. **Occam's Razor in Implementation**: Elimination of superfluous abstractions, frameworks, and build layers. The client runtime is pure Vanilla ECMAScript Modules (ESM) and standard CSS custom properties.
2. **Edge-First Compute Placement**: Shifting API routing, token protection, and streaming data normalization to Tencent Cloud EdgeOne Anycast V8 isolates, achieving sub-10ms global ingress latency.
3. **Unified Multimodal Ingestion Plane**: Centralizing all textual inference, acoustic transcription, neural speech synthesis, and generative vision through the unified ZenMux gateway protocol.
4. **Universal Client Convergence**: Maintaining a single immutable frontend codebase that operates interchangeably as an Anycast web application, a Progressive Web App (PWA), and a native Android application via Capacitor.
5. **Deterministic Environmental Parity**: Automating multi-branch deployments on EdgeOne Pages with `main` serving global production and non-main branches acting as isolated preview sandboxes.

---

## 2. End-to-End System Topology

```mermaid
graph TB
    subgraph ClientStratum ["Universal Client Stratum (Cross-Platform)"]
        Browser["Desktop / Mobile Browser"]
        PWA["PWA Instance (Service Worker: sw.js)"]
        CapAndroid["Capacitor Native Android Container"]
        ClientCore["Vanilla ESM Core (app.js, state.js, chat.js, tts.js)"]
        
        Browser --> ClientCore
        PWA --> ClientCore
        CapAndroid --> ClientCore
    end

    subgraph EdgeOneStratum ["Tencent Cloud EdgeOne Edge Computing Stratum"]
        EdgeCDN["Anycast Global CDN PoPs (Static Assets /dist)"]
        
        subgraph V8EdgeWorkers ["V8 Edge Functions (/api/...)"]
            AuthGate["Gate Verifier & Secret Guard"]
            InternalKeyAuth["Internal API Key KV Verifier (/api/internal/verify-apikey)"]
            ChatProxy["Chat Completion & CoT Proxy"]
            TTSProxy["TTS Stream Normalizer & Aggregator"]
            ASRProxy["ASR Whisper Multipart Relay"]
            PluginGate["External Tool Call Relay (/api/plugins/*)"]
            CompactGate["Context Compaction (/api/compact)"]
            TitleGate["Session Title Synthesis (/api/title)"]
            ShareGateway["Share & Snapshot Gateway (/api/share)"]
            ModelsCatalog["OpenAI Model Catalog (/v1/models)"]
        end
        
        subgraph CloudFnStratum ["Node.js Cloud Functions"]
            HeavyWorkers["Image Diffusion Worker (/api/images-worker)"]
        end

        subgraph AgentsStratum ["EdgeOne Makers Agents Runtime (1800s Timeout)"]
            EdgeMiddleware["Edge Middleware (middleware.js): Early Auth & Sticky Conv ID"]
            OpenAIGateway["OpenAI Chat Completions Gateway (/v1/chat/completions)"]
        end
        
        EdgeCDN -.-> V8EdgeWorkers
        V8EdgeWorkers -.-> HeavyWorkers
        EdgeMiddleware -->|Inject Makers-Conversation-Id| OpenAIGateway
        OpenAIGateway -->|Out-of-Band Auth RPC (X-Internal-Secret)| InternalKeyAuth
    end

    subgraph HereNowStratum ["here.now Managed Hosting Plane"]
        HereNowAPI["here.now REST API (api.here.now)"]
        R2Storage["Cloudflare R2 Binary Storage"]
        HereNowAPI -.-> R2Storage
    end

    subgraph ZenMuxGatewayStratum ["ZenMux Unified Intelligence Plane"]
        ZenMuxAPI["ZenMux Anycast API Gateway (api.zenmux.ai)"]
        
        subgraph ModelFoundry ["Upstream Foundation Model Providers"]
            LLMs["LLMs & Reasoning: Google Gemini, Anthropic Claude, xAI Grok, DeepSeek"]
            Vision["Generative Vision: Recraft V3, Flux Pro / Schnell"]
            ASRModels["Acoustic Transcription: Qwen-Audio-3.1-ASR-Flash, Doubao, MiMo, Grok, GPT Transcribe, Muse"]
            TTSModels["Speech Synthesis: Gemini 3.1 TTS, Grok Voice, Qwen Audio"]
        end
        
        ZenMuxAPI --> LLMs
        ZenMuxAPI --> Vision
        ZenMuxAPI --> ASRModels
        ZenMuxAPI --> TTSModels
    end

    ClientCore -->|Static Pre-Cached Assets| EdgeCDN
    ClientCore -->|Encrypted API Ingestion| V8EdgeWorkers
    ExternalClients["BYOK OpenAI Clients (CLI / SDKs)"] -->|POST /v1/chat/completions (Bearer zm_sk_*)| EdgeMiddleware
    ExternalClients -->|GET /v1/models (Bearer zm_sk_*)| ModelsCatalog
    V8EdgeWorkers -->|HTTPS Proxy & Bearer Auth| ZenMuxAPI
    OpenAIGateway -->|Transparent Streaming Proxy| ZenMuxAPI
    ClientCore -->|Phase 1 (Prepare) & Phase 3 (Finalize)| ShareGateway
    ShareGateway -->|Publish Manifest & Finalize| HereNowAPI
    ClientCore -->|Phase 2: Direct Presigned Binary Stream PUT| R2Storage
```

---

## 3. Compute & Hosting Stratum (Tencent Cloud EdgeOne)

The deployment and compute topology is partitioned into two complementary serverless tiers:

### 3.1 Edge Functions (`edge-functions/api/`)
- **Runtime Environment**: High-performance V8 edge workers operating on Tencent Cloud Anycast edge nodes worldwide.
- **Latency Profile**: Zero cold starts, execution initiates in sub-millisecond timeframes directly at the nearest point of presence (PoP).
- **Core Responsibilities**:
  - Verification of access passphrases (`/api/verify-gate`).
  - Secure credential injection: Environment secrets (`ZENMUX_API_KEY`, plugin keys) are injected into outgoing upstream headers, never leaking to the client.
  - Streaming Server-Sent Events (SSE) pipe forwarding with header sanitization (`.trim()`).
  - Dynamic Session Title Synthesis (`/api/title`): Asynchronous session summarization leveraging free-tier model routing to produce intelligent conversation titles without consuming user quota.
  - Master Exception Boundary: Every handler encapsulates logic within `try / catch (fatalErr)` blocks returning structured `{ error, detail }` JSON, completely insulating workers from runtime crashes (`HTTP 545`).
  - Tiered Upstream Fetch Timeouts: `EDGE_TIMEOUTS.long` (`300s` read/write, `30s` connect) and `EDGE_TIMEOUTS.short` (`30s` read/write, `15s` connect) are enforced uniformly via `upstreamFetch()` in `edge-functions/api/_auth.js` across all 25 edge-function files with zero bare `fetch()` calls.

### 3.2 Cloud Functions (`cloud-functions/`) & Agents Runtime (`agents/`)
- **Cloud Functions (`cloud-functions/`)**: Node.js 22 serverless container runtime (`6 MB` request/response body ceiling, up to `120s` duration in [`edgeone.json`](../edgeone.json)), dedicated to long-running diffusion image synthesis (`/api/images-worker`) shielded behind the `/api/images` Edge Gatekeeper.
- **Agents Runtime (`agents/` + `middleware.js`)**:
  - **OpenAI-Compatible BYOK API Gateway (`agents/v1/chat/completions.js`)**: Runs in EdgeOne Makers' session-sticky Agents Runtime (`timeout: 1800`s / 30 min Free max per turn; `idleTimeout: 300`s in [`edgeone.json`](../edgeone.json), platform-fixed at `300s` on EdgeOne Makers Free edition and configurable up to `1800s` on Pro/Business), exposing `POST /v1/chat/completions` verbatim (streaming SSE or JSON).
  - **Edge Middleware (`middleware.js`)**: Intercepts `/v1/chat/completions` at the edge for fast `401` format rejection before container spin-up, and deterministically injects `Makers-Conversation-Id` (`api_<sha256(key).slice(0, 16)>`) so stateless OpenAI SDK/CLI clients reuse one warm container per API key.
  - **Out-of-Band Edge KV Auth**: Agents Runtime validates API keys via `POST /api/internal/verify-apikey` (`X-Internal-Secret`) with a 30s local cache against the isolated `apikey:<key>` / `apikeys:index` namespace in `ZENMUX_CHAT` KV, managed via `/api/admin/apikeys` in `admin.html`.
  - **OpenAI Model Catalog (`edge-functions/v1/models.js`)**: Serves `GET /v1/models` directly at the edge (`EDGE_TIMEOUTS.short`, in-process KV `verifyApiKeyValue`, zero Agents Runtime `GB-s` cost) so external BYOK clients auto-discover available chat models.
- **Client-Side Multi-Thread Streaming Orchestration (`src/js/state.js`, `src/js/chat.js`, `src/js/app.js`)**:
  - Replaces global `state.busy`/`state.controller` locks with a per-conversation `state.activeSessions` registry (`Map<convId, StreamSession>`), frozen per-turn config snapshots, decoupled DOM mount/re-hydration (`detachSessionDom` / `mountActiveSession`), rAF-coalesced rendering, and per-thread unsent input drafts (`state.drafts`).
  - Zero-churn crash resilience: persists non-mutating `partial: true` snapshots to IndexedDB only on `visibilitychange` (`hidden`) and `pagehide` events; normal completion cleanly overwrites the record without duplicates, while recovered partial messages display a subtle interruption banner and participate in subsequent turn context.
- **Isolated TTL Tool Result Cache (`src/js/db.js`, `src/js/plugins.js`, `src/js/chat.js`)**:
  - Dedicated IndexedDB `tool_cache` object store (`ZenMuxChatDB` v3, bounded to `200` entries with expired-first and oldest-first eviction), strictly isolated from `conversations` and `images`.
  - Per-plugin `cachePolicy` declares TTL and cacheability predicates (volatile live feeds `2m–10m`, web search `20m` keyed with `searchDepth`, GitHub `1h`, Wikipedia `12h`, Firecrawl/academic `24h`; `code_eval` and `manage_memory` excluded). Canonical URL/argument keys prevent redundant upstream calls while keeping `conversations` free of raw `role: "tool"` payloads.
- **Client-Side Multimodal Document Extraction (`src/js/attachments.js`)**:
  - Zero-dependency ZIP Central Directory + `DecompressionStream('deflate-raw')` OOXML parser extracts structured text and embedded media (`word/media/*`, `ppt/media/*`, `xl/media/*`) from `.docx`, `.pptx` (numerically ordered slides + speaker notes), and `.xlsx` (workbook sheet names + shared strings).
  - Upgraded `pdf.js` extractor retrieves text layers (up to 60 pages) and renders visual/scanned pages (`paintImageXObject` or `< 80` text chars) to downscaled JPEG payloads (`≤1024px`, quality `0.74`, max `12` images/document, `16` images & `6 MB` base64 budget/turn), filtering tiny/decorative OOXML assets (`< 4 KB`, `< 96×96` px, or extreme divider bars) while rejecting legacy binary Office formats and unknown binary blobs.
  - Streaming JSON body parsing (`readJsonBodyStream` in `edge-functions/api/_auth.js`) reads `request.body` via `ReadableStream` in `/api/chat`, `/api/compact`, and `/api/audio` to bypass EdgeOne Edge Functions' `1 MB` `request.json()` cap cleanly (with a `12 MB` `413` safety ceiling).
- **Automatic 80% Non-Destructive Context Compaction (`src/js/compaction.js`, `edge-functions/api/compact.js`)**:
  - `conversation.messages` in IndexedDB remains strictly append-only; rolling compaction state lives on `conversation.compaction` (`summarizedUpToId`, `summarizedCount`, `summaryText`, `promptTokensBefore`, `contextLength`, `compactionCount`, `model`, `updatedAt`).
  - Pre-flight evaluation tracks exact iteration-0 `usage.base_prompt_tokens` (avoiding ephemeral tool-result inflation) with heuristic fallback; reaching `>= 80%` of the active model's `context_length` triggers `POST /api/compact` (`EDGE_TIMEOUTS.long`, self-healing `400`/`422` parameter retry, `<think>` stripping) while keeping up to `8` recent messages verbatim (bounded by `25%` of `context_length`, aligned to start on a `user` turn).
  - Injects `<conversation_compaction_summary>` inside the system prompt for cross-provider compatibility and stable prefix KV caching, fails open on compaction errors, reconciles watermarks on message truncation/regeneration, and renders a collapsible `.compaction-divider` banner in `#thread` with `.is-compacted` dimming on messages above the watermark.
- **Modern Editorial Turn Layout & Activity Timeline (`src/js/chat.js`, `src/js/ui.js`, `src/js/plugins.js`, `src/styles.css`)**:
  - Drops square user/AI avatars in favor of right-aligned rounded user pill bubbles and full-width editorial assistant prose (`+40px` reclaimed width on mobile).
  - Persists structured `msg.trace` steps and `msg.thinkingMs` alongside legacy `msg.reasoning` (100% backward-compatible). The outer collapsed-by-default header renders `Worked for Xs` (`已处理 X 秒`, freezing elapsed duration at `session.firstContentAt`, with legacy no-duration fallback `Worked` / `已处理`).
  - Expanding reveals a borderless vertical hairline timeline rail (`22px × 22px` centered gutters, `10.5px` connector axis) featuring distinct monochrome per-tool icons, inline argument chips, cached/result badges, and collapsible nested `<details class="trace-thought-details">` `Thought` (`思考`) steps (collapsed by default, tracked in `session.expandedThoughts`).
  - Streaming updates apply persistent in-place DOM patching (`updateActivityTraceElement` + `session.mountedTraceEl` / `session.mountedTextEl`) to eliminate rAF flicker and dropped clicks.
  - Moves `Sources` out from above the answer into a compact bottom-right `.msg-sources-pill` cluster (overlapping deterministic domain monograms) beside the action toolbar, toggling `.msg-sources-drawer` on demand.
- **Sidebar Navigation, Dedicated Plugins Page & Lean Pill Composer (`src/index.html`, `src/styles.css`, `src/js/ui.js`, `src/js/app.js`)**:
  - Replaces the boxed `+ New Chat` sidebar header and composer `#plugins-btn` pill with a borderless `<nav id="sidebar-nav">` housing icon-prefixed `New chat` and `Plugins` (with right-aligned active count badge; auto-closes mobile drawer and routes to the dedicated in-app `#plugins-view` 2-column workspace page with quick filter and image-mode notice, preserving background streaming sessions; dims subtly via `.is-muted` rather than vanishing in image-gen mode).
  - Groups sidebar conversations into collapsible `Pinned` and `Recents` sections persisted via `localStorage`, with per-conversation pin/unpin controls synced to IndexedDB.
  - Locks `#burger`, `.model-picker-btn`, `#plugins-back-btn`, and `#settings-btn` to a uniform `34px` height as borderless ghost pills floating inside `#topbar` (`position: absolute; border-bottom: none; pointer-events: none;`) over a theme-aware vertical gradient dissolve veil (`--bg-rgb` fading smoothly to transparent via `#topbar::before`), with `#thread` reserving `72px` top clearance (`66px` mobile) and dedicated `.plugins-view` and `.settings-view` workspace pages reserving `84px` (`76px` mobile) to sit cleanly below `#topbar::before`.
  - Desktop composer adopts a single-row rounded pill (`border-radius: 26px`: `Attach` · `Input` · chevron-free `Think` pill · `Voice` · circular `↑` `Send`/`Stop`), while mobile uses a borderless 2-row card (`Input` on top; `Attach` left, `Think` / `Voice` / circular `Send`/`Stop` right, with right-anchored slider popover).
- **Bilingual Hybrid Inverted-Index Conversation Search (`src/js/search.js`, `src/js/app.js`, `src/index.html`)**:
  - Triggered exclusively from `#sidebar-search-btn` in `#sidebar-topbar` (left of `#sidebar-toggle`, preserving the shortcut-free UI convention), opening a centered command-palette modal (top-aligned sheet on mobile) with empty-query recents grouped into `Today`, `Yesterday`, `Previous 7 Days`, and `Earlier`. See Section 5.6 for the full indexing, ranking, memory, and performance specification.

### 3.3 Static Edge Distribution (`/dist`)
- Production artifacts generated by `scripts/build.js` are deployed to Anycast edge storage.
- `stampHtmlAssets()` in `scripts/build.js` appends `?v=<version>` query stamps onto `styles.css`, `js/app.js`, `admin.css`, and `js/admin.js` inside `dist/index.html` and `dist/admin.html` so reloads never pair mismatched CSS/JS bundles across CDN cache boundaries.
- Global cache headers guarantee immutable asset caching for versioned files and Network-First / no-cache delivery for core HTML entry documents (`index.html`, `admin.html`) and `version.json`.

### 3.4 Session Save & Share Gateway (`/api/share`) & Static Hosting Plane
- **Managed Credential Isolation**: Edge functions encapsulate static hosting credentials, preventing client-side API key exposure while orchestrating direct-to-storage snapshot distribution.
- **Entity-Anchored Permalinking Model**:
  - Shared snapshots are anchored to the generating assistant message's immutable creation timestamp and message UUID.
  - Snapshot metadata (`slug`, `siteUrl`, `expiresAt`, `sharedAt`, `ttlDays`) is persisted in-situ on `asstMsg.share` inside `ZenMuxDB`.
  - Subsequent share invocations on the same turn execute a 0ms fast path by retrieving the cached record from local storage without duplicate uploads.
- **In-Place Version Mutation (`PUT /publish/{slug}`)**:
  - Modifying dyads or toggles on an active turn updates the existing snapshot under the identical URL.
  - In-place version updates bypass quota eviction routines and preserve persistent site identifiers.
- **Three-Phase Presigned Storage Upload Protocol**:
  1. **Phase 1 (Prepare / Stage)**: Client submits session metadata to `/api/share`. The edge gateway coordinates with the hosting control plane and returns presigned storage upload URLs and headers.
  2. **Phase 2 (Direct Binary Ingestion)**: Client streams the compiled HTML byte buffer directly from the browser to cloud object storage, bypassing edge server body size limits.
  3. **Phase 3 (Atomic Finalization)**: Client posts confirmation to `/api/share` to activate the uploaded version and obtain the canonical live URL.
- **High-Assurance Delivery Contract**:
  - **Autonomous Clipboard Ingestion**: Writes `siteUrl` directly to the OS clipboard upon snapshot finalization.
  - **Active Hyperlink Component**: Exposes an interactive anchor element with inline link preview, status animations, and external navigation.
- **Dual-Engine Link Rotation & Quota Preservation**:
  - *Engine I (Native TTL)*: Built-in expiry automatically decaying snapshots after configured durations (7 days default, 14 days, 30 days, or indefinite).
  - *Engine II (Proactive Capacity Surveillance)*: Automated surveillance checks active sites against account quota ceilings, pruning oldest sites prior to staging new deployments.
- **Hermetic Media Inlining**:
  - Document synthesizer transcodes local blob references and remote image URLs into Base64 Data URIs, guaranteeing immutable document fidelity in perpetuity.
- **JSON Data Island & Peer-to-Peer "Fork in ZenChat" Handshake**:
  - **Embedded Data Island**: The compiled snapshot encapsulates the raw conversation model, prompt-response history, and token usage into a hermetic `<script type="application/json" id="zenchat-snapshot-data">` block with script breakout protection.
  - **Dynamic Origin Resolution (`resolveAppOrigin()`)**: Evaluates host origin at snapshot compile time, embedding `<meta name="zenchat:app-origin" content="...">` for seamless cross-domain navigation.
  - **Peer-to-Peer Cross-Window Handshake**:
    - Importing shared conversations is strictly constrained to direct user interaction on the published snapshot document via the "Fork in ZenChat" control.
    - Operates entirely in-memory via W3C `window.postMessage`, completely eliminating cross-origin fetch restrictions and external proxy dependencies.
    - Employs a bidirectional handshake (`ZENCHAT_RECEIVER_READY`, `ZENCHAT_SNAPSHOT_IMPORT`, `ZENCHAT_IMPORT_ACK`) with heartbeat retry pulsing and fingerprint deduplication.
    - Queues payloads automatically if the receiving window is locked behind access gates, hydrating immediately upon unlock.

```mermaid
sequenceDiagram
    autonumber
    participant Opener as Snapshot Document (*.here.now)
    participant Receiver as ZenChat Workspace (zenchat.example.com)

    Opener->>Receiver: window.open(targetOrigin, '_blank')
    Note over Opener: Initiates 300ms Heartbeat Pulse
    
    par Asynchronous Boot & Pulse
        loop Every 300ms (Max 30 Pulses)
            Opener--)Receiver: postMessage(ZENCHAT_SNAPSHOT_IMPORT)
        end
    and Client Hydration
        Note over Receiver: Evaluates Auth, loads ZenMuxDB
        Receiver->>Opener: postMessage(ZENCHAT_RECEIVER_READY)
    end

    Note over Receiver: Validates payload & dedupes fingerprint
    Receiver->>Opener: postMessage(ZENCHAT_IMPORT_ACK)
    Note over Opener: Terminates heartbeat timer & listener
```

- **SVG Symbol Sprite Deflation**:
  - Reusable iconography is consolidated into a hidden SVG sprite (`<symbol id="...">`), allowing interaction buttons to reference symbols via `<use href="#id">` and significantly compressing the compiled HTML payload.

---

## 4. Multimodal Model Orchestration Plane (ZenMux)

ZenMux acts as the universal intelligence plane, normalizing diverse upstream APIs into OpenAI-compatible paradigms.

### 4.1 Reasoning, Chain-of-Thought (CoT) & Session Synthesis
- **Protocol**: OpenAI-compatible chat completion stream (`/v1/chat/completions`, `stream: true`).
- **Reasoning Dispatch Specification**:
  - Composer-hosted 6-step `Think` (`思考`) slider popover: `off` → `minimal` → `low` → `""` (`Medium · Default`; legacy `'medium'` normalized to `""`) → `high` → `xhigh` (`Extra High`).
  - `Medium · Default` (`""`): Parameter omitted; ZenMux applies model default intensity.
  - `Reasoning Effort Levels` (`minimal`, `low`, `high`, `xhigh`): Dispatched via `reasoning_effort: "<level>"`.
  - `Reasoning Off` (`off`): Dispatched via ZenMux canonical control schema `reasoning: { enabled: false }` (decoupling from non-standard effort enums).
  - `Edge Self-Healing Resiliency`: `edge-functions/api/chat.js` intercepts upstream HTTP 400/422 rejections, gracefully downgrading `xhigh` → `high` before pruning conflicting reasoning fields and retrying in-flight.
- **Dynamic Session Title Synthesis (Three-Stage, Turn-1 Locked Pipeline)**:
  - **Stage 1 — Synchronous Provisional Title (`TitleExtractor.cleanUserPrompt` in `src/js/ui.js`)**: Triggered in `src/js/app.js` strictly when `first && !c.customTitle` (`c.messages.length === 0`). Strips conversational filler prefixes (e.g. `please help me`, `请问`) or summarizes attached filenames, clamping the placeholder to `24` characters.
  - **Stage 2 — Asynchronous Free-Tier LLM Synthesis (`TitleExtractor.generateDynamicTitle` → `POST /api/title`)**: Triggered in `src/js/chat.js` only when `!c.customTitle && !c.titleGenerated`. Deduplicated in-flight per conversation via `activeTitleRequests`, transmits up to `600` characters each from the initial user prompt and assistant response, and re-checks `conversation.customTitle` before saving to prevent overwriting concurrent manual renames.
  - **Stage 3 — Heuristic Fallback (`TitleExtractor.sniffAssistantTitle`)**: If all remote candidates fail or yield empty content, extracts a clean non-generic Markdown heading (`#`–`###`, `2–26` chars) or bold lead phrase (`**...**`, `2–24` chars).
  - **Locking & Narrow Retry Invariant**: Persisting a title from Stage 2 or Stage 3 sets `c.titleGenerated = true` in IndexedDB so Turn 2+ skips synthesis completely. Manual user renames set `c.customTitle = true`, permanently locking the title. Only if Turn 1 fails every remote candidate *and* yields no heuristic match does `c.titleGenerated` remain `false`, permitting a retry on the subsequent turn using the original Turn 1 user prompt and latest assistant reply.
  - **Ranked Candidate Queue (`findFreeTextModels`)**: Filters `state.rawModelList` for `!hasImageGen(m) && isFree(m)` and scores candidates (`+100` non-reasoning, `+20` lightweight families `air|lite|flash|mini|tiny|chat|glm`, `-30` preview/note builds `-prev|preview|note`), sending the top `6` IDs in `models: [...]`.
  - **Edge Failover, Cooldown & Zero-CoT-Leakage (`edge-functions/api/title.js`)**:
    - Enforces `MAX_CANDIDATES = 6`, `PER_ATTEMPT_TIMEOUT_MS = 9000`, `TOTAL_BUDGET_MS = 20000`, and an in-memory per-isolate `failedModelCooldowns` map (`5m` TTL, capped at `100` entries) that demotes failing or rate-limited models behind healthy candidates.
    - Sends `reasoning: { enabled: false }` and `max_tokens: 256`; on `HTTP 400`/`422`, strips `reasoning` and merges system instructions into the user message for one compatibility retry.
    - Reads strictly `msg.content` only (never falling back to `msg.reasoning_content` or `msg.reasoning`), preventing chain-of-thought leakage into titles; normalizes output via `sanitizeTitle()` (strips `<think>`/`<thought>`, metadata prefixes, quotes, and trailing punctuation) and `clampTitle(64)`.
- **Telemetry Parsing & SSE Keep-Alive Heartbeat (`edge-functions/api/chat.js`, `src/js/chat.js`)**:
  - **Line-Safe Keep-Alive Heartbeat (`createHeartbeatStream`)**: Wraps both normal and `400`/`422`-retry SSE responses in a zero-buffering `ReadableStream` that emits W3C SSE comment frames (`: keepalive\n\n`) after `12s` of upstream silence. This prevents EdgeOne front-door proxies and mobile carrier NATs from abruptly resetting idle connections (`Failed to fetch` / `SSL: UNEXPECTED_EOF_WHILE_READING`) while reasoning models think mid-turn.
  - **Newline-Boundary Safety Guard**: Tracks `lastByteWasNewline` (`chunk[len - 1] === 0x0a`) so heartbeats are injected *only* at clean line boundaries and never split an in-flight `data: {...}` JSON frame. Downstream cancellation immediately clears the interval timer and cancels the upstream reader.
  - **Client Filtering & Partial Recovery**: `pump()` skips all non-`data:` lines automatically, leaving content, reasoning, and `tool_calls` untouched. On mid-stream network drops (non-`AbortError`), `executeAssistantStream()` persists partial output/traces to IndexedDB with `partial: true`, attaches the action toolbar (Copy/Regenerate), and maps raw browser errors (`Failed to fetch`, `Load failed`) to localized notices (`errors.streamInterruptedSaved` / `errors.networkInterrupted`).
- **Token Accounting**: Captures prompt, completion, and cumulative session token usage at the conclusion of every stream turn.

### 4.2 Acoustic Speech Transcription & Inline Waveform Dictation (ASR & Silero ONNX VAD)
- **One-Tap Inline Waveform Dictation Bar (`src/js/audio.js`)**:
  - Replaces legacy Push-to-Talk hold overlays and floating HUD capsules with a single-click inline pill bar (`#voice-dictation-bar`) featuring a scrolling right-to-left dot-to-bar `<canvas>` waveform (`~24` samples/sec, DPR-aware, light/dark adaptive, horizontal fade mask), final-10s countdown badge, and three circular controls: `✕` cancel (plus `Escape` key with monotonic `sessionSeq` stale-response invalidation), `■` stop & insert into `#input`, and `↑` transcribe & immediately send.
  - Preserves the underlying `AudioRecorder` DSP/VAD pipeline (Silero VAD v5 ONNX WebAssembly `silero_vad.onnx` 2.2MB with autonomous energy fallback).
- **Upstream Gateway & Model Catalog**: Encodes 16kHz mono WAV audio with 85Hz highpass filtering and DC detrending, forwarding Base64 payloads via `edge-functions/api/audio.js` (`readJsonBodyStream`, `12 MB` ceiling, `10 MB` Base64 audio cap) to ZenMux `/v1/audio/transcriptions`. Supported models: `qwen/qwen-audio-3.1-asr-flash` (`DEFAULT_ASR_MODEL`), `bytedance/doubao-seed-asr-2.0`, `qwen/qwen3-asr-flash`, `xiaomi/mimo-v2.5-asr`, `x-ai/grok-voice-stt-1.0`, `openai/gpt-transcribe`, and `meta/muse-voice-transcribe-1.0`.
- **Silent-Clip Graceful Downgrade**: Intercepts upstream `HTTP 400` (`ASR_RESPONSE_HAVE_NO_WORDS` / no-speech) and `HTTP 500` unexpected-error responses caused by silent or overly short clips, returning `HTTP 200 { text: '', notice }` cleanly to the UI.
- **Bounded Timeout & Single Auto-Retry (`25s` Edge / `28s` Client)**: Because `/api/audio` returns non-streaming JSON (incompatible with SSE comment heartbeats), `edge-functions/api/audio.js` caps upstream calls with `AbortSignal.timeout(25000)` inside `EDGE_TIMEOUTS.short` (`30s` socket ceiling), returning structured `HTTP 504 { code: 'ASR_TIMEOUT' }` instead of hanging until outer proxies reset the socket. Client `transcribeAudio()` enforces a `28s` per-attempt timeout with `1` automatic retry (`350ms` backoff) exclusively on timeout, `5xx`, or transient network drops—never retrying on `4xx` or user cancellation (`AudioRecorder.cancel()` aborts the in-flight `AbortController`).

### 4.3 Neural Speech Synthesis (TTS) Pipeline
- **Streaming Audio Protocol**: Transmits text payloads with `stream: true` to `/v1/audio/speech`, receiving SSE chunks:
  ```http
  data: {"type":"speech.audio.delta","audio":"<base64-encoded-pcm-chunk>","mime_type":"audio/L16;rate=24000"}
  data: {"type":"speech.audio.done","usage":{"input_tokens":5,"output_tokens":109,"total_tokens":114}}
  data: [DONE]
  ```
- **Client Accumulator & Live Duration**: Incoming Base64 PCM fragments are concatenated into an `Int16Array` and packaged into a WAV container. Synthesized audio duration is calculated in real time:
  $$\text{Duration (seconds)} = \frac{\text{Total Audio Bytes}}{\text{Sample Rate} \times 2}$$
- **Model Voice Catalogs & Defensive Normalization**:
  - **Google Gemini 3.1 Flash TTS**: `Kore` (default), `Puck`, `Aoede`, `Fenrir`, `Charon`.
  - **xAI Grok Voice TTS 1.0**: `Ara` (default), `Eve`, `Leo`, `Rex`, `Sal`.
  - **Alibaba Qwen-Audio-3.0-TTS-Plus**: `longanlingxin` (default), `longanlufeng`, `loongalexanderhubase`, `loongivyhubase`.
  - **Defensive Edge Normalizer**: Anycast edge workers validate incoming voice parameters against model-specific registries. Out-of-spec or stale voices are automatically mapped to the target model's recommended default voice, preventing upstream API validation rejections.
- **Session Memory Cache**: Rendered audio is stored in an in-memory `Map` keyed by message ID and voice configuration, eliminating redundant network calls during repeated playback or scrubber scrubbing.

### 4.4 Generative Vision Architecture
- Translates image requests into generative parameters for Recraft V3 and Flux Pro.
- Automatically handles prompt enhancement, resolution selection, inline thumbnail generation, and full-resolution lightbox viewing.

### 4.5 Built-in Tool Calling & Extensible Plugin Matrix
- **Single Source of Truth (`js/plugins.js`)**: Encapsulates all tool calling schemas, system instruction injections, CoT reasoning tags, and UI source card renderers.
- **Generic Execution Pipeline (`js/chat.js`)**: Completely decoupled from specific plugin implementations, delegating schema aggregation and tool response injection to `PluginRegistry`.
- **Declarative Disable Locks & Verbatim Extraction**: `PluginRegistry` honors `disabled: true` (currently applied to `wsa_fetch` pending Tencent Cloud WSA FetchBasic activation) by stripping disabled IDs from `getActiveSet()`, `getActivePlugins()`, `getActiveCount()`, `toggle()`, and `Enable All` while keeping the plugin visible as an inactive card on the Plugins page. Web extractors (`web_extract`, `wsa_fetch`) pass full Markdown content verbatim with no arbitrary character truncation cap.

### 4.6 Serverless Conversation Snapshot & Web Hosting Architecture
- **Distributed 3-Phase Publishing Pipeline**:
  - **Phase 1 (Prepare / `/api/share`)**: V8 edge worker issues authenticated REST requests to `api.here.now`, reserving an isolated subdomain slug (`{slug}.here.now`) and acquiring presigned Cloudflare R2 upload URLs.
  - **Phase 2 (Direct Client Ingestion)**: Client browser streams pre-rendered standalone HTML and metadata JSON directly into presigned R2 storage, bypassing intermediary server bandwidth.
  - **Phase 3 (Finalize / `/api/share`)**: Edge worker issues activation manifest to here.now to publish the deployment with configurable TTL expiration (1, 7, 30, 90 days, or permanent).
- **Social Graph & Dynamic Unfurl Engine**:
  - Standalone snapshot embeds standard OpenGraph (`og:title`, `og:description`, `og:image`) and Twitter Card (`summary_large_image`) meta tags pointing deterministically to `https://here.now/og/{slug}.jpg`.
  - Social platform crawlers (Twitter/X, Telegram, Discord, WeChat) automatically fetch and render rich cards with real-time rendered previews.

---

## 5. Universal Client Runtime

### 5.1 Technology Stack & Source Sequestration (`src/` Architecture)
- **Source Sequestration**: All client-side code (`src/index.html`, `src/styles.css`, `src/js/`, `src/assets/`) is cleanly sequestered under `src/`. The build orchestrator (`scripts/build.js`) compiles and projects this tree into the production distribution directory (`dist/`), which is consumed identically by EdgeOne Pages, Android WebView, and GitHub Pages.
- **Core**: Vanilla HTML5 and ECMAScript Modules (ESM). Zero third-party Virtual-DOM libraries.
- **Styling**: Vanilla CSS utilizing custom properties for light (Claude-inspired warm palette) and dark (charcoal and lilac) themes.
- **Ergonomic Design**:
  - Touch-safe interactions: Dedicated `@media (hover: hover) and (pointer: fine)` rules isolating mouse hover from touchscreen gestures.
  - Optical centering compensation on geometric controls.
  - Responsive two-tier CSS Grid layouts on mobile viewports ($\le 640\text{px}$).

### 5.2 Progressive Web App (PWA) & Service Worker Protocol
- **Lifecycle Invalidation (`sw.js`)**: Controlled by the centralized cache identifier:
  $$\text{CACHE\_NAME} = \text{"zenchat-shell-vX.Y.Z"}$$
- **Cache Strategy**:
  - **Versioned Shell Pre-cache**: Installation fetches `/`, `/index.html`, `/styles.css?v=${APP_VER}`, `/js/app.js?v=${APP_VER}`, icons, and `manifest.webmanifest` with `{ cache: 'reload' }` to prevent CDN/browser cache skew across releases.
  - **API & Telemetry Bypass**: Requests to `/api/`, `/v1/`, and `/version.json` bypass the service worker completely, routing straight to the network.
  - **HTML Navigation (Network-First)**: `/`, `/index.html`, `/admin.html`, and navigate requests fetch with `{ cache: 'no-cache' }` (falling back to cache offline) so reloads always resolve matched `?v=` CSS/JS pairs.
  - **Heavy ONNX/WASM Isolation**: `/assets/onnx/` uses a dedicated persistent Cache-First bucket (`zenchat-onnx-vad-v1`) retained across app version updates.
  - **Versioned Static Assets (SWR)**: Remaining static assets serve Stale-While-Revalidate from `CACHE_NAME`.
  - **Garbage Collection**: Activation automatically purges all legacy cache buckets except the active `CACHE_NAME` and `zenchat-onnx-vad-v1`, claiming client tabs immediately.

### 5.3 Capacitor Native Android Integration
- **Project Structure**: Native Android shell located under `android/`.
- **Synchronization Workflow**:
  - Compile web bundle: `npm run build`
  - Synchronize web assets into Android project: `npx cap sync android`
  - Compile native debug APK: `cd android && ./gradlew assembleDebug`
- **Native Privileges**: Access to hardware audio microphones for ASR transcription, haptics, native background audio playback, and OS share sheets.

### 5.4 Zero-Reload Bilingual Internationalization (`js/i18n.js`)
- **Micro-Engine Architecture**: Zero-dependency, sub-10KB reactive localization engine supporting real-time runtime toggling between Simplified Chinese (`zh-CN`) and English (`en-US`).
- **Declarative DOM Hydration & English Baseline**: Directives (`data-i18n*`) update in-place without page reload. Static HTML maintains an English compile-time baseline with pre-login Gate localization to eliminate untranslated flash (FOUC).
- **Strict Tool Contract Invariance**: Programmatic LLM tool calling schemas (`PluginRegistry.getAll()`) remain strictly 100% English to preserve model reasoning reliability, while UI indicators and citations adapt dynamically via `languagechange` events.
- **Symmetric Key Parity Gate**: Enforces 100% parity across all 427 keys (plus 12 pure-English tool contracts) validated by `scratch/test_i18n.js`.

### 5.5 Native OS Share Sheet & Dynamic Action Hierarchy (`js/share.js`)
- **Platform-Adaptive Invocation**:
  - **Android Container (Capacitor)**: Bridges to `@capacitor/share`, launching Android `Intent.ACTION_SEND` via `Intent.createChooser`.
  - **Mobile PWA / Browser**: Invokes W3C Web Share API (`navigator.share`).
  - **Desktop Fallback**: Gracefully degrades to asynchronous clipboard copy (`navigator.clipboard.writeText`).
- **Intent Protocol Normalization**: Deliberately omits mixed plain-text prefixes, allocating the pure URL exclusively to `Intent.EXTRA_TEXT` and the session title to `Intent.EXTRA_SUBJECT`. This protocol triggers external messenger link scrapers (e.g. WeChat, Telegram, WhatsApp) to identify the incoming stream as a webpage entity, unfurling rich card layouts rather than falling back to plain-text message bubbles.
- **Responsive Three-Tier Visual Hierarchy**:
  - **Mobile / Android / PWA**: Highlights **「分享」 (Share)** as the primary hero CTA with solid accent fill and glow, formats **「复制」 (Copy)** as a secondary outlined card control, and presents **「重选」 (Reselect)** as a tertiary ghost action.
  - **Desktop (PC / Mac)**: Dynamically suppresses the redundant **「分享」** button, promoting **「复制」** to the primary accent action.

### 5.6 Bilingual Hybrid Inverted-Index Conversation Search (`js/search.js`)
- **Storage & Lifecycle Model**:
  - Maintains two ephemeral in-memory `Map`s: `docs` (`Map<convId, DocRecord>`) and `postings` (`Map<token, Set<convId>>`).
  - Never serialized into IndexedDB or `localStorage`: IndexedDB (`conversations`) remains the sole Single Source of Truth, eliminating cross-tab skew and serialization overhead. Logging out invokes `convSearchIndex.clear()`, wiping all indexed data from RAM immediately.
  - Lazy idle warm-up schedules `convSearchIndex.sync(state.conversations)` via `requestIdleCallback` (`600ms` `setTimeout` fallback) after workspace unlock so `initApp()` incurs zero boot penalty.
- **O(1) Incremental Revision Signatures (`getRevisionSignature`)**:
  - Computes `${c.updatedAt || c.createdAt || 0}:${c.title || ''}:${c.pinned ? 1 : 0}:${msgs.length}:${lastLen}` (where `lastLen` sums `displayContent.length` and `content.length` of the latest message).
  - Avoids full-corpus cryptographic hashing on every `sync()`. Unchanged threads are skipped in nanoseconds; modified threads drop only their own old posting entries before re-tokenization, and deleted threads are pruned cleanly from both `docs` and `postings`.
- **Hybrid Tokenization & Noise Stripping (`cleanMessageText`, `extractIndexTokens`)**:
  - Indexes `m.displayContent || m.content` across `user` and `assistant` messages plus attached filenames (`m.files[].name`), while stripping inline `data:*;base64,...` URIs so embedded media payloads never bloat the dictionary or trigger spurious matches.
  - **Latin / Alphanumeric (`/[a-z0-9_]+/g`)**: Emits prefixes of length `2..8` plus the full token when longer than `8`; query parsing looks up `w.slice(0, 8)` so prefixes of any length achieve 100% recall prior to exact verification.
  - **CJK Runs (`/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]+/g`)**: Emits overlapping 2-character bigrams (query capped at `6` bigrams per term), enabling zero-dictionary Chinese search and immediate adjacency pruning (e.g. `"元宝搜索"` generates `"元宝"`, `"宝搜"`, `"搜索"`, immediately rejecting unrelated chats containing `"元宝馄饨"` and `"搜索"` separately).
- **Two-Stage Search Funnel**:

```mermaid
flowchart LR
    Q["User Query (IME-safe)"] --> P["Tokenize Query\n(Latin prefix + CJK bigrams)"]
    P --> I["Stage 1: Narrowing\nSmallest-first Set intersection\n(or 1-char capped fast path)"]
    I --> V["Stage 2: Exact Check & Score\nVerify substrings on survivors only\n(Title > Same-Turn > Cross-Turn)"]
    V --> S["Top-30 Lazy Excerpts\n~96-char snippet + XSS-safe mark"]
```

  - **Stage 1 — Fast Candidate Narrowing**: Sorts matching posting `Set`s by ascending `.size` and intersects from smallest to largest (`O(min |P_i|)`), pruning most conversations before reading any message text. Single-character queries (`"a"`, `"中"`) bypass postings and run a recency-ordered, title-first scan capped at `50` matches (`SINGLE_CHAR_SCAN_CAP`).
  - **Stage 2 — Exact Verification & Single-Pass Tiered Ranking**: Verifies every query term against `doc.titleLower` or message `lower` strings on surviving candidates only, then ranks by a unified score:

| Ranking Signal | Score Weight | Purpose |
| :--- | :---: | :--- |
| Exact title match / startsWith / all terms in title / partial title | `+100` / `+80` / `+60` / `+20 * ratio` | Prioritizes direct topic-title hits. |
| All terms in the same message | `+30` *(+ up to `+10` frequency bonus)* | Rewards focused turns over scattered mentions. |
| Terms split across different messages | `+15` | Still surfaces relevant multi-turn discussions. |
| Recency decay | `+10 / (1 + ageDays / 14)` | Smoothly favors recent activity. |
| Pinned conversation tie-breaker | `+2` | Slight nudge for pinned threads. |

- **Top-K Lazy Excerpts & UX Integration**:
  - Only the top `30` sorted matches undergo Markdown-stripped ~96-character snippet extraction (`buildSnippet`) and span-merged, XSS-safe `<mark class="search-mark">` highlighting (`highlightSearchText`).
  - Empty-query state groups the 30 most recent threads by local-midnight boundaries (`Today`, `Yesterday`, `Previous 7 Days`, `Earlier`).
  - Input handling honors CJK IME composition (`isImeComposing(e)`) with a `50ms` debounce (bypassed on clear or `Enter`), triggers via `#sidebar-search-btn` or `Cmd/Ctrl+K` (`Cmd/Ctrl+Shift+O` starts a new chat; `Esc` closes the active Top Layer dialog), and jumps directly to `.msg[data-msg-index]` with a `1.8s` `.is-search-target` pulse on message-body hits.
- **Empirical Performance & Memory Profile**:
  - **Latency (2,000 bilingual conversations / 8,000 messages)**: lazy initial build `~275 ms`, incremental 1-conversation sync `~3.7 ms`, average query `~1.6 ms` (`1`-char fast path `~0.5–1.3 ms`, max `~5.2 ms`).
  - **Memory (1,000 bilingual conversations / 6,000 messages, `0.71 MB` raw UTF-8)**: `7,467` unique token keys, `171,519` posting entries, `~18.2 MB` V8 heap delta (deduplicated per chat via `Set`, bounded by Zipf/Heaps sub-linear vocabulary growth).
  - **Future Scaling Path (`20,000+` conversations)**: Migrate string `Set<convId>` postings to compact integer doc IDs in `Uint32Array`s, trim prefix expansion (`2..8`), or offload indexing to a Web Worker / SQLite FTS5 store.

### 5.7 EdgeOne Makers Cloud Code Sandbox & File Artifact Pipeline
- **Opt-In Runtime Isolation**: Exposed as the `code_sandbox` plugin in `src/js/plugins.js` (`defaultEnabled: false`, uncached). Standard chat continues to run on stateless Edge Functions at `0 GB-s`.
- **Dual-Route Edge Guard & Authentication**: `middleware.js` gates both `/v1/chat/completions` and `/api/plugins/sandbox`, rejecting unauthenticated sandbox requests at the edge (`401`) and injecting deterministic `sbx_<sha256[:16]>` `Makers-Conversation-Id` values (or preserving valid caller IDs for per-thread sticky VMs). `agents/api/plugins/sandbox.js` validates `X-Admin-Token` directly or verifies `X-Access-Token` out-of-band via `POST /api/internal/verify-token` (`edge-functions/api/internal/verify-token.js`, guarded by `X-Internal-Secret`).
- **Verified Live Sandbox Environment (`edgeone.json` `agents.sandbox.timeout: 300`)**: Debian 13 Linux micro-VM (`uid=1000`, `/home/user`, 3 vCPUs, ~4 GB RAM, ~844 MB free disk) with pre-installed Python 3.12 (`numpy`, `pandas`, `scipy`, `matplotlib`, `Pillow`, `openpyxl`, `python-docx`, `xlrd`, `requests`, `playwright`), Node.js 24, `/usr/bin/chromium`, `ffmpeg`, `gs`, `pdftoppm`, and 15 Noto CJK font families.
- **Quota Physics & Sliding Lifetime Renewal**:
  - EdgeOne Makers meters Sandbox Total Memory Time as `Memory (GB) x Runtime (seconds)` (`100,000 GB-s/month` Free Edition quota). A 4 GB VM kept alive idle still consumes `4 GB-s/s`, so a high static `timeout` (e.g., `3600s`) wastes quota rapidly.
  - `agents.sandbox.timeout: 300` is a **hard lifetime** (not an idle timer): once expired, EdgeOne recycles the VM, and the next call with the same `Makers-Conversation-Id` cold-boots a brand-new clean VM sharing nothing from the prior instance (exported artifacts remain persisted in browser IndexedDB `artifacts`).
  - `context.sandbox.getInfo()` exposes `{ instanceId, expiresAt }`, and `context.sandbox.extendTimeout(seconds)` expects positive integer **seconds** (not milliseconds). `sandbox.js` performs **threshold-gated renewal**: it calls `extendTimeout(300)` only when `< 180s` remain on an active session, keeping long multi-turn workflows warm without stacking idle TTL on rapid calls.
- **Error Handling & Live Tool-Argument Streaming**:
  - EdgeOne's E2B-based SDK throws `CommandExitError` on non-zero shell/Python exits; `runSandboxCommand()` normalizes top-level, `err.result`, `err.cause`, and message-encoded exit codes into HTTP `200 { ok: true, exitCode, stdout, stderr }` while still running cleanup and artifact collection.
  - `code_sandbox` sets `silentErrorToast: true` so execution errors (including `j.detail`) route quietly to the LLM for self-healing rather than popping intrusive user toasts; `chat.js` renders clean `"Writing script…"` status while tool arguments stream and hardens `/api/chat` with `10s` sub-interval-polled heartbeats (no HTTP/2 `Connection: keep-alive`).
- **Lossless I/O Convention**:
  - Client raw composer attachments (`<= 4 MiB` each, `<= 6 MiB` total, max 8 files) are held in transient non-persisted `_rawFile` references, stripped before conversation persistence, and mounted into `/home/user/in/<sanitized_name>` on the first sandbox execution in a turn.
  - Scripts (`python`, `bash`, `node`) are transported via base64 into `/tmp/_zen_exec_<id>.<ext>` and executed with `cwd: /home/user` (`5..120s` timeout).
  - Deliverables written to `/home/user/out/` (plus allowlisted explicit `output_files` inside `/home/user/` or `/tmp/`) are returned as binary-safe base64 (`4 MiB`/file, `6 MiB` total, max 10 files).
- **IndexedDB `v4` Artifact Store & UI**: `code_sandbox.execute()` strips raw base64 bytes, saves binary `Blob`s into the dedicated `artifacts` IndexedDB store (`src/js/db.js`, indexed by `convId`, cascade-deleted with conversations), and returns only lightweight `{ id, name, mime, size }` metadata to the LLM and message record. `createArtifactsElement()` renders inline image previews (click to lightbox) and one-click download cards for documents/archives; shared snapshots display compact read-only artifact badges.

### 5.8 Modern Web Platform & UX Architecture (`v2.42.0` – `v2.42.7`)
- **Browser Support Policy (`AGENTS.md` §1.4)**: Baseline Widely Available features are used natively; Newly/Limited Availability features use progressive enhancement with zero external polyfill npm packages to preserve iOS Safari and Capacitor WebView compatibility.
- **Dedicated Settings Workspace Page & Popover Pickers**: Settings runs as a full-height two-column `.settings-view` workspace page (`state.activeView = 'chat' | 'plugins' | 'settings'`) with a sticky left category rail (`General`, `Personalization`, `Voice`, `About`) collapsing to a horizontal pill strip on mobile, flat hairline group headings, borderless horizontal rows, and `popover="auto"` pickers using CSS Anchor Positioning (`position-area: block-end span-inline-start`) so right-aligned dropdowns align flush with their trigger buttons and `Escape` dismisses only the active popover. `#toast` uses `popover="manual"`.
- **Native Top Layer Modals**: `#search-modal`, `#lightbox`, `#confirm-dialog`, and admin dialogs (`#edit-modal`, `#edit-apikey-modal`, `#admin-confirm-dialog`) use native `<dialog closedby="any">` with `showModal()`/`close()`, pointer-bounds light-dismiss fallback, explicit `:not([open])` `display: none !important; pointer-events: none` containment, and entry-only `@starting-style` transitions for instant, jump-free `Escape` dismissal.
- **Tokens, Color Scheme & Adaptive Layout**: Unified `:root` design tokens adopt `color-scheme: light dark` and `light-dark()`, synced `<meta name="color-scheme">` anti-FOUC scripts, scoped `:root[data-theme="light"]` overrides with `data-theme-option` theme pills, universal `* { scrollbar-width: thin; }` with `scrollbar-color`/`scrollbar-gutter: stable` and inset picker lists (`padding: 6px`) plus `@supports not` WebKit fallbacks, descender-safe `.model-picker-label` typography (`line-height: 1.45; padding-block: 1px;`), native `switch` toggles, `100dvh` with full `env(safe-area-inset-*)` padding, container queries (`main-pane`, `plugins-pane`), `field-sizing: content` on `#input` (with `autoGrow()` fallback), `::details-content` disclosure animations, `content-visibility: auto` on long lists, `prefers-reduced-motion`, and `forced-colors` support.
- **Motion, Incremental Streaming Markdown & Scroll Control**: View transitions (`document.startViewTransition()`) animate `chat` <-> `plugins` switches with focus routing (skipped under reduced motion). `src/js/markdown.js` protects inline code, images, and links before emphasis parsing, closes unclosed trailing fences during streaming, wraps tables in `.md-table-wrap`, and emits `.md-code-block` headers with delegated copy + live status announcements. `src/js/chat.js` splits completed Markdown blocks during streaming to preserve text selection and `<pre>` scroll, respects `state.userScrolledUp` via `#scroll-to-bottom-btn`, and provides inline Retry buttons on failed/partial turns.
- **Security, IME Safety & Resource Hygiene**: Centralized `isImeComposing(e)` (defeating Safari WebKit bug 165004), `isSafeUrl()` URL validation, exact semver validation in `isNewerVersion()`, strict `e.origin` checking on `ZENCHAT_SNAPSHOT_IMPORT` `postMessage`, SHA-384 SRI on PDF.js 3.11.174 with `pdf.destroy()`/canvas zeroing, `AbortSignal.any`/`timeout` across plugin & audio fetches, LRU-capped TTS blob cache (`20` entries), `ResizeObserver`-cached waveform rendering pausing on `document.hidden`/`prefers-reduced-motion`, and `pagehide` microphone cleanup.

## 6. GitOps, Semantic Versioning & CI/CD Pipeline

```mermaid
gitGraph
    commit id: "v2.20.18"
    branch feature/tts-enhancement
    checkout feature/tts-enhancement
    commit id: "feat: mobile grid"
    commit id: "fix: sticky hover"
    checkout main
    merge feature/tts-enhancement id: "v2.20.19"
    commit id: "v2.20.20"
```

### 6.1 Multi-Branch Staging & Preview Architecture
- **Production Trunk (`origin/main`)**: Every commit pushed to `main` triggers a production build on EdgeOne Pages (`npm run build`), deploying to the canonical production URL.
- **Ephemeral Preview Deployments**: Feature branches pushed to GitHub automatically provision unique preview environments under `edgeone.ai`, enabling empirical QA and integration testing on real edge infrastructure prior to merging.

### 6.2 Single Source of Truth (SSOT) Version Management
- Versioning is strictly centralized in `package.json`.
- The synchronization utility `scripts/bump.js` automatically cascades version updates across:
  - `package.json` (`version`)
  - `js/state.js` (`APP_VERSION`)
  - `sw.js` (`CACHE_NAME`)
  - `version.json` (runtime telemetry endpoint)
- `index.html` dynamically hydrates all `.app-version-badge` DOM elements at runtime.

### 6.3 Pre-Commit Verification Gate
Before staging and committing revisions, all code must pass deterministic quality gates via `npm run verify` (`scripts/verify.js`):
1. **Syntax Integrity**: `node --check` across all 53 first-party JavaScript files under `middleware.js`, `agents/`, `cloud-functions/`, `edge-functions/`, `scripts/`, and `src/`.
2. **Import/Export Integrity**: Verifies all relative named ES module imports resolve to real exports.
3. **DOM ID Parity**: Confirms all `state.js` `$()` DOM selectors match `src/index.html`.
4. **i18n Parity & Resolution**: Validates symmetric `zh`/`en` resolution across all HTML `data-i18n*` attributes and JS `t()` calls.
5. **Production Bundle & Boot Smoke Test**: Runs `esbuild` with zero errors/warnings and executes `await initApp()` against hydrated DOM nodes (including real picker `MutationObserver` infinite-loop detection and `syncEffort()`); `npm run build` compiles `dist/`.
6. **Style Compliance & Atomic Sync**: Zero emojis across `README.md`, `design/arch.md`, `design/design.md`, and `AGENTS.md`, followed by lockstep `git commit` and `git push`.

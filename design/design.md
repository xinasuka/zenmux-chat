# ZenMux Chat: Comprehensive System Architecture & Technical Specification

> **Document Version**: 2.40.0  
> **Classification**: Technical Architectural Design & Internal Specification  
> **Status**: Production Release  

---

## 1. System Topology & Architectural Overview

ZenMux Chat is engineered as a zero-cost, high-performance, serverless personal AI workstation. The architecture deliberately divorces heavyweight backend infrastructure from client-side execution by leveraging **EdgeOne Global Anycast Serverless Functions** as an authenticated zero-copy proxy, backed by **Tencent Cloud EdgeOne Key-Value (KV: ZENMUX_CHAT)** for multi-tenant token governance, and delegating computationally intensive operations (multimodal compression, PDF text extraction, markdown stream parsing, token accounting, long-term memory management, speech synthesis, and offline PWA shell caching) directly to client-side hardware.

```mermaid
graph TD
    subgraph Client ["Client Tier (Browser / PWA / Capacitor Android)"]
        UI["Modern Modular UI (Vanilla CSS + ES Modules)"]
        AdminUI["Admin Console (admin.html)"]
        PWAShell["PWA Offline Shell & Cache Eviction (sw.js)"]
        UpdaterEng["Deterministic SW Lifecycle & Cache Purge (js/updater.js)"]
        I18nEng["Zero-Reload Bilingual Hydration Engine (js/i18n.js)"]
        PluginMgr["Plugin Registry & Dynamic Tool Selector (js/plugins.js)"]
        MemoryStore["Local-First Long-Term Memory DAO & Compiler (js/memory.js)"]
        ChatEngine["Chat Orchestrator & Multi-Turn Tool Loop (js/chat.js)"]
        ImageProc["Canvas 2D Bilinear Downsampler (js/attachments.js)"]
        DocParser["PDF.js & Code Text Extractor (js/attachments.js)"]
        AudioEng["Push-to-Talk & Acoustic HUD Island (js/audio.js)"]
        SileroVAD["Silero Neural VAD v5 ONNX Engine (js/vad-onnx.js)"]
        SpeechEng["W3C Neural Web Speech Synthesis & Player (js/tts.js, js/app.js)"]
        LocalDB[("IndexedDB / ZenMuxDB (js/db.js)")]
    end

    subgraph Edge ["Edge Gateway Tier (Edge Functions: 30s Cap / ~5ms Cold Start)"]
        AuthGate["Centralized Auth & KV Gatekeeper (_auth.js)"]
        AdminAPI["Admin User Management API (edge-functions/api/admin/users.js)"]
        ChatProxy["SSE Stream Gateway & Param Self-Healing (edge-functions/api/chat.js)"]
        ImageGate["Edge Image Gatekeeper (edge-functions/api/images.js)"]
        ImageStream["Binary Image Stream Gateway (edge-functions/api/image-stream.js)"]
        SearchProxy["AnySearch Web Retrieval Gateway (edge-functions/api/search.js)"]
        ExtractProxy["Firecrawl v2 Web Extraction Gateway (edge-functions/api/extract.js)"]
        ScholarProxy["Semantic Scholar Research Gateway (edge-functions/api/plugins/scholar.js)"]
        OpenAlexProxy["OpenAlex Global Works Gateway (edge-functions/api/plugins/openalex.js)"]
        WikiProxy["Wikipedia Knowledge Base Gateway (edge-functions/api/plugins/wiki.js)"]
        NewsProxy["NewsAPI International Headlines Gateway (edge-functions/api/plugins/news.js)"]
        WeatherProxy["Open-Meteo Global Weather Gateway (edge-functions/api/plugins/weather.js)"]
        GithubProxy["GitHub Explorer REST Gateway (edge-functions/api/plugins/github.js)"]
        FinanceProxy["Global Financial Market Gateway (edge-functions/api/plugins/finance.js)"]
        TTSProxy["SSE Neural TTS Gateway (edge-functions/api/tts.js)"]
        AudioProxy["Cloud ASR Transcription Gateway (edge-functions/api/audio.js)"]
        ModelsProxy["Dynamic Model Discovery (edge-functions/api/models.js)"]
    end

    subgraph KVStore ["Tencent Cloud EdgeOne Storage"]
        EdgeKV[("EdgeOne KV: ZENMUX_CHAT (user:* & users:index)")]
    end

    subgraph Cloud ["Cloud Functions Tier (Cloud Functions: 300s Budget / ~500ms Cold Start)"]
        ImagesWorker["Diffusion Worker Container (cloud-functions/api/images-worker.js)"]
    end

    subgraph Upstream ["Upstream Compute & Data Providers"]
        ZenMuxAPI["ZenMux Model Aggregator (OpenAI/Anthropic/DeepSeek/Qwen/Gemini)"]
        ZenMuxImageAPI["ZenMux Image Synthesis API (OpenAI/Imagen/Flux)"]
        StorageCDN["Remote Object Storage & CDN (GCS, Aliyun OSS, Cloudflare R2)"]
        AnySearchAPI["AnySearch Global Search Engine"]
        FirecrawlAPI["Firecrawl v2 Headless Scraper Engine"]
        ScholarAPI["Semantic Scholar Graph API"]
        OpenAlexAPI["OpenAlex Scientific Graph API"]
        WikimediaAPI["Wikimedia REST API (Wikipedia)"]
        NewsAPI["NewsAPI.org Global Press Engine"]
        MeteoAPI["Open-Meteo Weather API"]
        GithubAPI["GitHub REST API v3"]
        CoinGeckoAPI["CoinGecko Crypto Market API"]
        FinnhubAPI["Finnhub Global Equity API"]
        ForexAPI["ExchangeRate-API Global Forex"]
    end

    UI --> I18nEng
    UI --> PluginMgr
    UI --> AudioEng
    AudioEng --> SileroVAD
    PluginMgr --> ChatEngine
    ChatEngine --> ImageProc
    ChatEngine --> DocParser
    ChatEngine --> SpeechEng
    ChatEngine --> LocalDB

    AdminUI -->|Manage Users & Tokens| AdminAPI
    AdminAPI -->|Read / Write Index| EdgeKV
    AuthGate -->|Fast Verification & KV Query| EdgeKV

    ChatEngine -->|HTTPS / SSE Post| AuthGate
    AudioEng -->|POST /api/audio Base64 WAV| AuthGate
    ChatEngine -.->|Async Binary Cache GET /api/image-stream?url=...| ImageStream
    UI -.->|Self-Healing GET /api/image-stream?url=...| ImageStream

    AuthGate --> ChatProxy
    AuthGate --> ImageGate
    AuthGate --> SearchProxy
    AuthGate --> ExtractProxy
    AuthGate --> ScholarProxy
    AuthGate --> OpenAlexProxy
    AuthGate --> WikiProxy
    AuthGate --> NewsProxy
    AuthGate --> WeatherProxy
    AuthGate --> GithubProxy
    AuthGate --> FinanceProxy
    AuthGate --> TTSProxy
    AuthGate --> AudioProxy
    AuthGate --> ModelsProxy

    ImageGate -->|Internal Signed Request (X-Internal-Secret)| ImagesWorker
    ChatProxy -->|Encrypted Bearer ZENMUX_API_KEY| ZenMuxAPI
    AudioProxy -->|Encrypted Bearer ZENMUX_API_KEY| ZenMuxAPI
    ImagesWorker -->|Encrypted Bearer ZENMUX_API_KEY (300s Budget)| ZenMuxImageAPI
    ImageStream -->|Direct Binary Streaming with CORS Bypass| StorageCDN
    SearchProxy -->|Encrypted Bearer ANYSEARCH_API_KEY| AnySearchAPI
    ExtractProxy -->|Encrypted Bearer FIRECRAWL_API_KEY| FirecrawlAPI
    ScholarProxy -->|Optional Bearer SEMANTIC_SCHOLAR_KEY| ScholarAPI
    OpenAlexProxy -->|Optional Bearer OPENALEX_API_KEY| OpenAlexAPI
    WikiProxy --> WikimediaAPI
    NewsProxy -->|Encrypted Header NEWSAPI_KEY| NewsAPI
    WeatherProxy --> MeteoAPI
    GithubProxy -->|Optional GITHUB_TOKEN| GithubAPI
    FinanceProxy --> CoinGeckoAPI
    FinanceProxy -->|Optional FINNHUB_API_KEY| FinnhubAPI
    FinanceProxy --> ForexAPI
```

---

## 2. ES Module Decoupling & Domain-Driven Modularization

The frontend codebase is decoupled into fifteen discrete, single-responsibility ES Modules:

| Module File | Exported Domain Entities & Responsibilities | Key Design Patterns |
| :--- | :--- | :--- |
| [`js/state.js`](../js/state.js) | Reactive state store (`state`), DOM references (`el`), `APP_VERSION`, token heuristics, search count calculation. | Monostate / Centralized Store |
| [`js/audio.js`](../js/audio.js) | `AudioRecorder` with 85Hz highpass filter, DC detrending, click immunity, dual-mode Push-to-Talk touch gesture engine, Floating Glassmorphic HUD Island, 16-bar equalizer, and 16kHz WAV encoder. | Pipeline / State Machine / Watchdog |
| [`js/vad-onnx.js`](../js/vad-onnx.js) | `sileroVAD` deep neural network voice activity detection via ONNX Runtime WebAssembly, Float32 circular tensor buffer, adaptive speech probability inference. | Adapter / Singleton / Worker-Engine |
| [`js/i18n.js`](../js/i18n.js) | Zero-reload bilingual subsystem (`zh` / `en`), declarative DOM attribute hydration (`[data-i18n*]`), reactive `languagechange` event bus, 293 symmetric translation keys. | Observer / Centralized Dictionary / Hydration |
| [`js/plugins.js`](../js/plugins.js) | `PluginRegistry`, `PluginDefinition` lifecycle, dynamic tool schema generation, and tool execution multiplexer. | Registry / Strategy / Adapter |
| [`js/db.js`](../js/db.js) | `ZenMuxDB` wrapping IndexedDB `IDBDatabase` lifecycle: transactions, conversation CRUD, upgrade migrations. | Promise-Wrapped DAO Pattern |
| [`js/markdown.js`](../js/markdown.js) | Streaming markdown tokenizer & parser (`renderMd`, `renderParts`), codeblock highlighting, LaTeX math, HTML sanitization. | Incremental Regex Tokenizer |
| [`js/tts.js`](../js/tts.js) | Neural voice player (`createAudioPlayerDrawer`), SSE chunk streaming aggregator, client-side RIFF/WAVE container encoder, live duration ticker, bilingual voice normalization (`getVoiceDisplayName`), W3C SpeechSynthesis fallback. | Observer / Controller / Pipeline Pattern |
| [`js/attachments.js`](../js/attachments.js) | `ImageProcessor` (Canvas 2D downsampling), `FileTextExtractor` (PDF.js + 40+ code text extraction), UI tray manager. | Pipe & Filter / Strategy |
| [`js/theme.js`](../js/theme.js) | Dark mode and Anthropic Claude light mode toggles, system color-scheme listener. | Strategy / Preference Watcher |
| [`js/ui.js`](../js/ui.js) | Bubble constructors (`bubble`, `appendBubble`), sources drawer (`createSourcesElement`), toolbar, lightbox, toasts. | Factory / Virtual Builder |
| [`js/chat.js`](../js/chat.js) | Streaming pump (`pump`), error translator (`explainError`), autonomous multi-turn dynamic plugin loop (`executeAssistantStream`). | Async Generator / State Machine |
| [`js/app.js`](../js/app.js) | Application bootstrap, model selector, plugin modal controls, voice input lifecycle, global shortcuts, reactive i18n listener. | Mediator / Application Master |
| [`js/updater.js`](../js/updater.js) | Two-tier version checker, deterministic Service Worker lifecycle coordinator (`SKIP_WAITING`), in-flight installation observer, direct `window.caches` legacy bucket purging. | Observer / Watchdog / State Machine |
| [`js/admin.js`](../js/admin.js) | Administrative console controller: session token verification, directory management, modal lifecycle, and token rotation. | Controller / View-Model |

---

## 3. Modular Serverless Plugin & Tool Architecture

### 3.1 Standard Plugin Interface (`PluginDefinition`)
Every tool in the system implements a standardized contract in [`js/plugins.js`](../js/plugins.js):
```typescript
interface PluginDefinition {
  id: string;                      // Unique identifier
  name: string;                    // UI Title (e.g. "学术文献检索")
  provider: string;                // Service provider tag
  category: 'search' | 'research' | 'news' | 'dev' | 'utility';
  icon: string;                    // SVG markup
  description: string;             // Capability description
  defaultEnabled: boolean;         // Initial state
  toolSchema: OpenAI.FunctionTool; // OpenAI Function Calling definition
  execute: (args: any, token: string) => Promise<any>;
  formatToolResult: (data: any) => string;
  formatCoTMarker: (args: any, data: any) => string;
  getSources?: (data: any) => Array<{ title: string; url: string; snippet?: string }>;
}
```

### 3.2 Dynamic Tool Schema Multiplexing
Instead of polluting model prompts with unneeded tools, `buildPayload()` compiles `p.tools` strictly from the user's actively enabled plugins:
```javascript
const activePlugins = PluginRegistry.getActivePlugins();
if (activePlugins.length) {
  p.tools = activePlugins.map((pl) => pl.toolSchema);
}
```

### 3.3 Adaptive Tool Execution Engine & Circuit Breakers
1. **Configurable Horizon (`state.toolMaxTurns`)**:
   Users can configure the maximum tool turns per prompt via the topbar selector (`#tool-turns`): `20` (Default / Standard), `50` (Deep Research), `100` (Pro), or `0` (Unlimited). This prevents arbitrary cutoffs on extensive multi-hop cognitive chains.
2. **Canonical Repetitive Thrashing Guard**:
   To prevent models from entering infinite loops due to context inertia, the runtime generates a canonical call fingerprint independent of dictionary key order:
   ```javascript
   function getToolCallFingerprint(name, args) {
     const sorted = Object.keys(args || {}).sort().reduce((acc, k) => {
       acc[k] = args[k];
       return acc;
     }, {});
     return name + '::' + JSON.stringify(sorted);
   }
   ```
   If the exact same tool and parameters are repeated for 3 consecutive iterations (4 attempts total), the circuit breaker trips. This accommodates up to 2 transient error retries (e.g., recovering from a 502/429 network glitch) while firmly terminating runaway loops.
3. **Forced Final Synthesis Pass (Zero "Empty Response" Guarantee)**:
   When a tool loop concludes early (due to either reaching the configured turn ceiling or tripping the duplicate loop guard) before the model emits a text answer, the engine strips all `tools` (`allowTools = false`) and executes an immediate synthesis pass. The model reviews all accumulated observations and writes a comprehensive final response.
4. **Reactive Memory Event Bus (`zm:memory-updated`)**:
   `MemoryStore.saveAll()` dispatches a custom `zm:memory-updated` event. All open UI surfaces (including the Settings modal) listen to this event and perform instant, non-blocking DOM reconciliation without stale states.

### 3.4 Architectural Rationale: 3rd-Party Tool Calling vs. Upstream Innate Web Search
While foundation model providers and gateway proxies (including ZenMux's `web_search_options`, Anthropic's `web_search_20250305`, and Vertex AI's `googleSearch`) offer proprietary server-side search forwarding, ZenMux Chat intentionally decouples search into a modular EdgeOne tool-calling architecture:

```mermaid
graph TD
    UserQuery["User Prompt"] --> Agent["ZenMux Chat Client Engine"]
    Agent --> Decision{"Search Implementation"}
    
    Decision -->|Upstream Innate Search| UpstreamGateway["Vendor Innate Gateway<br/>(web_search_options / googleSearch)"]
    UpstreamGateway --> UpstreamLimits["1. Incur heavy input token billing on raw HTML snippets<br/>2. Incompatible with open-weights (DeepSeek, Qwen, Llama)<br/>3. Generic summary results with zero domain customization"]
    
    Decision -->|Modular EdgeOne Tool Suite| ToolSuite["Decoupled Function Calling<br/>(AnySearch, Firecrawl, Scholar, GitHub, Finance)"]
    ToolSuite --> ToolBenefits["1. Universal Model Agnosticism (Works across 150+ models)<br/>2. Extreme Cost Efficiency (Fractions of a cent vs heavy token inflation)<br/>3. Domain-Specific Fidelity (Clean SPA Markdown, 250M+ Papers, Realtime Tickers)<br/>4. Observable CoT & Interactive Citation Badges"]
```

1. **Model Agnosticism (Universal Interoperability)**:
   Proprietary web search parameters (`web_search_options`, `googleSearch`) only function on specific commercial models and completely fail on open models like `deepseek/deepseek-r1`, `deepseek/deepseek-chat`, or `qwen/qwen-2.5`. Universal function calling ensures identical research capabilities regardless of the underlying foundation model.
2. **Economic Efficiency & Token Control**:
   Upstream innate search ingests massive raw search payloads directly into the billable context window, inflating costs by thousands of tokens per search turn. In contrast, 3rd-party edge search APIs cost fractions of a cent, and domain tools (Wiki, Open-Meteo, GitHub, OpenAlex) are completely free.
3. **Domain-Specific Cognitive Fidelity**:
   Generic web search cannot deeply parse single-page apps (SPAs), explore scholarly citation graphs, or pull structured GitHub commit metadata. Dedicated plugins (`web_extract` via Firecrawl, `scholar` via Semantic Scholar, `finance` via CoinGecko) furnish pristine, token-efficient data tailored to the task.

---

## 4. Built-in Serverless Plugin Suite

| Plugin ID | Function Name | Edge Endpoint | Upstream Service | Capabilities |
| :--- | :--- | :--- | :--- | :--- |
| `web_search` | `web_search` | `/api/plugins/search` | AnySearch | 实时检索全网最新事实、技术文档与资讯。 |
| `web_extract` | `web_extract` | `/api/plugins/extract` | Firecrawl v2 | 深度抓取单页，解析 React/SPA 动态站点并转为 Markdown。 |
| `scholar` | `scholar_search` | `/api/plugins/scholar` | Semantic Scholar (+OpenAlex 容灾) | 检索 2 亿+ 篇学术文献、摘要、引用数与 DOI 链接。 |
| `openalex` | `openalex_search` | `/api/plugins/openalex` | OpenAlex API | 检索 2.5 亿+ 全球科学作品、作者机构与全文开放获取链接。 |
| `wiki` | `wiki_search` | `/api/plugins/wiki` | Wikimedia Foundation | **免 Key** 检索 6,000 万+ 权威中英文百科词条、科学概念定义与事实溯源。 |
| `news` | `news_search` | `/api/plugins/news` | NewsAPI.org (+DuckDuckGo 容灾) | 检索全球 80,000+ 权威媒体时事新闻与快讯。 |
| `weather` | `weather_forecast` | `/api/plugins/weather` | Open-Meteo | **免 Key** 实时气温、湿度、体感温度与 7 日气象预报。 |
| `github` | `github_search` | `/api/plugins/github` | GitHub REST API | **免 Key** 搜索开源热门项目榜单或深度查询仓库 Release、Star 与 Issues。 |
| `finance` | `finance_market` | `/api/plugins/finance` | CoinGecko / Finnhub / Forex | **免 Key 开箱即用** 加密货币实时行情、24h 涨跌、全球法定汇率换算与美股行情。 |
| `code_eval` | `code_eval` | In-Browser Web Worker | Isolated JS Sandbox | **免 Key · 零延迟 · 无速率限制** 安全执行 JavaScript，消除大模型算术与逻辑幻觉。 |

---

## 5. Unified Chain-of-Thought (CoT) & Citations UI Architecture

### 5.1 DOM Hierarchy & Rendering Pipeline
To eliminate visual jarring and preserve the complete reasoning trajectory:
1. **`details.reasoning` (Thinking Process Container)**:
   - Houses the complete concatenated reasoning stream:
     $$\text{Turn 1 Pre-Tool CoT} + \text{Tool Execution Badges} + \text{Turn 2 Post-Tool CoT} + \dots$$
   - Tool execution steps are rendered inside `blockquote` with `var(--accent-glow)` and badge styling.
2. **`details.msg-sources` (Collapsible Reference Sources Drawer)**:
   - Mounted immediately below the reasoning container and above the markdown body.
   - Displays numbered domain chips (`[1] title · domain.com`) with smooth hover animations.
3. **`div.msg-text` (Final Answer Markdown Body)**:
   - Contains the streaming markdown body with inline citation badges.
4. **`div.msg-actions-container` (Actions & Metrics Toolbar)**:
   - Contains Copy, Regenerate, Token Breakdown Drawer, and Neural TTS Player.

---

## 6. Voice Processing: Acoustic DSP, Adaptive VAD, Push-to-Talk Ergonomics & Neural TTS

ZenMux Chat implements an advanced, cost-optimized, and resilient voice architecture supporting dual interaction modes: **Tactile Push-to-Talk (Hold-to-Speak)** for precise, zero-false-trigger speech dictation, and **Hands-Free Neural VAD** powered by Silero ONNX WebAssembly. By decoupling speech-to-text dictation from legacy, fragmented browser engines and routing verified audio to ZenMux cloud ASR models, the system enforces a multi-layered acoustic pipeline directly within the client:

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Interactive Composer UI (js/audio.js)
    participant HUD as Floating HUD Island (.voice-hud-capsule)
    participant DSP as DSP Highpass & Detrending (Biquad 85Hz)
    participant VAD as Silero ONNX / Energy VAD (js/vad-onnx.js)
    participant Edge as EdgeOne Anycast Gateway (POST /api/audio)
    participant ZenMux as Cloud ASR (Doubao / MiMo / Qwen / Whisper)

    alt Mode A: Tactile Push-to-Talk (Hold-to-Speak)
        User->>UI: Presses & Holds Microphone Touch Area (pointerdown)
        UI->>HUD: Mounts Floating HUD Island (14px above composer)
        UI->>DSP: start() (Acquires mic stream via getUserMedia)
        DSP->>DSP: 85Hz Biquad Highpass Filter (Strips DC bias & 50Hz hum)
        DSP->>DSP: Mean Detrending (Forces frame DC offset to zero)
        DSP-->>HUD: Real-time onVolume(rms) drives 16-bar Dynamic Equalizer
        User->>UI: Releases Touch Area (pointerup) or Slides Up >= 50px to Cancel
        alt Cancelled via Slide-Up Gesture
            UI->>DSP: cancel() (Discards audio, zero API invocation)
            HUD-->>User: Animates out with red alert indicator
        else Released to Finish
            UI->>DSP: stop() -> Trims audio & encodes 16-Bit 16kHz PCM WAV
            UI->>HUD: Displays "正在转录文本..." (Transcribing speech...)
            UI->>Edge: POST /api/audio { audio: base64, model: state.asrModel }
            Edge->>ZenMux: POST /api/v1/audio/transcriptions
            ZenMux-->>Edge: Returns { text: "..." }
            Edge-->>UI: Returns JSON { text: "..." }
            UI-->>User: Injects text into #input & triggers autoGrow()
        end
    else Mode B: Hands-Free Neural VAD
        User->>UI: Clicks Microphone Button (#voice-btn)
        UI->>DSP: start() (Acquires mic stream via getUserMedia)
        DSP->>VAD: Evaluates frame speech probability via Silero ONNX
        alt User stays silent for >= 6 seconds
            UI->>UI: UI 6s Watchdog fires
            UI->>DSP: cancel() (Releases mic, bypasses network upload)
            UI-->>User: Toasts "未检测到有效声音输入" & restores #input
        else Vocalization detected & concluded
            VAD->>VAD: Hangover Hysteresis Window expires
            VAD->>DSP: stop() -> Encodes 16-Bit 16kHz PCM WAV
            DSP->>Edge: POST /api/audio -> Upstream ASR -> Transcribed Text
        end
    end
```

### 6.1 Dual Vocal Paradigms: Tactile Push-to-Talk (Hold-to-Speak) vs. Hands-Free Neural VAD

Traditional browser speech recognition engines rely on heuristic silence timeouts to infer when a speaker has concluded an utterance. In real-world conversational workflows, users frequently pause for $2\text{--}4\text{ seconds}$ to organize complex thoughts, causing heuristic VAD engines to prematurely truncate dictation or produce fragmented transcriptions.

ZenMux Chat resolves this cognitive mismatch by providing two decoupled, user-switchable operational paradigms ([`#voice-mode-toggle-btn`](../index.html)):

1. **Tactile Push-to-Talk (Hold-to-Speak · Default & Recommended)**:
   - **User Agency**: Audio capture begins strictly on `pointerdown` and concludes on `pointerup`. The user dictates continuously without fearing premature cutoffs; silence intervals are preserved without arbitrary heuristic interruptions.
   - **Slide-to-Cancel Ergonomics**: If the user decides to abort dictation, sliding the thumb or cursor upwards by $\ge 50\text{px}$ (`pointermove` tracking $\Delta Y = \text{startY} - e.clientY$) triggers an intuitive cancellation state (`松开 取消录音` / `Release to cancel`). Releasing the pointer disarms the audio pipeline locally, releasing hardware resources with zero cloud API billing.
   - **Unified Pointer Events**: Utilizes W3C Pointer Events (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`) with `setPointerCapture()`, guaranteeing uniform gesture recognition across capacitive mobile touchscreens, trackpads, and desktop mouse peripherals.
2. **Hands-Free Neural VAD**:
   - For accessibility or deskbound hands-free operation, users can toggle to Hands-Free mode. In this state, the engine leverages client-side deep neural network inference ([`sileroVAD`](../js/vad-onnx.js)) to autonomously detect vocal onset, apply debouncing, and trigger submission upon sentence completion.

### 6.2 Mobile Occlusion Ergonomics: Floating Glassmorphic HUD Island (`.voice-hud-capsule`)

On smartphone touchscreens, placing waveform visualizers, timers, and alert text directly within the composer input bar creates a severe ergonomic failure: the user's thumb completely obscures the input field during Push-to-Talk interaction, rendering visual feedback invisible.

```
       [ Floating High-Contrast HUD Island ]
       ┌────────────────────────────────────────────────────────┐
       │ ● Recording                      00:04  [ 10s ]        │  <-- High-contrast white text
       │  ▂▃▅▆▇██▇▆▅▃▂▂▃▅▆▇██▇▆▅▃▂ (16-Bar Equalizer)          │
       │             ▲ Slide up to cancel · Release to send     │
       └────────────────────────────────────────────────────────┘
                                 ▲
                                 │ 14px Unobstructed Clearance
       ┌────────────────────────────────────────────────────────┐
       │                 Release to Finish                      │  <-- Clean Centered Touch Bar
       └────────────────────────────────────────────────────────┘
```

1. **Spatial Decoupling**:
   - Visual telemetry is elevated into an independent **Floating Glassmorphic Dynamic Island** (`.voice-hud-capsule`) anchored exactly `14px` above the composer bar, entirely outside the thumb's touch occlusion footprint.
   - Designed with deep frosted glass aesthetics: `backdrop-filter: blur(28px) saturate(190%)`, `background: rgba(22, 24, 35, 0.94)`, and subtle border glow.
2. **16-Bar Dynamic Equalizer**:
   - Replaces static progress indicators with a 16-bar acoustic equalizer driven by real-time Web Audio `onVolume(rms)` telemetry. Bar heights scale smoothly with quadratic sensitivity ($\text{scaleY} = \min(1.0, 0.08 + \text{rms} \times 3.2)$).
3. **Monospace Countdown Pill**:
   - Displays real-time elapsed duration (`00:04`) and shifts to an urgent coral countdown pill (`[ 10s ]` $\rightarrow$ `[ 3s ]`) as the 60-second physical upper bound approaches.
4. **Light Mode High-Contrast Token Declaration**:
   - To eliminate low-contrast illegibility in light theme, `.voice-hud-capsule` overrides default text variables with permanent high-luminosity tokens: status text `#f3f4f6`, glass timer pill `rgba(255, 255, 255, 0.14)`, and gesture subtitle `rgba(240, 242, 245, 0.72)`.
5. **Decluttered Tactile Composer Target**:
   - The lower composer bar (`#composer-voice-overlay`) is relieved of all redundant waveforms and timers, presenting a clean, centered touch surface displaying state transitions (`按住 说话` $\rightarrow$ `松开 结束` $\rightarrow$ `松开 取消录音` $\rightarrow$ `正在转录文本...`).

### 6.3 Deep Neural Voice Activity Detection: Silero ONNX WebAssembly

For hands-free operation and background acoustic qualification, ZenMux Chat integrates **Silero VAD v5** ([`js/vad-onnx.js`](../js/vad-onnx.js)), an enterprise-grade deep neural network running directly within client-side WebAssembly via ONNX Runtime Web (`ort.min.js`).

1. **Client-Side Neural Inference**:
   - Employs a pre-quantized 2.2MB model (`silero_vad.onnx`) executing locally on the client's CPU via WebAssembly with SIMD acceleration (`ort-wasm-simd.wasm`) or standard fallback (`ort-wasm.wasm`).
   - Ingests single-channel 16,000 Hz audio frames in 512-sample slices ($32\text{ms}$ chunks) and outputs an explicit vocal probability $p \in [0.0, 1.0]$.
2. **Stateful Recurrent Memory**:
   - Maintains continuous internal state tensors (`h` and `c` vectors of dimension $[2, 1, 64]$) across sequential frames, enabling the neural network to differentiate human speech from transient background clatter, air conditioner hum, keyboard typing, and dog barks with near-zero false alarms.
3. **Zero-Latency Offline Persistence**:
   - Both the ONNX runtime engine and model weights are cached permanently in a dedicated Service Worker cache bucket (`zenchat-onnx-vad-v1`) via a cache-first routing policy in [`sw.js`](../sw.js#L88-L101). Once downloaded, Silero VAD initializes in $< 10\text{ms}$ completely offline.
   - On native Android builds, assets are bundled directly within the APK, guaranteeing instantaneous local execution without cellular data consumption.
4. **Autonomous Dual-Engine Fallback**:
   - If WebAssembly or ONNX Runtime initialization encounters a platform restriction (e.g. restrictive enterprise CSP or legacy WebViews), the engine seamlessly falls back to the client's adaptive energy-based VAD without breaking the user experience.

### 6.4 Acoustic DSP Pipeline: Hardware Highpass Filter & DC Detrending
Real-world microphone capsules and consumer soundcards frequently suffer from electrical DC offset (constant voltage bias, e.g. $+0.018$) and $50\text{Hz}/60\text{Hz}$ mains hum. In raw time-domain RMS ($\sqrt{\frac{1}{N}\sum x_i^2}$), this electrical floor alone produces an artificial baseline of $\text{RMS} \approx 0.020–0.024$, which falsely trips naive energy-based VADs even in soundproof silence.
1. **Hardware-Level Web Audio Highpass Filter (`BiquadFilterNode`)**:
   - A Butterworth highpass filter ($f_c = 85\text{Hz}$, $Q = 0.707$) is inserted directly into the Web Audio graph between `MediaStreamAudioSourceNode` and `AudioWorkletNode` / `ScriptProcessorNode`.
   - Attenuates frequencies below $85\text{Hz}$ by over $-24\text{dB}$, eliminating electrical DC bias, mains hum, and low-frequency desk vibrations.
2. **Software-Level Mean Detrending (Zero-DC Centering)**:
   - Every 16kHz downsampled frame undergoes secondary DC detrending: $x'_i = x_i - \frac{1}{N}\sum_{k=0}^{N-1} x_k$.
   - Mathematically forces the frame's constant DC component to identically $0.0$, guaranteeing an unpolluted baseline.

### 6.5 Transient Click Immunity & Multi-Frame Speech Debouncing
1. **Anti-Click Warmup Window (Initial 420ms / 10 Frames)**:
   - Physical microswitches on mice, trackpad clicks, or touchscreen taps produce high-amplitude acoustic impulses ($\text{RMS} \sim 0.08–0.20$) spanning $40–100\text{ms}$.
   - During the first 10 frames ($~420\text{ms}$), the engine enters an immutable warmup phase (`inWarmup = this.frameCount <= 10`). In this window, incoming frames are utilized solely for initial noise floor baseline estimation, and **transition to `speechStarted = true` is strictly prohibited**.
2. **Three-Frame Onset Debounce ($\ge 130\text{ms}$)**:
   - Transitioning to active speech requires $\ge 3$ consecutive frames exceeding `speechTriggerThreshold` ($\ge 0.018$). Single or dual-frame accidental impacts, key clatter, or breath pops are discarded.
3. **Onset Ring Buffer (250ms)**:
   - A rolling circular pre-buffer retains the trailing $250\text{ms}$ of 16kHz audio. When valid speech is asserted, this onset slice is prepended, ensuring unvoiced plosives (/p/, /t/, /k/) at the inception of utterances are never clipped.
4. **Valid Speech Frame Accumulator (`validSpeechFramesCount`)**:
   - The engine maintains an explicit counter of validated vocal frames. If recording ceases but `validSpeechFramesCount < 6` ($< 250\text{ms}$ of cumulative voice energy), the session is categorized as an accidental touch or noise event, terminating cleanly locally without invoking cloud ASR APIs.

### 6.6 Dual-Watchdog Inactivity Architecture
1. **Initial Silence Timeout (6.0s Watchdog)**:
   - Adhering to telecommunication and dictation industry standards (Azure Speech SDK 5s, Google SpeechRecognizer 6s, iOS Dictation 5s), in Hands-Free mode, if the user initiates recording but remains silent for $6.0\text{s}$, the watchdog automatically terminates the session:
     - **Engine Timer**: A hardware `setTimeout` scheduled upon `start()` triggers `stop()`.
     - **UI Interval Watchdog**: In `initVoiceDictation()`, the $1000\text{ms}$ tick actively verifies `secondsElapsed >= 6 && (!rec.speechStarted || rec.validSpeechFramesCount < 6)`, guaranteeing deterministic session termination even if the audio context thread experiences scheduling jitter.
2. **Dynamic 10-Second Countdown HUD (Approaching 60s Limit)**:
   - Monolithic voice dictation is capped at a 60-second physical upper bound.
   - When the remaining duration enters the critical window ($\le 10\text{s}$), the prompt HUD dynamically transforms to high-urgency coral accents with countdown indicators.
   - At exactly 60 seconds, `rec.stop()` is invoked automatically, transitioning to transcription without dropping audio frames.
3. **Hangover Hysteresis (3.0s)**:
   - In Hands-Free mode, once vocal onset is asserted, an extended $3000\text{ms}$ hangover window permits natural mid-sentence breathing and cognitive pauses without premature cutoffs.

### 6.7 Pure W3C 16-Bit Linear PCM WAV Serialization
Hardware audio streams (ranging from 44.1kHz on macOS to 48kHz on mobile devices) are linearly resampled via `downsampleTo16k()` to deterministic **16,000 Hz single-channel Float32Array**. The samples are serialized into a standard 44-byte RIFF/WAVE container with 16-bit signed Linear PCM via `DataView`. Base64 conversion processes the buffer in 8KB chunks, circumventing call stack limits.

### 6.8 Edge Gateway Exception Shield & Upstream ASR 500 Graceful Degradation
1. **Master Exception Boundary**:
   - [`edge-functions/api/audio.js`](../edge-functions/api/audio.js) wraps request validation, KV authentication, and upstream relays in an isolated `try / catch` boundary, preventing EdgeOne HTTP 545 worker crashes.
2. **Upstream 500 Unexpected Error Circuit Breaker**:
   - When upstream models (such as ByteDance Doubao Seed-ASR) encounter non-speech noise or corrupted frames, they return `HTTP 500: Server encountered an unexpected error. (request_id: ...)`.
   - The gateway intercepts this status code and maps it to HTTP 200: `{ text: '', notice: '未能识别到有效语音内容（音频过短或未检测到清晰人声）' }`.
   - The client surfaces a soft informational notice instead of an alarming red error dialog.

### 6.9 Configurable Dual-Engine Text-to-Speech (TTS) Architecture
ZenMux Chat implements a polymorphic dual-engine TTS subsystem ([`js/tts.js`](../js/tts.js)) allowing users to toggle between hyper-realistic Cloud Neural TTS and zero-cost, offline-capable Local Browser Synthesis.

#### 1. Engine Routing & Asynchronous Streaming Architecture
```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Audio Drawer UI (js/tts.js)
    participant Reader as SSE Stream Reader (ReadableStream)
    participant Edge as EdgeOne Anycast Gateway (api/tts.js)
    participant ZenMux as ZenMux TTS (/api/v1/audio/speech)
    participant Audio as HTML5 Audio Player (audio/wav)

    User->>UI: Clicks "朗读" Button on Assistant Message
    UI->>UI: Checks in-memory audioBlobCache (Map<string, Blob>)
    alt Cache Hit (0ms / Zero Token Billing)
        UI->>Audio: Instantiates new Audio(URL.createObjectURL(blob))
        UI->>Audio: play() & activates seekable slider
    else Cache Miss (Streaming Pipeline)
        UI->>UI: Activates live streaming state (pulsing badge, shimmer track)
        UI->>Edge: POST /api/tts { model, input, voice, stream: true, response_format: 'pcm' }
        Edge->>Edge: KV token verification & Model Voice Normalization (MODEL_VOICE_CATALOG)
        Edge->>ZenMux: POST /api/v1/audio/speech (Bearer ZENMUX_API_KEY)
        ZenMux-->>Edge: Emits first chunk in ~300ms (text/event-stream)
        Edge-->>Reader: Pipes raw SSE stream (X-Accel-Buffering: no; 0s idle socket)
        loop Per speech.audio.delta event
            ZenMux-->>Edge: data: {"type":"speech.audio.delta","audio":"...","mime_type":"audio/L16;rate=24000"}
            Edge-->>Reader: Relay event
            Reader->>Reader: Base64 decode to Uint8Array & accumulate
            Reader-->>UI: onProgress telemetry updates live duration (totalBytes / (sampleRate * 2))
        end
        ZenMux-->>Edge: data: [DONE]
        Edge-->>Reader: Terminate stream
        Reader->>Reader: pcmToWav() prepends standard 44-byte RIFF/WAVE header
        Reader->>Reader: Instantiates Blob([wavBuffer], { type: 'audio/wav' })
        Reader->>UI: Stores in audioBlobCache & resets streaming indicators
        UI->>Audio: Mounts audio & commences playback with full scrubbing controls
    end
```

#### 2. Mitigation of Upstream Socket Timeouts (HTTP 504)
When synthesizing lengthy discourse (e.g. $1,000+$ tokens, equivalent to 10 to 15 minutes of audio), non-streaming requests (`stream: false`) forced upstream models (such as Google Gemini TTS) to complete inference across the entire payload before returning the first byte. Consequently, intermediate reverse proxies, Cloudflare Anycast nodes, and Tencent Cloud EdgeOne exceeded their 20 to 30 second socket idle timeout thresholds, triggering unrecoverable `HTTP 504 Gateway Timeout` crashes.

By transitioning to `stream: true`:
- The upstream model returns the initial audio slice (`speech.audio.delta`) within ~300ms.
- [`edge-functions/api/tts.js`](../edge-functions/api/tts.js) proxies the raw Server-Sent Events stream with `Content-Type: text/event-stream; charset=utf-8`, `X-Accel-Buffering: no`, and `Cache-Control: no-cache, no-transform`.
- Data flows continuously across chunked transfer encoding, eliminating idle socket timeouts while requiring zero memory buffering on the edge.

#### 3. Client-Side Linear Stream Aggregation & Lossless RIFF/WAVE Packaging
Rather than playing chunks incrementally via Web Audio API (which causes jitter on irregular network packets and destroys scrubbability), ZenMux Chat implements client-side linear PCM aggregation:
1. **Incremental Stream Ingestion**: [`js/tts.js`](../js/tts.js) consumes incoming SSE events via `ReadableStreamDefaultReader` and `TextDecoder`.
2. **Delta Extraction**: Each `speech.audio.delta` base64 payload is decoded into a browser-native `Uint8Array`. The audio sample rate is parsed dynamically from `mime_type` (e.g., `rate=24000`).
3. **RIFF/WAVE Container Assembly (`pcmToWav`)**: Upon receiving `[DONE]`, all PCM segments are merged linearly into a contiguous `Uint8Array`. A standard 44-byte RIFF/WAVE descriptor (specifying Linear PCM format code 1, single channel, 24000 Hz, 16-bit depth, and byte length headers) is prepended.
4. **Full Player Feature Retention**: Wrapping the completed stream into a `Blob([wavBuffer], { type: 'audio/wav' })` preserves 100% of HTML5 `<audio>` capabilities:
   - True millisecond timeline seek scrubbing (`slider.value` and `audio.currentTime`).
   - Formatted duration and elapsed time counters (`mm:ss`).
   - Pitch-preserved runtime playback rate scaling (0.75x to 1.5x) without stream re-synthesis.
   - Session-level in-memory caching (`audioBlobCache`), incurring zero token cost on replay.

#### 4. Provider-Specific Voice Rosters & Defensive Normalization Matrix
Upstream model providers strictly partition available voice identifiers. Mismatched voice names (e.g. sending OpenAI's `alloy` to xAI Grok) result in immediate rejection:

| Provider & Model | Canonical Supported Voices | Recommended Default | Behavior on Stale / Foreign Voice |
| :--- | :--- | :--- | :--- |
| **Google**: `google/gemini-3.1-flash-tts-preview` | `Kore`, `Puck`, `Aoede`, `Fenrir`, `Charon` | `Kore` (知性自然女声) | Edge gateway defensively normalizes foreign voices to `Kore` or `Puck` |
| **xAI**: `x-ai/grok-voice-tts-1.0` | `Ara`, `Eve`, `Leo`, `Rex`, `Sal` | `Ara` (亲切温暖女声) | Edge gateway maps `alloy`/`nova` to `Ara`, canonicalizes case |
| **Alibaba**: `qwen/qwen-audio-3.0-tts-plus` | `longanlingxin`, `longanlufeng`, `loongalexanderhubase`, `loongivyhubase` | `longanlingxin` (灵心女声) | Edge gateway maps foreign voices to `longanlingxin` |

- **Defensive Gateway Normalization ([`edge-functions/api/tts.js`](../edge-functions/api/tts.js))**: Intercepts all requests at the Anycast tier. If a client transmits a cross-model or deprecated voice, `MODEL_VOICE_CATALOG` seamlessly remaps it to the target model's canonical default voice, guaranteeing zero HTTP 400 rejections.
- **Dynamic Reactive UI Synchronization ([`js/app.js`](../js/app.js) & [`js/tts.js`](../js/tts.js))**: The Settings modal and audio player drawer dynamically query `getVoicesForModel(modelId)`, rendering only the timbres supported by the active model and self-healing outdated `localStorage` values.
- **Centralized Bilingual Voice Normalization (`getVoiceDisplayName`)**: Both the Settings modal (`#settings-tts-voice`) and the message audio drawer (`.tts-voice-select`) resolve voice titles via `getVoiceDisplayName(v)`. In English locale (`state.lang === 'en'`), option labels dynamically hydrate from `TRANSLATIONS.en.settings` (e.g. `Aoede (Gentle & Elegant Female)`), eliminating untranslated fallback strings.
- **Live Locale Re-rendering & Teardown**: Active audio player drawers subscribe to the `languagechange` custom event, dynamically re-rendering control labels and voice options on live language toggle. Upon drawer dismissal or global audio interruption, event listeners are cleanly unbound via `cleanupTTS()`, preventing memory leaks.
- **Transparent Error Bubbling**: The client SSE parser explicitly inspects `if (event.error)`, immediately surfacing actionable diagnostics rather than swallowing failures.

#### 5. Human-Centric Streaming UX & Micro-Interactions
To provide intuitive feedback without technical jargon (`X段` chunks):
1. **Real-Time Duration Accumulator**: In Linear 16-bit mono PCM audio ($2\text{ bytes per sample}$), duration maps directly to byte volume:
   $$\text{Duration (seconds)} = \left\lfloor \frac{\text{TotalBytes}}{\text{SampleRate} \times 2} \right\rfloor$$
   As chunks stream in, the total duration indicator (`.tts-dur-time`) dynamically advances (`00:00` -> `00:06` -> `00:24` -> `01:10`), presenting the natural length of synthesized speech in real time.
2. **Pulsating Live Status Badge**: The engine badge transitions to an accent pill with a pulsing dot (`<span class="tts-pulse-dot"></span>正在生成…`) during generation, automatically resetting to `云端拟真` upon completion.
3. **Flowing Gradient Shimmer Track**: The progress slider track displays an animated gradient shimmer (`ttsStreamShimmer`) while the stream is active, giving immediate visual confirmation that data is flowing.

#### 6. Local Browser Native Fallback (`BrowserTTSAudioEngine`)
- **SpeechSynthesis GC Keep-Alive**: Maintains a persistent root reference to `activeUtterance` to prevent Chromium and WebKit garbage collection from terminating long audio tasks after ~15 seconds.
- **Zero Cost & Offline Availability**: Fully functional without network connectivity or API key configuration.
- **Curated Voice Sorting**: Automatically prioritizes natural system voices for Chinese and English.

---

## 7. Client-Side Multimodal Engine & Canvas Downsampling

### 7.1 Bypassing Edge Gateway Body Size Limits
Serverless edge runtimes enforce strict payload size limits (e.g. 1MB on EdgeOne free tier). Direct upload of raw camera images (5–15MB) causes HTTP 413 errors.

### 7.2 Canvas 2D Bilinear Resampling Pipeline (`ImageProcessor`)
```mermaid
graph LR
    RawFile["Raw Image File (5-15MB)"] --> HTMLImage["HTML Image Object (decode)"]
    HTMLImage --> AspectCalc["Scale Factor Calculation (Max 1600px)"]
    AspectCalc --> OffscreenCanvas["HTML5 2D Canvas (Bilinear Interpolation)"]
    OffscreenCanvas --> LossyExport["canvas.toDataURL('image/jpeg', 0.82)"]
    LossyExport --> CleanPayload["Compressed Base64 (80-200KB)"]
```

### 7.3 Local File & PDF Extraction (`FileTextExtractor`)
- **Source Code Files (40+ Extensions)**: Read via `FileReader.readAsText()` using standard UTF-8 stream decoding.
- **PDF Extraction**: Ingests PDF.js dynamically; traverses all page objects in parallel via `page.getTextContent()`, concatenating text items with whitespace preservation.
- **Context Isolation Guardrail**: Text attachments are encapsulated within Markdown fences ```` ```filename ... ``` ```` with a 100,000-character safety cutoff.

---

## 8. Edge Gateway & Self-Healing Parameter Pruner (`api/chat.js`)

### 8.1 Parameter Compatibility Matrix
Different upstream model providers reject disparate OpenAI-compatible parameters with HTTP 400 errors:
- OpenAI `o1`/`o3`: Rejects `temperature`, `top_p`, `stream_options`, `presence_penalty`.
- Anthropic Claude 3.5/3.7: Rejects `frequency_penalty`, `presence_penalty`, strict `stream_options`.
- DeepSeek-R1: Requires `reasoning_effort` or custom `reasoning` parameter formats.

---

## 7. Local-First Long-Term Memory & Persona Personalization Subsystem

ZenMux Chat implements an autonomous, local-first long-term memory engine ([`js/memory.js`](../js/memory.js)) designed to provide cross-session episodic memory and user personalization without relying on remote vector databases or third-party cloud trackers.

### 7.1 Data Storage & Bound DAO (`MemoryStore`)
Memories are stored as discrete, atomic fact entities within `LocalStorage` under the key `zm.memory.list`:
```typescript
interface MemoryItem {
  id: string;        // Unique hash identifier, e.g. "mem_mtk3n3x63kvwih"
  content: string;   // Objective, atomic statement of user preference or context
  createdAt: number; // Unix timestamp
  updatedAt: number; // Unix timestamp
}
```
* **Deterministic Bounds**: Capped at `MAX_MEMORY_ITEMS = 100` items (~5–8 KB of text / ~1,500 prompt tokens) to prevent context window exhaustion.
* **Deduplication**: Case-insensitive content matching suppresses redundant additions.

### 7.2 System Prompt Ingestion & Dynamic Compilation
During `buildPayload()` in [`js/chat.js`](../js/chat.js):
1. **Dynamic Temporal Anchor Preamble (`compileTemporalAnchor`)**:
   Automatically prepends a deterministic, real-time client temporal anchor to ground the LLM's chronological reasoning:
   ```text
   [Current Time Context: 2026-09-07 08:22 (Monday / 星期一), Timezone: Asia/Shanghai (UTC+8)]
   ```
2. **User Custom Instructions**: Placed below the temporal anchor if enabled (`state.instructionsEnabled && state.instructions.trim()`).
3. **User Persistent Long-Term Memory**:
   `MemoryStore.compileSystemPrompt()` dynamically serializes all active memory bullet points into a dedicated Markdown block:
   ```markdown
   ## 用户长期记忆库 (User Persistent Long-Term Memory)
   以下是跨会话沉淀的关于用户的持久个人事实、工作技术栈背景与偏好约定：
   - [ID: mem_1] 用户正在基于 Golang 开发名为 gllm 的 AI/LLM 项目。
   - [ID: mem_2] 用户偏好简洁、生产级的代码实现，避免寒暄。
   ```
4. Appends autonomous operational directives instructing the model on when and how to invoke `manage_memory`.

### 7.3 Dual-Trigger Autonomous Memory Engine
The subsystem empowers models with two distinct invocation pathways:
* **Explicit Commands**: Triggered when the user commands "remember that...", "update my preference...", or "forget...".
* **Autonomous Implicit Learning**: Triggered when the model infers enduring technical facts, project architecture, or workflows revealed naturally during dialogue.
* **Proactive Merging**: Superseded facts are updated in-place (`action: "update"`) rather than duplicated.
* **Noise Rejection**: Ephemeral chatter, debugging stack traces, and sensitive tokens are strictly ignored.

### 7.4 Client-Side Autonomous Tool Execution (`manage_memory`)
```json
{
  "name": "manage_memory",
  "description": "Manage persistent long-term memory about the user across conversations. Call this tool autonomously whenever you learn enduring personal facts, technical stacks, project context, workflows, or stylistic preferences from the dialogue, or when the user explicitly instructs you to remember, update, forget, or clear memory items.",
  "parameters": {
    "type": "object",
    "properties": {
      "action": { "type": "string", "enum": ["add", "update", "delete", "clear"] },
      "content": { "type": "string" },
      "memory_id": { "type": "string" }
    },
    "required": ["action"]
  }
}
```
Execution occurs **100% locally on the client**, updating `LocalStorage` and instantly triggering UI re-renders without edge network round-trips.

---

## 8. Parameter Ablation & Resilient Self-Healing Engine

### 8.1 Parameter Sensitivity Matrix
Different foundation models enforce non-standard parameter acceptance schemas:
* **DeepSeek-R1 / V3**: Explicitly rejects `temperature` and `top_p` with HTTP 400 when reasoning is active.
* **Claude 3.7 Sonnet (Thinking Mode)**: Requires omitting `top_p` or enforcing strictly positive integer budgets (`budget_tokens >= 1024`).
* **OpenAI o1 / o3-mini**: Rejects `max_tokens` (requires `max_completion_tokens`).

### 8.2 Autonomous Fallback Protocol
```javascript
if (isReasoningModel(model)) {
  delete payload.temperature;
  delete payload.top_p;
}

let response = await forwardToZenMux(payload);
if (response.status === 400) {
  const rejectedParam = parseRejectedParam(await response.clone().text());
  if (rejectedParam && payload[rejectedParam] !== undefined) {
    delete payload[rejectedParam];
    response = await forwardToZenMux(payload); // Autonomous retry
  }
}
```

---

## 9. Build Environment & EdgeOne Configuration

In [`edgeone.json`](../edgeone.json), the build environment is locked to Node.js 22 LTS:
```json
{
  "buildCommand": "",
  "outputDirectory": ".",
  "nodeVersion": "22.11.0"
}
```

---

## 10. Cryptographic Isolation & Security Architecture

1. **Gate Token Authentication (`X-Access-Token`)**:
   - The client browser only stores a user-configured gate token (`ACCESS_TOKEN`).
   - The Edge Function validates `X-Access-Token === env.ACCESS_TOKEN` in $O(1)$ constant time before dispatching upstream requests.
2. **Encrypted Secret Encapsulation**:
   - `ZENMUX_API_KEY`, `ANYSEARCH_API_KEY`, `FIRECRAWL_API_KEY`, `NEWSAPI_KEY`, and `OPENALEX_API_KEY` reside exclusively within EdgeOne encrypted serverless environment variables.
   - Keys are never transmitted over the wire to the client browser, mitigating MITM and client-side inspection attacks.
3. **Local-First Privacy**:
   - All conversation histories, persistent long-term memories, prompt attachments, and token accounting data are persisted exclusively within the user's browser storage (`IndexedDB` & `LocalStorage`).
   - Zero chat data is stored on cloud databases or edge memory.
4. **Master Exception Boundaries & Secret Sanitization (Zero HTTP 545 Guarantee)**:
   - Every Edge Function endpoint (`api/chat.js`, `api/models.js`, `api/image-stream.js`, and all sub-plugins in `api/plugins/`) and Cloud Function (`api/images.js`) encapsulates the entire request lifecycle within top-level `try / catch (fatalErr)` blocks, guaranteeing clean JSON diagnostic output under all edge network anomalies.
   - All secret environment variables undergo `.trim()` sanitization upon arrival, neutralizing hidden whitespace or carriage returns that would otherwise trigger `TypeError: Invalid character in header content` failures.

---

## 11. Native Image Generation Architecture (Decoupled Edge/Cloud Pipeline & Cache-Aside)

### 11.1 Innate Capability vs. Tool Plugins
Image generation is structurally distinct from LLM function calling plugins:
- Foundation image generation models (such as `openai/gpt-image-2`, FLUX, DALL-E, Google Imagen, Kling) operate on direct protocol endpoints (`POST /api/v1/images/generations` and `POST /api/vertex-ai/v1/publishers/google/models/...:generateContent`).
- Routing image generation through conversational LLM tool calling forces superfluous token charges, inflates latency, and sacrifices access to image-specific controls.
- ZenMux Chat implements **Model-Driven Routing**: selecting a model with `output_modalities: ["image"]` causes the interface to morph dynamically into an Image Creation Studio.

### 11.2 Dynamic Workstation Morphing
- **Chat Mode (Default)**: Topbar exposes reasoning effort, search depth, and context memory. Composer displays attachments, plugin library, and voice input.
- **Image Generation Mode**: Topbar text selects auto-collapse. Composer reveals the Image Control Bar (Aspect Ratio/Size `1024x1024`, `1536x1024`, `1024x1536`, Quality `auto`/`high`/`medium`/`low`, Background `auto`/`transparent`/`opaque`).

### 11.3 Decoupled Edge/Cloud Generation & Streaming Proxy Pipeline
High-fidelity diffusion synthesis demands up to 60 seconds of compute time, whereas binary media delivery demands low-latency, Anycast-routed streaming with zero CORS obstruction. ZenMux Chat resolves this tension via architectural decoupling:

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Browser (UI & Chat Engine)
    participant CF as Cloud Function (POST /api/images)
    participant Upstream as ZenMux / Vertex AI API
    participant EF as Edge Function (GET /api/image-stream)
    participant OSS as Remote Storage / CDN (GCS/OSS/S3)
    participant IDB as Local IndexedDB (ZenMuxChatDB)

    User->>UI: Submit Prompt (e.g. "Cyberpunk Tokyo 2k")
    UI->>UI: Render Skeleton Card with Dynamic Elapsed Timer
    UI->>CF: POST /api/images (SSE Keep-Alive Stream)
    CF->>Upstream: Dispatch Synthesis Request
    loop Every 2.5s
        CF-->>UI: SSE Heartbeat (: keep-alive)
    end
    Upstream-->>CF: Return Generation Result (Remote URL or Base64)
    CF-->>UI: Instant SSE Event "result" with { url: "https://..." }
    Note over UI,CF: Cloud Function does NOT download bytes. Wall clock preserved!
    
    UI->>UI: Render Image Immediately via <img src="url"> (0ms perceived paint)
    UI->>IDB: Save Record { id: "img_...", blob: null, url: "https://..." }

    par Asynchronous Background Cache-Aside
        UI->>EF: GET /api/image-stream?url=https://...
        EF->>OSS: Stream Binary Bytes (Bypass Browser CORS)
        OSS-->>EF: Image Stream (image/png or image/jpeg)
        EF-->>UI: Binary Stream with Access-Control-Allow-Origin: *
        UI->>UI: Convert to Binary Blob
        UI->>IDB: Update Record { id: "img_...", blob: Blob, url: "https://..." }
    end

    opt Historical Thread Reload (Subsequent Session)
        User->>UI: Switch to Conversation Thread
        UI->>IDB: Query ZenMuxDB.getImage(imageId)
        IDB-->>UI: Return Cached Record
        alt Record contains Blob
            UI->>UI: Render URL.createObjectURL(blob) (0ms, Offline-Capable)
        else Blob missing but URL present
            UI->>UI: Render fallback <img src="url">
            UI->>EF: Silent Self-Healing GET /api/image-stream?url=...
            EF-->>UI: Retrieve and re-cache Blob into IndexedDB
        end
    end
```

### 11.4 Zero-Cloud-Footprint Persistence & Immune Local Archival
1. **Zero Remote Storage Incurred**: Generated images, prompt history, and metadata are never uploaded to remote cloud buckets (Tencent COS or AWS S3).
2. **LocalStorage Quota Protection**: Raw binary image payloads are persisted directly into `ZenMuxChatDB` v2 (`images` object store) as structured `Blob` objects, completely eliminating the 5MB `localStorage` ceiling.
3. **Sub-5ms Local Cache Loading**: Re-opening historical conversations retrieves binary Blobs from local IndexedDB and mounts them via `URL.createObjectURL(blob)`, providing instantaneous rendering with zero network egress.
4. **Complete Immunity to Upstream Link Rot**: Remote storage URLs provisioned by diffusion engines often expire within 1 to 24 hours. The asynchronous Edge proxy cache-aside ensures every generated asset is immutably archived within the user's local browser sandbox before remote link invalidation occurs.

---

## 12. EdgeOne KV Access Control & Administration Architecture

ZenMux Chat introduces enterprise-grade access governance backed natively by **Tencent Cloud EdgeOne Key-Value (KV: ZENMUX_CHAT)** storage and client-side administrative tooling (`admin.html`).

### 12.1 Storage Data Model & Namespace Topology
All user identities and authorization credentials are persisted in the `ZENMUX_CHAT` KV namespace without requiring external database dependencies:

| Key Pattern | Value Type | Schema & Description |
|:---|:---|:---|
| `user:<token>` | JSON String | `{ token: string, name: string, status: "active" \| "revoked", createdAt: number }` |
| `users:index` | JSON String | Array of token strings `[ "token1", "token2", ... ]` for O(1) global catalog retrieval |

### 12.2 Security Invariants & Defense in Depth
1. **Constant-Time Timing Attack Defense**: Administration endpoints authenticate incoming `X-Admin-Token` against server environment variable `ADMIN_TOKEN` utilizing `timingSafeEqual()` bitwise XOR logic, preventing side-channel character timing leaks.
2. **Unambiguous Token Generation**: User tokens default to 8-character cryptographic random sequences generated from character alphabet `23456789abcdefghijkmnpqrstuvwxyz`, rigorously omitting visually ambiguous characters (`0`, `O`, `1`, `l`, `I`).
3. **In-Memory V8 Isolate Cache-Aside**: High-frequency edge endpoints (`/api/chat`, `/api/models`, `/api/image-stream`, and plugin gateways) cache valid tokens in worker memory for 60 seconds. This delivers 0ms local verification latencies and safeguards EdgeOne KV read quotas from exhaustion.
4. **Immediate Invalidation Hook**: Any administrative modification (status toggle, name change, token editing, or deletion) immediately purges the isolate cache via `invalidateTokenCache(token)`.

### 12.3 Token Editing & Atomic Key Migration
Administrators can modify a user's display name or rotate/customize their access token directly via `admin.html` and `PATCH /api/admin/users`:
- **Atomic KV Migration**: When `newToken !== token`, the gateway verifies that `newToken` is unassigned (HTTP 409 conflict detection), creates `user:<newToken>`, deletes `user:<oldToken>`, atomically updates `users:index`, and invalidates isolate caches for both keys.
- **Dynamic Character Validation**: Access tokens enforce a 3 to 64 character alphanumeric constraint (`/^[a-zA-Z0-9_\-]+$/`).
- **Modal Editing Workflow**: `admin.html` provides a dedicated dark glassmorphism modal dialog allowing inline editing, random token re-generation, and immediate live synchronization.

---

## 13. SPA Version Update & Stale Client Notification Engine

ZenMux Chat incorporates an event-driven, zero-cache **SPA Version Update & Stale Client Notification Engine** (`js/updater.js`, `version.json`) designed to proactively detect and surface newly published deployments in long-lived client sessions without disrupting in-flight user activity.

### 13.1 Architecture & Lifecycle Topology

```mermaid
sequenceDiagram
    autonumber
    participant Dev as Release Pipeline (scripts/bump.js)
    participant Edge as EdgeOne Pages (Static Storage)
    participant Client as Browser SPA Client (js/updater.js)
    participant User as User Workspace

    Dev->>Edge: Publish Bundle + version.json { version: "2.X.X", buildTime: "..." }
    
    loop Lifecycle Detection
        alt Tab Becomes Active (Page Visibility API)
            Client->>Client: Event 'visibilitychange' (visibilityState === 'visible')
            Client->>Client: Check 5-Minute Throttle Cooldown
        else Active Foreground Timer
            Client->>Client: 30-Minute Interval Check (Paused when tab hidden)
        end
        
        Client->>Edge: Zero-Cache GET /version.json?_t=timestamp (cache: 'no-store')
        Edge-->>Client: 200 OK with latest version metadata
        Client->>Client: Semver Comparison (remoteVer > APP_VERSION)
        
        alt Newer Version Detected
            Client->>Client: reg.update() (Imperative out-of-band Service Worker update trigger)
            alt Active AI Response Streaming (state.busy === true)
                Client->>Client: Queue update into pendingNewVersion (Zero Disruption)
                User->>Client: Model generation finishes (syncSend)
                Client->>Client: flushPendingUpdate()
            end
            
            alt Not Snoozed
                Client->>User: Mount Floating #update-banner + Sidebar Accent Dot
            end
        end
    end

    alt User Chooses "立即更新" (Update Now)
        User->>Client: Click #update-reload-btn
        Client->>Client: window.location.reload() (Rehydrate Client with fresh cache bucket)
    else User Chooses "稍后" (Later)
        User->>Client: Click #update-later-btn or Close [×]
        Client->>Client: Set LS.updateSnoozedUntil = Date.now() + 2 hours
        Client->>User: Dismiss #update-banner (Silenced for 2 hours)
    end
```

### 13.2 Core Engineering Invariants
1. **Zero Serverless Invocation Overhead**: `version.json` is a lightweight static vector (~70 bytes) hosted directly on EdgeOne Pages, bypassing serverless edge compute quotas and avoiding cold start execution latency.
2. **Deterministic Cache Invalidation**: The client pairs `cache: 'no-store'` and `Cache-Control: no-cache, no-store, must-revalidate` request headers with an epoch millisecond cache-busting query parameter (`?_t=${Date.now()}`), defeating all browser, service worker, and intermediary CDN edge caches.
3. **Hardware & Battery Conservation**: Periodic polling timers automatically detach when the tab is backgrounded (`visibilityState === 'hidden'`) and re-attach upon return, protecting mobile batteries from resource exhaustion.
4. **Active Task Safety Gate**: Updates never interrupt active token generation or tool invocation loops (`state.busy`). Notifications are safely enqueued until generation concludes.
5. **Two-Tier Service Worker Coordination**: Detecting a newer release immediately triggers `reg.update()`. This commands the browser's Service Worker engine to fetch `/sw.js` out-of-band and pre-cache the new shell assets ahead of time, ensuring that when the user clicks "立即更新", the activation and cache hydration are instantaneous.

### 13.3 Local & Production Verification Protocol

Testing client-side version updates locally requires accounting for the separation between the local static file server (`python3 -m http.server`) and the zero-leakage security gate:

#### Protocol A: Local Environment Simulation (`npm run dev`)
1. **Initialize Local Server**:
   ```bash
   npm run dev
   ```
   *(Starts static server on `http://localhost:8088/`)*
2. **Access the Application**:
   Navigate to `http://localhost:8088/`.
3. **Bypass the Security Gate Locally**:
   Because `http.server` does not execute `/api/models` edge functions, the app remains in the authentication gate (`body.is-gated`, `#gate`). To unhide the workspace in your browser console, execute:
   ```javascript
   document.body.classList.remove('is-gated');
   document.getElementById('gate').classList.add('hide');
   // or invoke the built-in helper:
   import('./js/app.js').then(m => m.hideGate());
   ```
4. **Simulate a Version Release**:
   In your terminal, bump the local version descriptor:
   ```bash
   node scripts/bump.js 2.18.0
   ```
5. **Trigger Verification**:
   - **Via Tab Switch**: Switch to another tab for 2 seconds and switch back to trigger `visibilitychange`.
   - **Via Console**: Force immediate bypass of the 5-minute throttle:
     ```javascript
     import('./js/updater.js').then(m => m.checkVersionForUpdate(true));
     ```
6. **Verify UI Behavior**:
   - Confirm `#update-banner` slides down with concentric pulsing ring animations.
   - Confirm sidebar `.app-version-badge` receives the accent dot (`.has-update`).
   - Test "稍后" (verifies 2-hour snooze timestamp in `localStorage`).
   - Test "立即更新" (verifies client reload).

#### Protocol B: Headless Unit & State Machine Regression Suite
Execute the automated simulation runner in terminal:
```bash
node scratch/test_updater.js
```
Validates semver comparisons, 5-minute cooldown enforcement, 2-hour snooze lifecycles, and in-flight token streaming deferral.

---

## 14. Zero-Build Frontend Architecture & Edge Computing CSS Topology

### 14.1 The "No-Build" Architectural Doctrine
ZenMux Chat deliberately eschews heavy frontend build toolchains (e.g., Webpack, Vite, PostCSS, Sass, Tailwind CLI) in favor of **native W3C web standards (HTML5, ES Modules, Vanilla CSS)**. The application runtime relies entirely on browser-native primitives and edge CDN static delivery.

This architectural decision is grounded in the modern capabilities of evergreen browser engines:
1. **Native CSS Custom Properties (`var(--token)`)**: Provide zero-recompile runtime theming (Dark $\leftrightarrow$ Light modes) without preprocessor compilation.
2. **Native CSS Nesting (`&`)**: Standardized across Blink, WebKit, and Gecko since 2023, eliminating the necessity for Sass/Less preprocessors.
3. **Native CSS Cascade Layers (`@layer`)**: Provides explicit specificity orchestration without BEM naming gymnastics.
4. **Native Container Queries (`@container`)**: Enables modular, component-driven responsive design independent of global viewport dimensions.
5. **Relational Pseudo-Classes (`:has()`, `:is()`, `:where()`)**: Enables expressive state-driven selector logic natively.

### 14.2 Physical Transport & Compression Economics at the Edge
A critical question in single-page application design is whether a monolithic stylesheet (~2,000 lines / ~70 KB raw) constitutes a performance bottleneck on edge infrastructure. Empirical analysis demonstrates that it represents an elite-tier performance profile:

```
[Raw styles.css: ~70 KB]
       │
       ▼ (Edge CDN Brotli Compression)
[Transfer Payload: ~11.3 KB]
       │
       ▼ (Standard TCP Initial Congestion Window: initcwnd = 14.6 KB)
[Single Round-Trip Flight (1 RTT) ── Sub-20ms Global Edge Delivery]
```

* **The TCP `initcwnd` Invariant**: Linux kernels and global CDN edge nodes (including Tencent Cloud EdgeOne Anycast PoPs) configure the initial TCP congestion window (`initcwnd`) to 10 segments ($\approx 14.6\text{ KB}$). Because `styles.css` compresses under Brotli to **~11.3 KB**, the entire stylesheet arrives in a **single round-trip burst (1 RTT)** without incurring TCP slow-start round-trips.
* **CSSOM Construction Latency**: Modern rendering engines compile a 70 KB stylesheet into the CSS Object Model (CSSOM) in **under 2 milliseconds** on modern hardware, eliminating any perceptible layout or rendering jank.
* **Edge Cache Saturation**: Delivered with content hash / version query caching via EdgeOne Anycast nodes, achieving near 100% cache hit ratios for repeat visits.

### 14.3 Comparative Paradigm Matrix in Serverless Edge Contexts

| Architectural Dimension | Zero-Build Vanilla (ZenMux Chat) | Utility-First (Tailwind CSS v4 + Vite) | Component-Scoped (CSS Modules / Svelte) | Runtime CSS-in-JS (Emotion / Styled-Components) |
| :--- | :--- | :--- | :--- | :--- |
| **Build Dependency** | **Zero (Direct static serving)** | Required (Node.js compiler in CI/CD) | Required (Bundler pipeline) | Required + Runtime JS parser |
| **Supply-Chain Risk** | **Zero npm vulnerabilities** | High (Transitive devDependencies) | High | Critical |
| **Edge Cache Hit Ratio**| **Maximum (Single immutable asset)**| Maximum | High | Suboptimal (Hydration overhead) |
| **Wire Transfer Size** | **~11.3 KB (Brotli)** | $\approx 8\text{--}14\text{ KB}$ | $\approx 15\text{--}25\text{ KB}$ | $\approx 35\text{--}60\text{ KB}$ + Runtime JS |
| **Developer Feedback** | **Instantaneous (0ms compile/reload)** | Fast ($\approx 50\text{--}200\text{ms}$ HMR) | Fast | Slow |
| **Maintenance Horizon** | **Decade-scale (Web standards)** | Churn tied to framework releases | Churn tied to bundler versions | Deprecated across modern React/SSR |

### 14.5 Production Compilation & Hermetic Edge Packaging Pipeline

To harmonize developer velocity with production security and edge distribution efficiency, ZenMux Chat implements a **dual-tier delivery topology**:

```
[Local Development]
  Browser ──(Native ESM / Raw CSS)──► python3 -m http.server (Instant 0ms Feedback)

[EdgeOne Production Deployment]
  Git Push ──► EdgeOne Build Container (Node.js 22)
                     │
                     ├─► npm install (esbuild compiler)
                     ├─► npm run build (scripts/build.js: ~80ms)
                     │     ├── Bundles & Minifies JS ──► dist/js/app.js (140 KB single bundle)
                     │     ├── Bundles & Minifies Admin ► dist/js/admin.js (9.7 KB)
                     │     ├── Minifies Stylesheets   ──► dist/styles.css (56.7 KB)
                     │     └── Copies Static HTML/Meta──► dist/{index,admin}.html, version.json
                     │
                     ▼
  EdgeOne Distributes dist/ ──► Anycast Edge PoPs (Zero Root File Leakage)
  EdgeOne Isolates /api/*  ──► Serverless V8 Edge Workers (edge-functions/)
```

1. **Security & Surface Minimization**:
   - Only compiled artifacts in `dist/` are published to the edge CDN.
   - Internal project files (`package.json`, `package-lock.json`, `.gitignore`, `scripts/`, `README.md`, `design/`, `AGENTS.md`) are hermetically excluded from public web requests.
2. **Elimination of Module Request Waterfalls**:
   - In production, the 12 modular JavaScript components are collapsed by `esbuild` into a single, treeshaken, minified ES module (`dist/js/app.js`), reducing initial round-trip latency from $N$ parallel HTTP requests to a single streaming request.
3. **Sub-100ms Deterministic Build**:
   - Powered by `esbuild`'s native Go engine, full end-to-end bundling, CSS minification, and asset synthesis execute in under 100 milliseconds.

### 14.6 The 4-Stage `esbuild` Compilation & Obfuscation Engine

The production packaging pipeline relies on `esbuild` configured with `--bundle --minify --format=esm --target=es2020`. It transforms the modular development codebase into unified, tamper-resistant edge artifacts through four deterministic compilation stages:

```mermaid
flowchart TD
    A[Entry Point: js/app.js] --> B[1. Recursive AST Parsing & Import Traversal]
    B --> C[Discovers all 11 ESM Dependencies]
    C --> D[2. Scope Hoisting & Module Flattening]
    D --> E[Collapses modules into single lexical scope]
    E --> F[3. Tree-Shaking & Dead Code Elimination]
    F --> G[Prunes unreferenced exports and branches]
    G --> H[4. Identifier Mangling & Minification]
    H --> I[Obfuscates internal nomenclature & strips comments]
    I --> J[Edge Distribution: dist/js/app.js]
```

#### 1. Recursive AST Parsing & Dependency Graph Resolution
The compiler parses the root entry points (`js/app.js` and `js/admin.js`) into an Abstract Syntax Tree (AST). It recursively traverses all nested `import` statements across the module tree:
* `app.js` imports `state.js`, `db.js`, `theme.js`, `memory.js`, `ui.js`, `attachments.js`, `chat.js`, `plugins.js`, and `updater.js`.
* `chat.js` imports `markdown.js`.
* `ui.js` imports `tts.js` and `markdown.js`.
Every module in the directed acyclic graph (DAG) is discovered and ingested into the compilation context without requiring manual asset manifests.

#### 2. ESM Scope Hoisting & Module Flattening (Bundling)
Unlike legacy module bundlers that wrap each file in function closures or synthetic `require()` runtimes, `esbuild` performs ESM Scope Hoisting:
* All 11 client modules are merged into a single continuous file.
* Cross-module imports and exports are linked directly at compile time.
* Colliding local variable identifiers across different files are safely alpha-renamed by the compiler to preserve strict lexical scoping without runtime wrapper overhead.

#### 3. Aggressive Tree-Shaking (Dead Code Elimination)
`esbuild` performs static branch analysis to detect exports that are declared but never invoked by the application:
* Unreferenced utility methods, deprecated helper symbols, and dead code branches are excised entirely from the generated AST.
* The resulting bundle contains strictly the code paths reachable from the application entrypoint.

#### 4. Identifier Mangling & Minification (Obfuscation & Surface Hardening)
When `minify: true` is engaged in `scripts/build.js`:
* **Lexical Mangling (Obfuscation)**: Descriptive internal symbols (e.g., `executeAssistantStream`, `compileTemporalAnchor`, `currentAttachments`) are systematically renamed to concise, non-semantic identifiers (e.g., `en`, `t`, `r`). This obfuscates internal algorithmic mechanics and raises reverse-engineering friction.
* **Whitespace & Comment Annihilation**: All architecture annotations, developer commentary, indentation, and newlines are purged.
* **Syntax Optimization**: Literals and conditionals are folded into minimal byte sequences (e.g., `true` $\rightarrow$ `!0`, `false` $\rightarrow$ `!1`).

#### 5. Architectural Comparison: Raw Root Serving vs. Hermetic `dist/` Distribution

| Metric / Dimension | Raw Root Serving (`.` Directory) | Hermetic Edge Bundle (`dist/` Pipeline) | Systemic Impact |
| :--- | :--- | :--- | :--- |
| **HTTP Boot Round Trips** | 12 distinct modular network fetches | **1 single streaming request** | Eliminates high-RTT mobile network waterfall delays |
| **Source Exposure** | Plaintext source code exposed to inspection | **Obfuscated, mangled, minified bundle** | Protects internal logic and architectural design |
| **Attack Surface** | `package.json`, `scripts/`, `.gitignore` leaked | **Excluded completely from Edge CDN** | Prevents automated dependency and script reconnaissance |
| **Build Duration** | Zero | **~88ms (Go-native compiler)** | Negligible CI/CD latency during Git push |
| **Developer Velocity**| Instant local refresh via ESM (`npm run dev`) | Instant local refresh via ESM (`npm run dev`) | Uncompromised developer experience in local environments |

## 15. Progressive Web App (PWA) & Service Worker Cache Eviction Engine

ZenChat implements a production-grade Progressive Web App (PWA) architecture (`sw.js`, `manifest.webmanifest`, multi-density iconography) designed to deliver native-app ergonomics, offline app-shell caching, and deterministic cache invalidation across desktop and mobile platforms (iOS Safari, Android Chrome, and native Capacitor runtimes).

### 15.1 Architectural Objectives & Specification
1. **Unexpirable Client Distribution**: Standalone PWA installation ("Add to Home Screen") delivers an unexpirable, zero-cost delivery channel on iOS and Android without Apple App Store review cycles, TestFlight expiration ceilings, or proprietary signing keys.
2. **Offline App-Shell Resilience**: The core application shell (`/`, `/index.html`, `/styles.css`, `/js/app.js`, `/manifest.webmanifest`, icons) is pre-cached during worker installation, guaranteeing sub-second boot times and immediate UI interactivity regardless of cellular network quality.
3. **Strict Network Exclusion for Dynamic LLM Streaming**: Chunked Server-Sent Events (SSE) from `/api/chat`, `/api/models`, and image generation streams are strictly exempted from Service Worker caching to preserve real-time streaming token delivery without buffering artifacts.

### 15.2 The Two-Tier Watchdog & Out-of-Band Update Pipeline

Because ZenChat operates as a Single Page Application (SPA), users frequently maintain persistent, multi-hour sessions without triggering traditional document navigation events. Relying solely on default browser Service Worker update heuristics (which primarily execute on navigation or after a 24-hour temporal ceiling) introduces critical version stagnation.

ZenChat resolves this through an interconnected **Two-Tier Watchdog**:

1. **Tier 1: Periodic Release Metadata Polling (`/version.json`)**: An out-of-band JSON manifest containing `{"version": "2.21.9"}` is fetched every 5 minutes (and immediately upon browser tab refocus). The fetch explicitly sets `cache: 'no-store'`, circumventing all intermediate CDN and browser caches. If `remoteVersion > APP_VERSION`, an update sequence is scheduled.
2. **Tier 2: Imperative Service Worker Registration Update (`reg.update()`)**: Upon detecting a version discrepancy (or upon user invocation via Settings), the client triggers `navigator.serviceWorker.getRegistration().then(reg => reg.update())`. Configured with `updateViaCache: 'none'`, this bypasses HTTP caching and checks for byte-level modifications in `/sw.js`.

```mermaid
sequenceDiagram
    autonumber
    actor User as User / PWA Client
    participant UI as UI View / Settings Modal
    participant Updater as js/updater.js (triggerAppReload)
    participant SW_Active as Active Worker (v2.21.8)
    participant SW_New as Installing Worker (v2.21.9)
    participant Edge as EdgeOne Origin Server
    participant Cache as Window CacheStorage

    Note over User,Edge: Normal Operation: User is conversing
    Updater->>Edge: Polls /version.json (Bypasses SW_Active cache via network-only rule)
    Edge-->>Updater: Returns {"version": "2.21.9"} (Discrepancy: 2.21.9 > 2.21.8)
    
    Updater->>UI: Displays Floating HUD Banner & Updates Settings Version Card
    
    User->>UI: Clicks "Restart to Update" / "立即重启更新"
    UI->>Updater: Invokes triggerAppReload()
    
    Note over Updater: Step 1: UI Feedback Lock (Spinner, "Applying update...")
    Updater->>Updater: Locks UI triggers, displays loading state
    
    Note over Updater,SW_New: Step 2: Lifecycle Synchronization & Race Resolution
    alt SW_New is in 'waiting' state
        Updater->>SW_New: postMessage({ type: 'SKIP_WAITING' })
    else SW_New is in 'installing' state
        Updater->>SW_New: Attaches statechange listener (awaits 'installed' / 'activated')
        SW_New-->>Updater: Fires statechange -> 'installed'
        Updater->>SW_New: postMessage({ type: 'SKIP_WAITING' })
    else No worker queued yet
        Updater->>SW_Active: reg.update() -> triggers out-of-band fetch of sw.js
        SW_Active->>Edge: GET /sw.js (Byte diff in CACHE_NAME triggers install)
        Edge-->>SW_New: Spawns new worker, pre-caches PRECACHE_ASSETS
        Updater->>SW_New: Awaits installation (with 3000ms safety timeout)
    end

    Note over SW_New: SW_New activates and executes self.clients.claim()
    
    Note over Updater,Cache: Step 3: Proactive Window-Level Cache Purge
    Updater->>Cache: Enumerates caches.keys()
    Updater->>Cache: Deletes legacy 'zenchat-shell-*' (retaining zenchat-onnx-*)
    
    Note over Updater,User: Step 4: Atomic Document Reload
    Updater->>User: Settling delay (120ms) -> window.location.reload()
    SW_New-->>User: Delivers fresh application shell from 'zenchat-shell-v2.21.9'
```

### 15.3 Deterministic Service Worker Lifecycle Synchronization & Race Resolution

In previous iterations, standard PWA implementations suffered from a well-documented browser race condition: when a user clicks an update button while a newly discovered Service Worker is still in the `installing` phase (downloading `PRECACHE_ASSETS`), executing `window.location.reload()` prematurely causes the browser to reload against the *currently active (old)* worker. Because the new worker has not completed installation, the browser continues intercepting fetch requests from the old cache bucket, creating the illusion of a stalled or non-functional update.

ZenChat completely resolves this through `triggerAppReload()` in [`js/updater.js`](../js/updater.js):

1. **State Machine Awareness**: The updater queries `navigator.serviceWorker.getRegistration()`. If `reg.waiting` is populated, it immediately dispatches `{ type: 'SKIP_WAITING' }`. If `reg.installing` is active, it attaches an asynchronous `statechange` event listener:
   ```javascript
   await new Promise((resolve) => {
     const worker = reg.installing;
     if (!worker) return resolve();
     const timer = setTimeout(resolve, 3000); // 3-second fail-safe watchdog
     worker.addEventListener('statechange', () => {
       if (worker.state === 'installed' || worker.state === 'activated') {
         if (worker.state === 'installed' && reg.waiting) {
           reg.waiting.postMessage({ type: 'SKIP_WAITING' });
         }
         clearTimeout(timer);
         resolve();
       }
     });
   });
   ```
2. **Dual-Channel Activation Signal**: `sw.js` listens directly to `message` events, ensuring that whether activation is initiated by the worker's own `install` completion or commanded imperatively by the client page, `self.skipWaiting()` executes deterministically.
3. **Proactive Window-Level Cache Eviction**: Before the reload executes, `triggerAppReload()` accesses `window.caches` directly, interrogating all cache keys and purging obsolete `zenchat-shell-*` buckets in the client context. This eliminates any possibility of stale HTML/JS delivery during reload transitions.
4. **Selective Neural Weight Cache Preservation**: Crucially, both the worker-side activation eviction (`sw.js`) and the client-side updater purge (`js/updater.js`) explicitly exempt cache keys prefixed with `zenchat-onnx-`:
   ```javascript
   cacheNames.filter(name => name !== CACHE_NAME && !name.startsWith('zenchat-onnx-')).map(name => caches.delete(name));
   ```
   This ensures that the **2.2MB Silero ONNX WebAssembly neural weights** stored in `zenchat-onnx-vad-v1` are permanently retained across application shell upgrades, sparing mobile users repetitive bandwidth consumption.

### 15.4 Atomic Cache Invalidation & Single Source of Truth (SSOT)

To eliminate cache skew and human oversight, `CACHE_NAME` in `sw.js` is coupled directly to `package.json` through `scripts/bump.js`:

1. **The Invalidation Catalyst**: `const CACHE_NAME = 'zenchat-shell-v' + APP_VERSION`. Every release executed via `npm run bump patch|minor|major` atomically updates `CACHE_NAME` in `sw.js` and `APP_VERSION` in `js/state.js`.
2. **Byte-for-Byte Discrepancy**: When the browser requests `/sw.js`, the modified `CACHE_NAME` string produces a byte diff against the active worker, precipitating the `install` phase.
3. **Atomic Bucket Purging**: During the `activate` event, the worker evaluates `caches.keys()`. Any bucket whose identifier does not strictly equal `CACHE_NAME` (and is not an exempt ONNX bucket) is purged via `Promise.all()`.
4. **Instant Client Seizure**: Calling `self.clients.claim()` during activation enables the newly activated worker to immediately govern all open browser tabs and clients without requiring a browser restart.

### 15.5 Request Interception Invariants

| Route Pattern | Strategy | Architectural Justification |
| :--- | :--- | :--- |
| `/api/*` | **Strict Network-Only** | Real-time LLM inference, SSE token streams, ASR/TTS audio gateways, and EdgeOne KV auth must never be cached. |
| `/version.json` | **Strict Network-Only** | Release metadata polling requires sub-second freshness to alert clients of newly published builds. |
| App Shell (`/`, `index.html`, `js/app.js`, `styles.css`) | **Stale-While-Revalidate (SWR)** | Instant visual hydration from Cache Storage, with background revalidation and cache updating. |
| Media Icons (`favicon.ico`, `icon-*.png`, manifest) | **Pre-cached & SWR** | Static brand assets cached permanently within the active version bucket. |
| Neural Model (`/models/silero_vad.onnx`) | **Dedicated Cache Bucket** | Stored in `zenchat-onnx-vad-v1` with indefinite cache TTL, bypassed during routine shell evictions. |

---

## 16. Native Android Architecture, Build Engineering & Device Deployment

ZenChat features a first-class native Android application client powered by **Capacitor 8**, wrapping the zero-build web application into an optimized native runtime with custom branding, hardware acceleration, Android 12+ splash transitions, and dual-track deployment (Local Debug vs. Production Signed CI/CD).

```mermaid
graph LR
    subgraph LocalDev ["Local Development Loop"]
        WebSrc["Web Sources & Dist"] -->|npx cap sync android| CapBridge["Capacitor Android Assets"]
        CapBridge -->|./gradlew assembleDebug| DebugAPK["ZenChat-vX.Y.Z-debug.apk"]
        DebugAPK -->|adb install -r| Phone["Connected Android Device (USB / Wi-Fi)"]
        Phone -->|chrome://inspect| ChromeDev["Chrome DevTools Runtime Inspection"]
    end

    subgraph CICD ["GitHub Actions Production Pipeline (Tag v*)"]
        GHSecrets["Repository Secrets (ANDROID_KEYSTORE_*)"] -->|Base64 Decode| Keystore["release.keystore"]
        CapBridgeCI["Capacitor Android Engine"] -->|./gradlew assembleRelease| ReleaseAPK["ZenChat-vX.Y.Z.apk (Signed)"]
        Keystore --> ReleaseAPK
        ReleaseAPK -->|softprops/action-gh-release| GHRelease["GitHub Releases (One-Click Download)"]
    end
```

### 16.1 Package Identity & Visual Design System
- **Application ID / Package**: `cc.cd.zenchat`
- **Application Label**: `ZenChat`
- **Iconography System**:
  - Pure white background (`#FFFFFF`) with centered Zen stone motif scaled to `56%` height ratio.
  - Leaves ample negative space ($\sim 22\%$ vertical margin, $\sim 26\%$ horizontal clearance) conforming to Google Material keyline diameter standards.
  - Multi-density mipmap coverage across `mipmap-mdpi` (48px) through `mipmap-xxxhdpi` (192px), generating both 22% squircle (`ic_launcher.png`) and circular (`ic_launcher_round.png`) masks.
  - Adaptive icon foreground (`ic_launcher_foreground.png`) calibrated to the 72dp safe inner viewport of the 108dp canvas.
- **Splash Screen System**:
  - Modern Android 12+ API 31+ Splash: `Theme.SplashScreen` configured in `styles.xml` with `windowSplashScreenBackground: #FFFFFF` and transparent `splash_icon.png` scaled to the 160dp safe circle within the 288dp canvas.
  - Legacy Fullscreen Fallback (`drawable-port-*`, `drawable-land-*`): Pure white canvas (`#FFFFFF`) featuring the centered brand motif without typographic clutter.

### 16.2 Local Development Build & ADB Device Testing Protocol

#### A. Local Build Execution
```bash
# Build web bundle, sync native capacitor assets, and compile debug APK
npm run build:apk
```
This executes:
1. `npm run build`: Minifies JavaScript and styles into `dist/`.
2. `npx cap sync android`: Copies web assets to `android/app/src/main/assets/public/` and updates Capacitor plugins.
3. `./gradlew assembleDebug`: Compiles the binary to `android/app/build/outputs/apk/debug/ZenChat-vX.Y.Z-debug.apk`.

#### B. ADB Physical & Wireless Device Testing Protocol
```bash
# 1. Connect physical device via Wireless Debugging (Settings > Developer options > Wireless debugging)
adb pair <device_ip>:<pair_port> <pair_code>
adb connect <device_ip>:<connect_port>

# 2. Verify device authorization
adb devices
# Output: <device_serial>   device

# 3. Stream install APK directly to device
npm run install:apk
# Or manually: adb install -r android/app/build/outputs/apk/debug/*.apk

# 4. Instant application launch via Android Intent Manager
adb shell am start -n cc.cd.zenchat/.MainActivity

# 5. Combined build, install, and launch shortcut
npm run run:android

# 6. Real-time diagnostics & Logcat monitoring
adb logcat -s Capacitor/Console:V Chromium:V

# 7. Screen capture verification
adb shell screencap -p /sdcard/screen.png && adb pull /sdcard/screen.png scratch/
```

### 16.3 Production Release Build & Cryptographic Signing Architecture

#### A. The Release Binary Specification
Unlike debug builds (which use Google's development keystore and possess `android:debuggable="true"`), production release builds are strictly hardened:
- **Output File Naming**: Formatted cleanly as **`ZenChat-vX.Y.Z.apk`** (e.g. `ZenChat-v2.19.9.apk`), avoiding superfluous `-release` suffixes.
- **Security Hardening**: `android:debuggable="false"` prevents runtime memory inspection, script tampering, or unauthorized DevTools attachment.
- **Cryptographic Signature**: Signed with a dedicated RSA 2048-bit PKCS12 production certificate via Android APK Signature Scheme v2.

#### B. Keystore Generation
The repository provides an automated keystore generator:
```bash
./scripts/generate-keystore.sh
```
This utility:
1. Invokes JDK `keytool` to generate `android/app/release.keystore` (2048-bit RSA, 10,000 days validity).
2. The keystore is permanently excluded from version control via `.gitignore`.
3. Encodes the keystore into Base64 and outputs the exact GitHub Secrets required.

#### C. GitHub Repository Secrets Matrix
Configure under **Repository Settings > Secrets and variables > Actions**:

| Secret Name | Type | Description |
| :--- | :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | String (Base64) | Base64 representation of `release.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Passphrase | Master password for the keystore |
| `ANDROID_KEY_ALIAS` | String | Key alias (default: `zenchat`) |
| `ANDROID_KEY_PASSWORD` | Passphrase | Private key password |

#### D. Gradle Dynamic Signing Configuration (`android/app/build.gradle`)
```groovy
signingConfigs {
    release {
        def keystorePath = System.getenv("ANDROID_KEYSTORE_FILE") ?: "release.keystore"
        def keystoreFile = file(keystorePath)
        if (keystoreFile.exists() && System.getenv("ANDROID_KEYSTORE_PASSWORD")) {
            storeFile keystoreFile
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS") ?: "zenchat"
            keyPassword System.getenv("ANDROID_KEY_PASSWORD") ?: System.getenv("ANDROID_KEYSTORE_PASSWORD")
        }
    }
}
buildTypes {
    release {
        minifyEnabled false
        proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'
        if (signingConfigs.release.storeFile != null) {
            signingConfig signingConfigs.release
        }
    }
}
applicationVariants.all { variant ->
    variant.outputs.all { output ->
        if (variant.buildType.name == "release") {
            outputFileName = "ZenChat-v${variant.versionName}.apk"
        } else {
            outputFileName = "ZenChat-v${variant.versionName}-${variant.buildType.name}.apk"
        }
    }
}
```

### 16.4 GitHub Actions Continuous Deployment Pipeline (`.github/workflows/build-apk.yml`)

The CI/CD pipeline triggers automatically on release tag pushes (`v*`) or manual execution:

```bash
# Publishing an atomic production release:
npm run bump patch
git push origin main
git tag v2.19.10
git push origin v2.19.10
```

**Automated Workflow Operations**:
1. **Runner Environment**: Spawns an `ubuntu-latest` runner with JDK 21 (Temurin) and Node.js 22.
2. **Web & Capacitor Assembly**: Executes `npm ci`, `npm run build`, and `npx cap sync android`.
3. **Secret Hydration**: Decodes `secrets.ANDROID_KEYSTORE_BASE64` into `android/app/release.keystore`.
4. **Compilation & Signing**: Runs `cd android && ./gradlew assembleRelease` with `ANDROID_*` environment variables, producing `ZenChat-vX.Y.Z.apk`.
5. **Artifact Retention**: Archives the signed APK using `actions/upload-artifact@v4`.
6. **Release Publication**: Automatically creates an official GitHub Release and attaches `ZenChat-vX.Y.Z.apk` via `softprops/action-gh-release@v2`.

---

## 17. Zero-Reload Bilingual Internationalization (i18n) Subsystem & Tool Invariance Architecture

ZenChat incorporates an ultra-lean, zero-dependency, reactive internationalization (i18n) engine ([`js/i18n.js`](../js/i18n.js)). It enables instantaneous runtime bilingual translation between Simplified Chinese (`zh-CN`) and English (`en-US`) without requiring document reloads or session interruption, while strictly maintaining the programmatic invariance of LLM function calling schemas.

### 17.1 Architectural Dogma & Performance Foundations

1. **Zero External Dependencies**: Unlike conventional web applications burdened by heavy external libraries (such as `i18next` or `vue-i18n`), the engine is contained entirely within a single, high-performance ES module possessing a sub-10KB uncompressed footprint.
2. **Zero-Reload In-Place Mutation**: Switching language modifies DOM text nodes, placeholders, accessibility labels, and tooltips in situ via high-speed micro-mutations. This preserves active user input in textareas, open modal contexts, active audio recording states, and real-time Server-Sent Event (SSE) streaming tokens.
3. **Locale Sniffing & Persistence Lifecycle**:
   - On initial application boot, `initI18n()` inspects `localStorage.getItem('zm.lang')`.
   - If unconfigured, it sniffs `navigator.language` (defaulting to `zh` if prefixed with `zh`, otherwise falling back to `en`).
   - Updates `document.documentElement.setAttribute('lang', target === 'zh' ? 'zh-CN' : 'en')` to ensure proper typography, hyphenation, and browser accessibility screen reader pronunciation.
   - Persists user selections to `localStorage` under key `zm.lang`.

### 17.2 Declarative DOM Hydration Engine (`applyTranslations`)

The frontend leverages a declarative data-attribute binding scheme, enabling static markup in `index.html` or modal templates to self-hydrate without imperative JavaScript boilerplate:

| Directive Attribute | Target DOM Property | Resolution Semantics |
| :--- | :--- | :--- |
| `data-i18n="path.to.key"` | `node.textContent` | Resolves nested dot-notation paths against `TRANSLATIONS[lang]`. Invariant: does not overwrite if key is unresolvable. |
| `data-i18n-placeholder="path.to.key"` | `node.placeholder` | Injects localized placeholders into `<input>` and `<textarea>` elements. |
| `data-i18n-title="path.to.key"` | `node.title` | Hydrates browser native tooltips for action icons and buttons. |
| `data-i18n-aria="path.to.key"` | `node.setAttribute('aria-label')` | Injects accessible screen reader labels conforming to W3C ARIA standards. |
| `data-i18n-label="path.to.key"` | `node.label` | Updates `<optgroup>` and `<option>` groupings in native dropdown selectors. |
| `data-i18n-alt="path.to.key"` | `node.alt` | Updates alternative text descriptions on `<img>` elements. |

#### Parameter Interpolation Engine

The lookup function `t(path, params)` performs fast regex substitution (`/\{(\w+)\}/g`):

```javascript
export function t(path, params) {
  const val = resolveKeyPath(TRANSLATIONS[state.lang], path) || resolveKeyPath(TRANSLATIONS.zh, path);
  if (typeof val !== 'string') return path;
  if (params && typeof params === 'object') {
    return val.replace(/\{(\w+)\}/g, (match, key) => (params[key] !== undefined ? params[key] : match));
  }
  return val;
}
```

If an interpolation token is missing from the params payload, the unrendered `{key}` placeholder is gracefully retained to prevent string corruption.

### 17.3 Reactive Component Lifecycle & The `languagechange` Event Bus

While static elements hydrate declaratively via `applyTranslations()`, dynamically generated or stateful components require explicit re-rendering.

When `setLanguage(lang)` is invoked:
1. `state.lang` is atomically updated and persisted.
2. `document.documentElement` attributes are aligned.
3. `applyTranslations(document)` executes across all declarative elements.
4. A global custom event is dispatched on `window`:
   ```javascript
   window.dispatchEvent(new CustomEvent('languagechange', { detail: { lang: target } }));
   ```
5. Discrete subsystems subscribe to this event bus to execute surgical re-renders:
   - **Model Selector Dropdown**: Group headings (*Image Generation*, *Other*) and capability badges (*Vision*, *Reasoning*, *Free*, *Image*) are rebuilt.
   - **Settings Modal**: Section tabs, model configuration cards, ASR/TTS engine descriptions, and version check buttons re-render with localized typography.
   - **TTS & Voice Selection Engine**: Triggers `cleanupTTS()` to deallocate active audio pipelines, re-queries available system and edge voices, and normalizes display names via `getVoiceDisplayName()` (e.g. mapping `Aoede` to `Aoede (温和优雅女声)` in Chinese vs. `Aoede (Gentle & Elegant Female)` in English).
   - **Acoustic HUD Island**: Dynamic status indicators (*Release to send, slide up to cancel* vs. *松开发送，上滑取消*) adjust instantly.

### 17.4 LLM Tool Contract Invariance (Strict 100% English Schemas)

A foundational architectural dogma of ZenChat is the **absolute separation of presentation localization from LLM tool contracts**.

```mermaid
graph TD
    subgraph UI_Presentation ["Presentation Layer (Dynamic Localization)"]
        UserLang{"Active Locale (state.lang)"}
        ZH_CoT["> ✦ 已联网检索：'query'"]
        EN_CoT["> ✦ Web Search: 'query'"]
        ZH_Sources["参考来源 (3 个网页)"]
        EN_Sources["Sources (3 web pages)"]
    end

    subgraph LLM_Contract ["Model Inference Contract (Strict 100% English Invariant)"]
        ToolSchema["PluginRegistry Tool Schemas"]
        SchemaDef["{ name: 'web_search', description: 'Search the web for up-to-date information...', parameters: { ... } }"]
        ChatPayload["POST /api/chat (tools: [...])"]
    end

    UserLang -->|zh| ZH_CoT
    UserLang -->|en| EN_CoT
    UserLang -->|zh| ZH_Sources
    UserLang -->|en| EN_Sources

    ToolSchema --> SchemaDef
    SchemaDef --> ChatPayload
```

#### Why LLM Tool Definitions Must Never Be Translated:
1. **Cross-Model Determinism & Reliability**: Foundation models (OpenAI GPT-4o, Anthropic Claude 3.5 Sonnet, Google Gemini 2.5/3, DeepSeek-V3, xAI Grok) are predominantly trained and fine-tuned on English tool use, OpenAPI specifications, and function calling definitions. Injecting localized languages (such as Chinese) into tool descriptions or parameter keys increases token ambiguity, degrades parameter extraction accuracy, and triggers JSON schema hallucinations.
2. **Token Economy**: English descriptions provide denser, more token-efficient representations within the system prompt context window compared to multi-byte CJK token representations.
3. **Decoupled User Experience**: User-facing indicators (Chain-of-Thought thinking banners formatted via `plugin.formatCoTMarker(args)` and reference cards extracted via `plugin.extractSources(result)`) dynamically inspect `state.lang` to display localized, elegant Markdown. The underlying model, however, reasons against a clean, immutable, 100% English specification.

### 17.5 Bi-directional Key Parity & Automated Quality Gate (`test_i18n.js`)

To guarantee that neither localization drift nor schema corruption enters production releases, ZenChat enforces an automated test suite ([`scratch/test_i18n.js`](../scratch/test_i18n.js)):

1. **Strict 1:1 Key Parity**: The test recursively walks `TRANSLATIONS.zh` and `TRANSLATIONS.en`, asserting that all **293 dictionary keys** exist symmetrically in both languages with zero missing leaves:
   $$\text{Keys}(\text{zh}) \equiv \text{Keys}(\text{en}) \quad (|\text{Keys}| = 293)$$
2. **Dynamic Variable Interpolation Validation**: Verifies that template tokens (`{count}`, `{version}`, `{title}`) interpolate seamlessly without variable name mismatches between locales.
3. **Zero-Chinese Schema Gate**: The test suite iterates over every tool schema registered in `PluginRegistry.getAll()`, running regex assertion `!/[\u4e00-\u9fa5]/.test(...)` across all function names, descriptions, and parameter definitions to certify 100% pure English invariance.
4. **Execution Command**:
   ```bash
   node scratch/test_i18n.js
   ```
   Must exit with code 0 before code is staged or committed.

---

## 18. Session Save & Share Gateway (`/api/share`) & Peer-to-Peer Fork Architecture

### 18.1 Threat Vector Elimination & The Zero-Proxy Architectural Pivot

In previous iterations, conversation snapshots imported via external URLs utilized a serverless resolver proxy (`/api/share?resolve=<url>`) to circumvent browser Cross-Origin Resource Sharing (CORS) boundaries imposed by static hosting providers (`*.here.now`). While defensively restricted via hostname pattern matching, the proxy introduced several architectural liabilities:
1. **Server-Side Request Forgery (SSRF) Exposure**: Maintaining any edge gateway that fetches external URLs introduces potential surface area for network traversal and credential interception.
2. **Edge Resource Consumption**: Streaming megabyte-scale HTML documents through serverless edge functions inflates worker execution time and CPU billing limits.
3. **CORS Impasse**: Static edge hosting nodes intentionally omit `Access-Control-Allow-Origin: *` response headers on HTML content types, causing standard `fetch()` calls to throw fatal `TypeError: Failed to fetch` errors in modern browsers.

Following the principle of **Occam's Razor**, ZenChat eliminated the serverless resolver proxy entirely. Instead, the architecture enforces a **Strict Peer-to-Peer W3C Message Handshake**:
- **Zero Server Proxies**: ZenChat edge functions refuse to fetch or resolve external URLs.
- **Sole Authorized Ingestion Boundary**: The only authorized mechanism to fork a conversation is by direct user interaction on the published snapshot page itself (clicking "Fork in ZenChat").
- **Memory-to-Memory Data Transit**: Payload exchange occurs entirely within client memory via HTML5 `window.postMessage`, achieving complete immunity from cross-origin HTTP policies.

```mermaid
graph TD
    subgraph Publisher ["Static Snapshot Document (*.here.now)"]
        Button["Fork in ZenChat Button (#fork-btn)"]
        DataIsland["JSON Data Island (#zenchat-snapshot-data)"]
        PulseEngine["300ms Heartbeat Pulse (setInterval)"]
        OriginResolver["Origin Resolver (resolveAppOrigin)"]
    end

    subgraph ReceiverContext ["ZenChat Workstation (zenchat.example.com)"]
        Listener["window.addEventListener('message')"]
        GateQueue["Gated State Queue (pendingImportRawJson)"]
        DedupeEngine["Idempotency Filter (lastImportedFingerprint)"]
        StorageEngine["IndexedDB Persistence (ZenMuxDB)"]
        Workspace["Active Conversation Hydration (renderThread)"]
    end

    Button -->|window.open| ReceiverContext
    Button --> OriginResolver
    OriginResolver --> PulseEngine
    DataIsland --> PulseEngine
    PulseEngine -->|postMessage: ZENCHAT_SNAPSHOT_IMPORT| Listener
    Listener --> GateQueue
    GateQueue --> DedupeEngine
    DedupeEngine --> StorageEngine
    StorageEngine --> Workspace
    Workspace -->|postMessage: ZENCHAT_IMPORT_ACK| PulseEngine
```

---

### 18.2 Three-Phase Presigned Direct-to-Storage Upload Pipeline

EdgeOne serverless edge functions impose a strict **1 MB request body payload ceiling**. Conversational snapshots containing long-running transcripts, multi-turn reasoning logs, and high-resolution Base64 Data URIs easily reach between 5 MB and 30 MB. To circumvent edge payload limits without deploying dedicated server infrastructure, ZenChat implements a **Three-Phase Presigned Storage Protocol**:

```mermaid
sequenceDiagram
    autonumber
    participant Browser as Client Browser (js/share.js)
    participant EdgeOne as EdgeOne Gateway (/api/share)
    participant HereNow as here.now Control Plane
    participant CloudflareR2 as Cloudflare R2 / S3 Object Storage

    Browser->>EdgeOne: POST /api/share { action: 'prepare', title, htmlSize, slug, ttlDays } (< 1 KB)
    Note over EdgeOne: Authenticates via EdgeOne KV & enforces FIFO quota
    EdgeOne->>HereNow: POST /api/v1/publish (or PUT /api/v1/publish/:slug)
    HereNow-->>EdgeOne: 200 OK { slug, upload: { uploads: [{ url, headers }] }, versionId }
    EdgeOne-->>Browser: 200 OK { uploadUrl, uploadHeaders, slug, versionId }

    Browser->>CloudflareR2: PUT uploadUrl (Raw UTF-8 HTML Buffer, 5MB - 30MB)
    Note over CloudflareR2: Direct binary streaming bypasses EdgeOne 1MB ceiling
    CloudflareR2-->>Browser: 200 OK

    Browser->>EdgeOne: POST /api/share { action: 'finalize', slug, versionId, ttlSeconds } (< 1 KB)
    EdgeOne->>HereNow: POST /api/v1/publish/:slug/finalize { versionId }
    HereNow-->>EdgeOne: 200 OK { siteUrl, expiresAt }
    EdgeOne-->>Browser: 200 OK { ok: true, siteUrl, expiresAt, slug }
    Note over Browser: Caches in ZenMuxDB asstMsg.share & copies to clipboard
```

#### Protocol Stages:
1. **Phase 1: Manifest Preparation (`action: 'prepare'`)**:
   - The browser calculates the UTF-8 byte length of the compiled HTML document:
     $$\text{Size}_{\text{bytes}} = \text{new Blob}([\text{html}]).\text{size}$$
   - Posts lightweight metadata ($< 1\text{ KB}$) to `/api/share`. The edge function validates user access against EdgeOne KV, verifies capacity limits, and dispatches a control-plane call to `https://here.now/api/v1/publish`.
   - Returns a presigned AWS4-HMAC-SHA256 S3 PUT URL pointing directly to Cloudflare R2 storage.
2. **Phase 2: Direct Binary Ingestion (`PUT uploadUrl`)**:
   - The client browser streams the compiled HTML buffer directly to Cloudflare R2 using `fetch(uploadUrl, { method: 'PUT', headers: uploadHeaders, body: blob })`.
   - Completely bypasses EdgeOne compute and network proxy budgets. Zero credentials or secret keys are exposed to the client.
3. **Phase 3: Atomic Finalization (`action: 'finalize'`)**:
   - Client sends a lightweight confirmation payload ($< 1\text{ KB}$) to `/api/share`.
   - The edge function calls `POST /publish/:slug/finalize`, activating the staged version identifier in here.now's edge routing mesh.
   - Live URL (`https://<slug>.here.now/`) and calculated ISO 8601 expiration timestamps are returned and persisted into IndexedDB (`asstMsg.share`).

---

### 18.3 Automated Capacity Surveillance & Proactive FIFO Quota Eviction

Free static hosting tiers enforce an upper boundary of **500 concurrent published sites per account**. To prevent production staging failures caused by unexpected quota exhaustion, `edge-functions/api/share.js` implements proactive **First-In, First-Out (FIFO) capacity surveillance**:

$$\text{HIGH\_WATER\_MARK} = 480 \quad (\text{Headroom Budget} = 20 \text{ sites})$$

```javascript
// edge-functions/api/share.js
if (publishes.length >= HIGH_WATER_MARK) {
  const sorted = [...publishes].sort((a, b) => {
    const timeA = new Date(a.updatedAt || a.contentUpdatedAt || 0).getTime();
    const timeB = new Date(b.updatedAt || b.contentUpdatedAt || 0).getTime();
    return timeA - timeB;
  });

  const evictCount = (publishes.length - HIGH_WATER_MARK) + 1;
  const targets = sorted.slice(0, evictCount);

  await Promise.allSettled(
    targets.map((item) =>
      fetch(`${HERENOW_API_BASE}/publish/${encodeURIComponent(item.slug)}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${apiKey}`, ... },
      })
    )
  );
}
```

#### Quota Eviction Mathematical Invariants:
1. **Eviction Quantum**: When the count of active sites $N_{\text{active}} \ge \text{HIGH\_WATER\_MARK}$, the pruning routine calculates:
   $$N_{\text{evict}} = (N_{\text{active}} - \text{HIGH\_WATER\_MARK}) + 1$$
   This guarantees that the target count drops strictly below the threshold after eviction.
2. **Temporal Monotonicity**: Sites are sorted ascending by $\min(\text{updatedAt}, \text{createdAt})$. The least recently updated sites are purged first.
3. **In-Place Mutation Quota Bypass**: When updating an existing snapshot, the client passes the known `slug`, routing the prepare request to `PUT /publish/:slug`. This generates a new version within the existing site slot, consuming **zero additional quota slots** and bypassing FIFO eviction entirely.

---

### 18.4 Hermetic Document Synthesis & SVG Symbol Deflation

Published snapshots are designed to exist as **standalone, hermetic single-file artifacts** capable of permanent visual and programmatic reproduction even if offline or if external CDNs become unreachable.

#### 1. Zero-External-Asset Media Transcoding
All user uploads and assistant-generated visuals are resolved asynchronously to Base64 data URIs:
```javascript
export async function resolveImageAsBase64(url, meta = null) {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('data:')) return url;
  
  // Cache lookup in IndexedDB
  if (meta && meta.cacheKey) {
    const cached = await ZenMuxDB.getGeneratedImage(meta.cacheKey);
    if (cached && cached.dataUrl) return cached.dataUrl;
  }
  // Fallback to fetch + FileReader blob to dataUrl conversion
  ...
}
```

#### 2. SVG Symbol Sprite Deflation
Conventional multi-turn chat exporters duplicate inline SVG icons across every interaction bubble (copy buttons, markdown code fences, tool badges, and toggle switches). In a 40-turn conversation, inline icon duplication inflates the document DOM by up to 120 KB.

ZenChat extracts all interface iconography into a single hidden SVG symbol sprite deflated at the document root:
```html
<svg xmlns="http://www.w3.org/2000/svg" style="display: none;">
  <symbol id="icon-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
  </symbol>
  <symbol id="icon-check" ...>...</symbol>
  <symbol id="icon-fork" ...>...</symbol>
  <symbol id="icon-sun" ...>...</symbol>
  <symbol id="icon-moon" ...>...</symbol>
  <symbol id="icon-info" ...>...</symbol>
</svg>
```
Individual conversation cards instantiate iconography via terse, 42-byte references:
```html
<button class="turn-copy-btn" onclick="copyDyad('turn-1', this)">
  <svg class="zm-icon zm-icon-sm" aria-hidden="true"><use href="#icon-copy"></use></svg>
</button>
```
This yields an average **78% reduction** in raw icon markup across large shared conversations.

#### 3. Lossless JSON Data Island
The raw conversation state (message roles, raw thinking tokens, image metadata, timestamps, and model identifiers) is serialized into an immutable JSON data island:
```html
<script type="application/json" id="zenchat-snapshot-data">
{"id":"conv_1789700000","title":"Quantum Dynamics","model":"deepseek-r1","messages":[...]}
</script>
```
Script breakout attacks are systematically prevented by escaping closing tags:
```javascript
const safeJsonIsland = JSON.stringify(conversationPayload).replace(/<\/script>/gi, '<\\/script>');
```

---

### 18.5 The Asynchronous Initialization Race Condition & 300ms Heartbeat Handshake

When importing a snapshot from an external domain, modern browser window isolation creates an **asynchronous initialization race condition**:

```
Opener Window (*.here.now)               Child Window (zenchat.example.com)
         │                                            │
T = 0ms  ├──── window.open(targetOrigin, '_blank') ──>│ [Window Allocated: about:blank]
         │                                            │
T = 5ms  ├─── postMessage(payload) ──────────────────>│ [DROPPED] (Receiver script unparsed)
         │                                            │
T = 300ms├─── postMessage(payload) ──────────────────>│ [DROPPED] (HTML downloading)
         │                                            │
T = 600ms├─── postMessage(payload) ──────────────────>│ [DROPPED] (ES modules executing)
         │                                            │
T = 750ms│                                            │ [DOM Ready, Auth Verified, Listener Attached]
         │                                            │
T = 900ms├─── postMessage(payload) ──────────────────>│ [ACCEPTED] (Validates & Imports)
         │<─── postMessage('ZENCHAT_IMPORT_ACK') ─────┤ [Sends Acknowledgment]
         │                                            │
T = 910ms│ (clearInterval, timer stops)               │
```

#### Rationale for the 300ms Pulse Quantum:
1. **Perceptual Immediacy ($\Delta t \le 300\text{ms}$)**: Cognitive science benchmarks demonstrate that interface feedback within 300 milliseconds is perceived as continuous and instantaneous by the human brain. The moment the receiving tab finishes initialization, the very next pulse triggers ingestion without perceptible lag.
2. **CPU & Thread Efficiency**: A timer executing once every 300ms consumes $< 0.001\%$ of a modern CPU core and emits no network packets.
3. **Hard Lifetime Bound ($N_{\max} = 30$)**: The timer enforces an unconditional termination threshold:
   $$T_{\text{max}} = 30 \times 300\text{ms} = 9.0 \text{ seconds}$$
   If the child window is blocked by popup blockers, closed by the user, or encounters network stalls, the heartbeat terminates automatically, preventing memory leaks.

---

### 18.6 Gated State Queueing & Idempotent Deduplication Engine

ZenChat workstations are frequently protected by an access gate token. If an unauthorized or cold-started tab receives a `postMessage` payload before the user enters their credentials, processing the conversation immediately would fail due to missing encryption keys or uninitialized IndexedDB instances.

#### 1. Gated State Queueing
If `state.token` or `state.conversations` is null, the incoming payload is held in volatile memory:
```javascript
// src/js/app.js
let pendingImportRawJson = null;

export async function importConversationFromJson(rawJson) {
  if (!rawJson) return;

  if (!state.token || !state.conversations) {
    pendingImportRawJson = rawJson;
    return;
  }
  ...
}
```
During the completion of `unlockAndHydrateWorkspace()`:
```javascript
if (pendingImportRawJson) {
  const raw = pendingImportRawJson;
  pendingImportRawJson = null;
  await importConversationFromJson(raw);
}
```

#### 2. Fingerprint Deduplication
Because the 300ms pulse may deliver multiple redundant messages while the acknowledgment roundtrip traverses process boundaries, the importer enforces **temporal fingerprint deduplication**:
```javascript
const fingerprint = `${rawData.id || ''}_${rawData.updatedAt || ''}_${rawData.messages.length}`;
if (fingerprint === lastImportedFingerprint && Date.now() - lastImportedTime < 4000) {
  return; // Suppress duplicate ingestion
}
lastImportedFingerprint = fingerprint;
lastImportedTime = Date.now();
```
This guarantees that each shared session is recorded in `ZenMuxDB` **strictly once**, avoiding duplicate conversation titles or conflicting thread keys.

---

### 18.7 Deterministic Dynamic OpenGraph Preview Engine & Social Graph Unfurling

To guarantee that conversation links generate compelling, branded visual cards across social networks (Twitter/X, Telegram, Discord, Slack, iMessage, and WeChat), the snapshot compiler embeds standardized OpenGraph and Twitter Card metadata pointing to an edge-rendered preview image:

```html
<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(displayTitle)} · ZenChat">
<meta property="og:description" content="Shared Conversation from ZenChat">
<meta property="og:url" content="${siteUrl}">
<meta property="og:image" content="https://here.now/og/${slug}.jpg">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="720">
<meta property="og:image:alt" content="${escapeHtml(displayTitle)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(displayTitle)} · ZenChat">
<meta name="twitter:description" content="Shared Conversation from ZenChat">
<meta name="twitter:image" content="https://here.now/og/${slug}.jpg">
```

#### Deterministic Edge Image Rendering (`https://here.now/og/{slug}.jpg`)
The here.now hosting plane features an integrated edge screenshot and typography renderer mapped directly to `/og/{slug}.jpg`. When social crawlers encounter this URL:
1. The edge crawler requests `https://here.now/og/{slug}.jpg`.
2. The here.now edge service queries the rendered HTML for `{slug}.here.now`, dynamically rasterizing the top fold (including the session header, title, timestamp, and initial assistant responses) into a crisp 1280x720 JPEG.
3. Subsequent requests hit Cloudflare Anycast edge caches, delivering sub-20ms preview responses to social messaging platforms worldwide.

---

### 18.8 Cross-Platform Native OS Share Sheet Integration & Intent Protocol Normalization

#### 1. Multi-Tier Architecture & Detection (`src/js/share.js`)
ZenChat unifies native mobile application containers, standalone Progressive Web Apps, and desktop browsers under a single adaptive invocation layer:

```javascript
export function canNativeShare() {
  // Tier 1: Capacitor Native Android / iOS Environment
  if (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function') {
    if (window.Capacitor.isNativePlatform()) return true;
  }
  // Tier 2: Standalone PWA Mode
  const isStandalone = (typeof window !== 'undefined') && (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
  if (isStandalone && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    return true;
  }
  // Tier 3: Mobile / Tablet Browsers with Web Share API
  const isMobileOrTablet = (typeof navigator !== 'undefined') && (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
    (navigator.maxTouchPoints && navigator.maxTouchPoints > 1 && window.innerWidth <= 1024)
  );
  return Boolean(isMobileOrTablet && typeof navigator !== 'undefined' && typeof navigator.share === 'function');
}
```

On desktop PC and Mac browsers, `canNativeShare()` evaluates to `false`, automatically suppressing the redundant **「分享」** button and presenting a clean, uncluttered two-button drawer layout (`[ 复制 ]  [ 重选 ]`).

#### 2. The Android Intent Protocol Normalization Discovery
In early iterations, calling `@capacitor/share` with both `text: shareTitle` and `url: siteUrl` caused Android's `SharePlugin.java` to execute string concatenation:
```java
if (text != null) {
    if (url != null && isHttpUrl(url)) text = text + " " + url;
    intent.putExtra(Intent.EXTRA_TEXT, text);
    intent.setTypeAndNormalize("text/plain");
}
```
This populated `Intent.EXTRA_TEXT` with a concatenated string:
`"\"一尊\"是什么意思 · ZenChat https://emerald-arbor-twy9.here.now/"`.

**Empirical Finding on WeChat & Android Messengers**:
- When WeChat's Android Share Receiver receives `Intent.ACTION_SEND` containing mixed text and URL, its internal link parser fails regex matching for standalone web entities. Consequently, WeChat treats the payload as an ordinary plain-text chat message, dumping raw text into a plain green chat bubble.
- In contrast, Google Chrome's Android sharing implementation passes **strictly the pure URL** in `Intent.EXTRA_TEXT` and assigns the title to `Intent.EXTRA_SUBJECT`.
- When WeChat receives `Intent.EXTRA_TEXT` consisting **exclusively of a URL**, its webpage scraper is triggered, extracting the page's `<title>`, `<meta description>`, and `<meta property="og:image">` to automatically construct a **full-width rich card with thumbnail and description**.

**Resolved Implementation**:
```javascript
// src/js/share.js
export async function invokeNativeShare({ title, url }) {
  const shareTitle = title ? `${title} · ZenChat` : 'ZenChat Conversation';
  const shareDialogTitle = t('share.nativeShareDialogTitle') || '分享此对话至';

  // 1. Capacitor Native Android / iOS Plugin
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share) {
    try {
      // By omitting 'text', Capacitor assigns pure URL to Intent.EXTRA_TEXT and title to Intent.EXTRA_SUBJECT.
      await window.Capacitor.Plugins.Share.share({
        title: shareTitle,
        url,
        dialogTitle: shareDialogTitle,
      });
      return true;
    } catch (err) {
      if (err && err.message && err.message.toLowerCase().includes('canceled')) return false;
      console.warn('Capacitor Share failed, falling back to Web Share:', err);
    }
  }

  // 2. Standard Web Share API (Mobile Chrome / Safari / PWA)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: shareTitle,
        url,
      });
      return true;
    } catch (err) {
      if (err && (err.name === 'AbortError' || (err.message && err.message.toLowerCase().includes('canceled')))) return false;
      console.warn('Web Share API failed, falling back to clipboard copy:', err);
    }
  }

  // 3. Graceful fallback: clipboard copy
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(url);
    toast(t('share.copied') || '已复制分享链接到剪贴板', 'success');
    return true;
  }
  return false;
}
```

#### 3. Responsive Three-Tier Visual Hierarchy
To prevent visual confusion between adjacent action buttons in the share result drawer, the design system implements dynamic CSS custom properties:
- **`[ 分享 ]` (Primary Hero on Mobile)**: Solid brand accent background (`var(--accent)`), white iconography and typography, and subtle glow elevation (`box-shadow: 0 2px 8px var(--accent-glow)`).
- **`[ 复制 ]` (Secondary Card Surface on Mobile / Primary CTA on Desktop)**: Clean card surface with soft outline (`var(--card-item-bg); border: 1px solid var(--line)`). Automatically escalates to solid accent primary on desktop viewports where native sharing is absent.
- **`[ 重选 ]` (Tertiary Action)**: Ghost border styling (`background: transparent; color: var(--fg-dim); border: 1px solid var(--line-soft)`).




---

## 19. Platform Evolution Addendum (v2.22.16 – v2.41.2)

### 19.1 Tiered EdgeOne Upstream Timeouts (`EDGE_TIMEOUTS` & `upstreamFetch`)
- Centralized `EDGE_TIMEOUTS` in `edge-functions/api/_auth.js`:
  - `EDGE_TIMEOUTS.long`: `{ connectTimeout: 30000, readTimeout: 300000, writeTimeout: 300000 }` (streaming LLM chat, compaction, multimodal transcription/synthesis).
  - `EDGE_TIMEOUTS.short`: `{ connectTimeout: 15000, readTimeout: 30000, writeTimeout: 30000 }` (fast KV auth callbacks, `/v1/models`, lightweight tool plugins).
- `upstreamFetch(url, init, timeoutProfile)` merges `eo.timeoutSetting` non-destructively across all 24 edge-function files (zero bare `fetch()` calls, verified by `scratch/test_edge_timeouts.js`).

### 19.2 OpenAI-Compatible BYOK Gateway
- **Edge Middleware (`middleware.js`)**: Performs early Bearer format checks for `/v1/chat/completions` before waking Agents Runtime containers and deterministically injects `Makers-Conversation-Id: api_<sha256(key).slice(0,16)>` so stateless clients reuse one warm container per API key.
- **Agents Runtime (`agents/v1/chat/completions.js`)**: Runs on EdgeOne Makers Agents Runtime (`timeout: 1800`s free max, `idleTimeout: 300`s platform-fixed on Free edition in `edgeone.json`), handling synthetic request envelopes and transparently streaming SSE/JSON responses from ZenMux `/v1/chat/completions`.
- **Edge Model Catalog (`edge-functions/v1/models.js`)**: Serves `GET /v1/models` directly at the edge (`EDGE_TIMEOUTS.short`, zero Agents `GB-s` consumption).
- **Isolated KV Namespace (`apikey:*`)**: Stores high-entropy `zm_sk_*` credentials independently of 8-character web tokens under `ZENMUX_CHAT` KV, managed via `/api/admin/apikeys` in `admin.html` and validated out-of-band via `POST /api/internal/verify-apikey` (`X-Internal-Secret`, origin allowlist, SSRF guard, bounded 30s isolate cache).

### 19.3 Multi-Thread Concurrent Streaming, Per-Thread Drafts & Partial Checkpointing
- Replaced global single-stream locks with `state.activeSessions` (`Map<convId, StreamSession>`), capturing frozen per-turn configuration snapshots and decoupling DOM mounting (`detachSessionDom` / `mountActiveSession`).
- Per-thread unsent drafts live in `state.drafts` so switching conversations or starting new chats never clobbers composer text.
- Non-mutating `partial: true` IndexedDB checkpoints flush exclusively on `visibilitychange` (`hidden`) and `pagehide`; normal completion overwrites the record cleanly without duplication, while recovered partial messages remain usable as next-turn context.

### 19.4 Isolated IndexedDB TTL Tool Result Cache (`tool_cache`)
- Added dedicated `tool_cache` object store (`ZenMuxChatDB` v3, bounded at `200` entries with expired-first and oldest-first eviction), strictly isolated from `conversations` and `images`.
- Per-plugin `cachePolicy` declares TTL and cacheability predicates (volatile feeds `2m–10m`, web search `20m` keyed with `searchDepth`, GitHub `1h`, Wikipedia `12h`, Firecrawl/academic `24h`; `code_eval` and `manage_memory` uncached), preventing raw `role: "tool"` payloads from polluting conversation history.

### 19.5 Native Client-Side Multimodal Document Extraction & Streamed Edge JSON Body Parsing
- Zero-dependency ZIP Central Directory + `DecompressionStream('deflate-raw')` OOXML parser in `src/js/attachments.js` extracts structured text and embedded media from `.docx`, `.pptx` (ordered slides + speaker notes), and `.xlsx` (sheet names + shared strings), skipping decorative/tiny assets (`< 4 KB`, `< 96×96` px, extreme aspect dividers).
- `pdf.js` extracts text layers (up to 60 pages) and renders visual/scanned pages (`paintImageXObject` or `< 80` text chars) to downscaled JPEGs (`<= 1024px`, quality `0.74`, max `12` images/document, `16` images & `6 MB` base64 budget/turn).
- `readJsonBodyStream(request, maxBytes)` in `edge-functions/api/_auth.js` consumes `request.body` as a `ReadableStream` in `/api/chat`, `/api/compact`, and `/api/audio` to bypass EdgeOne's `1 MB` `request.json()` cap (`12 MB` `413` safety ceiling).

### 19.6 Automatic 80% Non-Destructive Context Compaction
- `conversation.messages` remains append-only; rolling summary state resides on `conversation.compaction` (`summarizedUpToId`, `summarizedCount`, `summaryText`, `promptTokensBefore`, `contextLength`, `compactionCount`, `model`, `updatedAt`).
- Pre-flight evaluation tracks exact iteration-0 `usage.base_prompt_tokens` with heuristic fallback. Crossing `>= 80%` of the active model's `context_length` invokes `POST /api/compact` (`EDGE_TIMEOUTS.long`, self-healing `400`/`422` retry, `<think>` stripping), retaining up to `8` recent messages verbatim (bounded by `25%` of `context_length`, aligned to a `user` turn).
- Injects `<conversation_compaction_summary>` inside the system prompt for stable prefix KV caching, fails open on errors, reconciles watermarks on truncation/regeneration, and renders a collapsible `.compaction-divider` banner with `.is-compacted` dimming above the watermark.

### 19.7 UX & Caching Refinements (`v2.31.0` – `v2.34.3`)
- **Composer & Think Slider (`v2.31.0`, `v2.32.1`, `v2.32.4`, `v2.33.0`, `v2.33.2`)**: Decluttered `#topbar`, removed manual turn/context caps, renamed reasoning to `Think` (`思考`) with brain icon, replaced dropdown with a Codex-style 6-step slider popover (`off` -> `minimal` -> `low` -> `""` [`Medium · Default`] -> `high` -> `xhigh` [`Extra High`]) with graceful `xhigh` -> `high` downgrade in `edge-functions/api/chat.js`, unified mobile/desktop toolbar geometry, muted grey off-state pill, and simplified placeholder (`Ask ZenChat`).
- **ASR Expansion (`v2.32.2` – `v2.32.3`)**: Promoted `qwen/qwen-audio-3.1-asr-flash` as `DEFAULT_ASR_MODEL`, added `meta/muse-voice-transcribe-1.0`, repositioned mobile Think/Voice buttons, and gracefully downgraded silent-clip `HTTP 400` (`ASR_RESPONSE_HAVE_NO_WORDS`) to `HTTP 200 { text: '', notice }`.
- **Cache-Skew Prevention (`v2.33.1`)**: Added `stampHtmlAssets()` (`?v=<version>`) in `scripts/build.js` and switched `src/sw.js` to precache versioned shell URLs with `{ cache: 'reload' }`, serve HTML navigations Network-First (`cache: 'no-cache'`), isolate `/assets/onnx/` in `zenchat-onnx-vad-v1`, and bypass `/api/`, `/v1/`, and `/version.json`.
- **Editorial Activity Timeline (`v2.34.0` – `v2.34.3`)**: Removed square avatars, right-aligned user pill bubbles, collapsed outer header to `Worked for Xs` (`已处理 X 秒`, freezing elapsed time at `session.firstContentAt`, legacy fallback `Worked` / `已处理`), added distinct monochrome per-tool rail icons and collapsible nested `<details class="trace-thought-details">` `Thought` (`思考`) steps, replaced `col.innerHTML = ''` with in-place streaming DOM patching (`updateActivityTraceElement`), and unified the rail gutter, connector axis (`10.5px`), `Thought` summary row, and tool rows onto a `22px` baseline.

### 19.8 Sidebar Navigation, Lean Pill Composer & Inline Waveform ASR (`v2.35.0`)
- Relocated `#plugins-btn` out of the composer into a borderless `<nav id="sidebar-nav">` directly beneath icon-prefixed `#new-chat`, closing the mobile sidebar drawer before opening `#plugins-modal` and applying `.is-muted` rather than hiding during image-gen mode.
- Simplified `#composer` to a pill layout (`Attach` · `Input` · chevron-free `Think` pill · `Voice` · circular `↑` `Send` / `Stop` on desktop; borderless 2-row card on mobile) with right-anchored `#param-picker-effort` slider popover across all viewports.
- Replaced legacy Push-to-Talk hold overlays and floating `#voice-hud-capsule` with a ChatGPT-style inline scrolling-waveform dictation bar (`#voice-dictation-bar`): one-tap start, right-to-left dot-to-bar `<canvas>` visualizer, `✕` / `Escape` cancel (monotonic `sessionSeq` stale-response guard), `■` stop & insert into `#input`, and `↑` transcribe & send.

### 19.9 Uniform 34px Topbar, Dedicated Plugins Page & Collapsible Pinned/Recents Sidebar (`v2.36.0`)
- Unified `#burger`, `.model-picker-btn`, `#plugins-back-btn`, and `#settings-btn` to exact `height: 34px; box-sizing: border-box;` across desktop and mobile viewports.
- Replaced `#plugins-modal-backdrop` popup overlay with a dedicated full-height in-app `<section id="plugins-view">` inside `#main` (`#main.view-plugins`), featuring a 2-column responsive card grid, live filter input (`#plugins-search-input`), clickable whole-card toggle, contextual image-mode notice, and `#plugins-back-btn` / `Escape` / sidebar navigation return without interrupting background SSE streams.
- Grouped `#conv-list` into collapsible `Pinned` (`已置顶`, shown only when non-empty) and `Recents` (`最近对话`) sections persisted via `LS.sidebarPinnedCollapsed` and `LS.sidebarRecentsCollapsed`, with per-row Pin/Unpin buttons persisting `pinned` and `pinnedAt` to IndexedDB.

### 19.10 Tencent Cloud Yuanbao Web Fetch (`wsa_fetch`, `v2.37.0` – `v2.37.1`)
- Added `edge-functions/api/plugins/wsa-fetch.js` proxying `POST https://api.wsa.cloud.tencent.com/FetchBasic` with `WSA_API_KEY`, `EDGE_TIMEOUTS.long`, gzip `Accept-Encoding`, `2048`-char URL guard, `PageTimeout` clamp `[0, 25000]`, optional `NeedImages`/`NeedLinks`, verbatim Markdown passthrough (zero truncation), and explicit handling for both `Response.Error` (`ResourceNotFound` → `503` console-enable guidance) and `Response.Code` envelopes.
- Registered `wsa_fetch` in `src/js/plugins.js` with pure-English tool schema, `24h` `tool_cache` TTL, optional `Image URLs` and `Extracted Links` formatting, and dedicated `wsaFetch` rail icon in `src/js/ui.js`.
- In `v2.37.1`, relocated `wsa_fetch` to the end of `ALL_PLUGINS` (after `code_eval`) and added declarative `disabled: true` enforcement across `PluginRegistry` (`getActiveSet()`, `isEnabled()`, `toggle()`, `getActivePlugins()`, `getActiveCount()`) and the Plugins page UI (`.plugin-card.is-disabled`, dashed `Inactive` / `未开通` badge, disabled switch, and `Enable All` exclusion) until the sub-service is activated in the Tencent Cloud WSA console.

### 19.11 Resilient Free-Tier Chat Title Synthesis Algorithm & Verification Hardening (`v2.36.2` – `v2.36.4`)
- **Three-Stage Title Lifecycle & Turn-1 Idempotency**:
  1. *Stage 1 — Provisional Title (`TitleExtractor.cleanUserPrompt` in `src/js/ui.js`, `src/js/app.js`)*: Executes strictly when `first && !c.customTitle` (`c.messages.length === 0`), removing filler prefixes or summarizing filenames (`<= 24` chars).
  2. *Stage 2 — Free-Tier LLM Synthesis (`TitleExtractor.generateDynamicTitle` → `POST /api/title`)*: Executes only when `!c.customTitle && !c.titleGenerated`, deduplicated via `activeTitleRequests`, sending up to `600` chars of the Turn 1 user prompt and assistant response. Re-checks `conversation.customTitle` before persistence to guard against manual rename races.
  3. *Stage 3 — Heuristic Fallback (`TitleExtractor.sniffAssistantTitle`)*: Extracts a non-generic Markdown heading (`#`–`###`, `2–26` chars) or bold lead (`**...**`, `2–24` chars) if remote synthesis fails.
  - *Locking & Narrow Retry*: Either Stage 2 or Stage 3 sets `c.titleGenerated = true` in IndexedDB, skipping title generation on Turn 2+. Manual renames set `c.customTitle = true`, permanently locking the title. Only if Turn 1 fails every candidate *and* yields no heuristic match does `c.titleGenerated` remain `false`, permitting a retry on the next turn using the original Turn 1 user prompt plus the latest assistant reply.
- **Ranked Candidate Scoring & Edge Failover (`findFreeTextModels` + `edge-functions/api/title.js`)**:
  - Filters `!hasImageGen(m) && isFree(m)` and ranks candidates: `+100` non-reasoning, `+20` lightweight tokens (`air|lite|flash|mini|tiny|chat|glm`), `-30` preview/note builds (`-prev|preview|note`), forwarding top `6` IDs in `models: [...]`.
  - Edge handler enforces `MAX_CANDIDATES = 6`, `PER_ATTEMPT_TIMEOUT_MS = 9000`, `TOTAL_BUDGET_MS = 20000`, and an in-memory per-isolate `failedModelCooldowns` map (`5m` TTL, capped at `100` entries) that demotes failing/rate-limited models behind healthy candidates.
  - Sends `reasoning: { enabled: false }` and `max_tokens: 256`; on `HTTP 400`/`422`, strips `reasoning` and merges system instructions into the user prompt for one compatibility retry.
  - Strictly reads `msg.content` only (never `msg.reasoning_content` or `msg.reasoning`) so CoT traces never leak into titles; normalizes output via `sanitizeTitle()` and `clampTitle(64)`.

```mermaid
flowchart TD
    A["Turn 1 user prompt submitted"] --> B{"customTitle?"}
    B -- No --> C["Stage 1: cleanUserPrompt() (<=24 chars)"]
    B -- Yes --> Z["Keep manual title"]
    C --> D["Assistant reply completes"]
    D --> E{"!customTitle && !titleGenerated?"}
    E -- No --> Z2["Skip (title locked)"]
    E -- Yes --> F["findFreeTextModels() -> top 6 scored IDs"]
    F --> G["POST /api/title (9s/model, 20s budget, 5m cooldown)"]
    G --> H{"Valid msg.content?"}
    H -- Yes --> I["sanitizeTitle() + clampTitle(64), set titleGenerated=true"]
    H -- No --> J["Stage 3: sniffAssistantTitle()"]
    J --> K{"Heading / bold match?"}
    K -- Yes --> I2["Save heuristic title, set titleGenerated=true"]
    K -- No --> L["Leave titleGenerated=false (single retry on next turn)"]
```

- **Verification Hardening (`v2.36.2`) & Full-Text Extraction (`v2.36.3`)**:
  - Introduced permanent `npm run verify` (`scripts/verify.js`) covering 6 static/boot gates (syntax across 51 JS files, import/export integrity, DOM ID parity, `zh`/`en` i18n resolution across `424` keys, `esbuild` + `await initApp()` boot smoke test, zero emojis in tracked docs).
  - Removed the hardcoded `50,000`-char `MAX_MARKDOWN_CHARS` truncation cap in `edge-functions/api/plugins/extract.js` so full webpages and online PDFs pass through verbatim.

### 19.12 Fast Bilingual Conversation Search Palette (`src/js/search.js`, `v2.38.0` – `v2.38.1`)
- **UI Placement & Shortcut Policy**: Added `#sidebar-search-btn` inside `#sidebar-topbar` (immediately left of `#sidebar-toggle`, matching the ChatGPT layout) opening `#search-modal-backdrop` (centered desktop modal, top-aligned mobile sheet). In `v2.38.1`, the global `Cmd/Ctrl+K` shortcut was intentionally removed so search stays consistent with the shortcut-free workspace UX (`Esc` closes the dialog like every other modal).
- **In-Memory Data Structures**:
  - `this.docs`: `Map<convId, { id, signature, title, titleLower, updatedAt, pinned, messages: [{ idx, role, text, lower }], tokens: Set<string> }>`.
  - `this.postings`: `Map<token, Set<convId>>` (inverted index).
  - Stored purely in RAM (never persisted to IndexedDB); `conversations` in IndexedDB remains SSOT. Lazy warm-up runs on `requestIdleCallback` (`600ms` fallback) after unlock; logout calls `convSearchIndex.clear()`.
- **O(1) Incremental Revision Signature**:
  ```js
  function getRevisionSignature(c) {
    const msgs = Array.isArray(c.messages) ? c.messages : [];
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    const lastLen = last
      ? ((typeof last.displayContent === 'string' ? last.displayContent.length : 0) +
         (typeof last.content === 'string' ? last.content.length : 0))
      : 0;
    return `${c.updatedAt || c.createdAt || 0}:${c.title || ''}:${c.pinned ? 1 : 0}:${msgs.length}:${lastLen}`;
  }
  ```
  - Detects every ZenChat mutation in nanoseconds without full-corpus hashing: `updatedAt || createdAt` (turn/edit/regen), `title` (manual rename / async title synthesis), `pinned` (pin state & tie-breaker), `msgs.length` (append/truncate/delete), and `lastLen` (same-ms streaming/checkpoint growth). Unchanged conversations skip re-tokenization entirely.
- **Tokenization, Noise Stripping & Worked Walkthrough**:
  - `cleanMessageText()` reads `m.displayContent || m.content`, strips inline `data:*;base64,...` URIs, and appends attachment filenames (`m.files[].name`).
  - `extractIndexTokens()` emits Latin/alphanumeric prefixes length `2..8` (plus full token if `> 8`) and overlapping CJK 2-char bigrams.
  - *4-Chat Corpus Example*: `c1` (`"EdgeOne Timeout"`, M0+M1), `c2` (`"Server Notes"`, `"EdgeOne"` in M0 / `"timeout"` in M1), `c3` (`"元宝搜索配置"`, pinned), `c4` (`"元宝馄饨"` in M0 / `"帮你搜索"` in M1).
    - Query `"edgeo timeout"` → `postings["edgeo"] ∩ postings["timeout"]` = `{ c1, c2 }` (`c3`/`c4` untouched) → exact verify & score puts `c1` (`+60` title + `+34` same-msg M0 + `+10` recency = `104`) above `c2` (`+15` cross-turn + `+9.3` recency = `24.3`).
    - Query `"元宝搜索"` → bigrams `["元宝", "宝搜", "搜索"]` → smallest set is `postings["宝搜"] = { c3 }` (size 1) → eliminates `c4` in O(1) without reading its messages.
    - Query `"元宝 搜索"` (with space) → bigrams `["元宝", "搜索"]` → both `{ c3, c4 }` survive; `c3` ranks #1 (title + same-msg + pinned), `c4` ranks #2 (cross-turn).
- **Two-Stage Pipeline Diagram**:

```mermaid
flowchart LR
    DB["state.conversations (RAM)"] --> Sync["sync(): check 5-field signature"]
    Sync --> Docs["docs Map + postings Map\n(Latin 2..8 prefixes, CJK bigrams)"]
    Q["Query (IME-safe, 50ms debounce)"] --> Tok["parseQuery(): indexTokens"]
    Tok --> Intersect["Smallest-first Set intersection\n(or 1-char scan capped at 50)"]
    Docs --> Intersect
    Intersect --> Score["_scoreDoc(): exact check + tier rank"]
    Score --> TopK["Top 30: buildSnippet(~96) + XSS-safe mark"]
```

- **Tiered Scoring, Highlighting & Jump-to-Message**:
  - Title exact (`+100`) / startsWith (`+80`) / all terms (`+60`) / partial (`+20 * ratio`); same message (`+30` + up to `+10` capped frequency); cross-turn (`+15`); recency `+10 / (1 + ageDays / 14)`; pinned (`+2`).
  - `highlightSearchText()` merges overlapping case-insensitive spans and escapes both plain and matched slices via `esc()` before wrapping in `<mark class="search-mark">` (zero regex injection / XSS).
  - Clicking a body match closes the palette (and mobile drawer), calls `switchConversation(conv)`, scrolls to `.msg[data-msg-index]`, and triggers a `1.8s` `.is-search-target` pulse.
- **Empirical Benchmarks & Scaling Tradeoffs**:
  - **Latency (`scratch/test_search.js`, 2,000 bilingual convs / 8,000 msgs)**: lazy build `~275 ms`, 1-chat incremental sync `~3.7 ms`, avg query `~1.6 ms` (max `~5.2 ms`, 1-char `"a"` `~0.5 ms`, 1-char `"中"` `~1.3 ms`).
  - **Memory (`--expose-gc`, 1,000 bilingual convs / 6,000 msgs, `0.71 MB` raw UTF-8)**: `7,467` unique tokens, `171,519` posting entries, `~18.2 MB` V8 heap delta (per-chat `Set` dedupe + Zipf/Heaps sub-linear vocabulary growth).
  - **Scaling Threshold**: Comfortable for `100–5,000` personal threads; beyond `20,000+` book-length threads, switch postings to `Uint32Array` integer doc IDs, drop prefix expansion, or move to a Web Worker / SQLite FTS5.

### 19.13 SSE Keep-Alive Heartbeat, Mid-Stream Partial Recovery & ASR Resilience (`v2.39.0`)
- **Problem Diagnosed**: Two production failure modes surfaced as Chrome's generic `TypeError: Failed to fetch` (which comes from the browser engine, never our Edge Functions):
  1. *Mid-stream chat cutoff*: Raw `new Response(upstream.body)` emitted zero bytes during quiet reasoning pauses; EdgeOne's front-door proxy / mobile NATs closed idle sockets abruptly with no HTTP status code (`SSL: UNEXPECTED_EOF_WHILE_READING`). In addition, `src/js/chat.js` dropped partial output on non-`AbortError` exceptions instead of persisting it.
  2. *Hung ASR transcription*: `/api/audio` is non-streaming JSON using `EDGE_TIMEOUTS.long` (`300s`); stalled ZenMux ASR workers sent zero bytes until outer proxies dropped the connection, and `src/js/audio.js` had no per-attempt timeout, retry, or cancel abort signal.
- **Line-Safe SSE Keep-Alive Heartbeat (`createHeartbeatStream` in `edge-functions/api/chat.js`)**:
  - Wraps both normal and `400`/`422`-retry SSE streams in a zero-buffering `ReadableStream`.
  - Emits standard W3C SSE comment frames (`: keepalive\n\n`) every `12s` of silence.
  - **Newline-Boundary Invariant**: Only injects heartbeats when `lastByteWasNewline === true` (`chunk[chunk.byteLength - 1] === 0x0a`), guaranteeing a heartbeat never splits a JSON `data: {...}` line mid-frame.
  - Cleans up `setInterval` and calls `reader.cancel()` immediately on downstream cancel/disconnect.
  - Client `pump()` ignores all lines not starting with `data:`, so heartbeats are transparently dropped without touching `content`, `reasoning`, or `tool_calls`.
- **Mid-Stream Partial Preservation & Friendly Errors (`src/js/chat.js`, `src/js/i18n.js`)**:
  - Extracted `persistPartialMessage(markPartial)` in `executeAssistantStream()`: non-`AbortError` failures after any output/reasoning/trace persist `partial: true` to IndexedDB, attach the action toolbar (Copy/Regenerate), and update the footer.
  - Added `formatStreamError(err, hasPartial)` mapping raw browser network strings (`Failed to fetch`, `Load failed`, `NetworkError`, `ERR_INCOMPLETE_CHUNKED_ENCODING`, `ERR_HTTP2_PROTOCOL_ERROR`) to localized notices (`errors.streamInterruptedSaved` / `errors.networkInterrupted`).
- **ASR Bounded Timeout (`25s` Edge / `28s` Client) & 1× Automatic Retry (`edge-functions/api/audio.js`, `src/js/audio.js`)**:
  - Edge handler caps upstream ASR calls via `AbortSignal.timeout(25000)` + `EDGE_TIMEOUTS.short` (`30s` ceiling), returning structured `HTTP 504 { code: 'ASR_TIMEOUT' }` on timeout.
  - Client `transcribeAudio()` enforces a `28s` per-attempt timeout and retries **at most once** (`350ms` backoff) exclusively on timeout, HTTP `5xx`, or transient network drops; never retries on `4xx` or caller `AbortController` cancellation (`AudioRecorder.cancel()` aborts in-flight transcription immediately).

```mermaid
sequenceDiagram
    participant C as Browser (chat.js / audio.js)
    participant E as EdgeOne Edge Function
    participant Z as ZenMux Upstream

    Note over C,Z: Streaming Chat (/api/chat) — SSE Heartbeat
    C->>E: POST /api/chat
    E->>Z: upstreamFetch (EDGE_TIMEOUTS.long: 300s)
    Z-->>E: quiet reasoning pause (>12s)
    E-->>C: : keepalive\n\n (only when lastByteWasNewline)
    Z-->>E: data: {"choices":[...]}
    E-->>C: zero-buffer passthrough (heartbeats ignored by pump)

    Note over C,Z: Non-Streaming ASR (/api/audio) — Timeout + 1x Retry
    C->>E: Attempt 1 (28s client timeout)
    E->>Z: upstreamFetch (25s AbortSignal + 30s short socket)
    Z--xE: hangs >25s
    E-->>C: HTTP 504 { code: "ASR_TIMEOUT" }
    C->>E: Attempt 2 (auto-retry after 350ms)
    E->>Z: fresh upstream worker
    Z-->>E: 200 { text: "..." }
    E-->>C: 200 { text: "..." }
```

- **Mobile Search UX Hardening (`v2.38.3`)**: Added explicit `@media (max-width: 768px)` override defeating `.modal-backdrop` bottom-edge clobbering, `16px` mobile input font-size (preventing iOS zoom), synchronous gesture focus, `window.visualViewport` `--search-vv-height` tracking, touch-scroll keyboard blur, `closeSidebar()` deduplication, empty mobile footer collapse, and touch-safe `:hover` / `.is-active` isolation.

### 19.14 Seamless Dissolving Topbar, Theme-Aware Glows & UX Polish (`v2.39.2` – `v2.40.0`)
- **Seamless Floating Topbar (`v2.40.0`)**: Added `--bg-rgb` (`28,28,30` dark, `250,249,245` light), floated `#topbar` (`position: absolute; border-bottom: none; pointer-events: none;`) over `#thread` and `.plugins-view` (`72px` desktop / `66px` mobile top clearance), painted a 5-stop vertical gradient dissolve veil on `#topbar::before` matching `var(--bg)`, and converted `#burger`, `.model-picker-btn`, `#plugins-back-btn`, and `#settings-btn` into uniform `34px` borderless ghost pills.
- **Theme-Aware Accent Tokens (`v2.39.4`)**: Introduced `--accent-rgb` (`127,119,221` dark, `204,120,92` light), replacing all 39 hardcoded dark-mode `rgba(127,119,221,...)` and `rgba(108,140,255,...)` declarations across `src/styles.css` so `#composer:focus-within` and every glow/ring/highlight adapts cleanly across themes.
- **Sidebar & Think Pill Refinements (`v2.39.2` – `v2.39.6`)**: Shortened `settings.saveSettings` to `Save` / `保存`, removed `scroll-behavior: smooth` from `#thread` for instant chat switching, scoped mobile `.conv-btn.conv-more-btn` (`...`) strictly to `@media (max-width: 768px)` while keeping desktop hover-reveal actions (`display: none` until `:hover`), raised `.param-picker-label` / `#composer .param-picker-btn` `line-height` to `1.35` to stop descender clipping, synced `Think` pill `btn.title` to active level descriptions (strictly without mutating observed `sel.title`), and upgraded `scripts/verify.js` Gate 5 to execute `initApp()`, `initParamPickers()`, `initSettingsPickers()`, and `syncEffort()` against hydrated `src/index.html` DOM nodes under a spec-accurate `MutationObserver` infinite-loop detector.

### 19.15 Cloud Code Sandbox & Downloadable File Artifact Pipeline (`v2.40.1` – `v2.41.2`)
- **Edge Configuration (`../edgeone.json`)**: Added dedicated `agents.sandbox.timeout: 300` while keeping `agents.timeout: 1800` and `agents.idleTimeout: 300` intact for the BYOK proxy.
- **Zero-GB-s Edge Gate & Out-of-Band Auth (`../middleware.js`, `../edge-functions/api/_auth.js`, `../edge-functions/api/internal/verify-token.js`)**:
  - Extended `middleware.js` `config.matcher` to `['/v1/chat/completions', '/api/plugins/sandbox']`, rejecting unauthenticated sandbox requests with `401` at the edge and injecting deterministic `sbx_<sha256[:16]>` `Makers-Conversation-Id` values (or preserving valid caller-supplied IDs for sticky per-conversation VMs).
  - Extracted `verifyUserTokenValue()` in `_auth.js` and exposed `POST /api/internal/verify-token` (protected by constant-time `X-Internal-Secret`) so `agents/` validates web user tokens against EdgeOne KV with bounded local caching (`30s` positive / `5s` negative, max `500`).
- **Sandbox Runtime Endpoint (`../agents/api/plugins/sandbox.js`)**:
  - Empirically probed on the live EdgeOne CubeBox VM (`uid=1000`, `/home/user`, Debian 13, 3 vCPUs, ~4 GB RAM, ~844 MB free disk, Python 3.12 with `numpy`/`pandas`/`scipy`/`matplotlib`/`Pillow`/`openpyxl`/`python-docx`/`xlrd`/`requests`/`playwright`, Node.js 24, `/usr/bin/chromium`, `ffmpeg`, `gs`, `pdftoppm`, and 15 Noto CJK font families).
  - Supports `action: "probe"` (read-only environment diagnostics) and `action: "exec"` (`python`, `bash`, `node`) with base64 script transport, `input_files` mounting into `/home/user/in/` (sanitized flat basenames, max 8 files, `4 MiB`/file, `6 MiB` total), `cwd: /home/user` execution (`5..120s` timeout), and binary-safe base64 extraction of new/modified `/home/user/out/` files plus allowlisted explicit `output_files` (`4 MiB`/file, `6 MiB` total, max 10 files).
- **IndexedDB `v4` Artifact Store (`../src/js/db.js`)**: Added `artifacts` object store (`keyPath: 'id'`, indexes `convId` and `createdAt`) with `putArtifact`, `getArtifact`, `deleteArtifact`, and `deleteArtifactsByConv` (invoked on conversation deletion). Binary `Blob`s are strictly isolated from conversation JSON and LLM message history.
- **Attachment Handoff & Plugin Registration (`../src/js/attachments.js`, `../src/js/app.js`, `../src/js/plugins.js`, `../src/js/chat.js`)**:
  - Transient `_rawFile` references (`<= 4 MiB`) are stripped before persisting `userMsg` and passed once per turn into `code_sandbox` (`defaultEnabled: false`, uncached) so uploaded files are analyzed directly at `/home/user/in/<filename>`.
  - `code_sandbox.execute()` converts returned base64 payloads into IndexedDB `Blob`s via chunked encoding and exposes only `{ id, name, mime, size }` metadata through `getArtifacts()`.
  - `chat.js` collects, deduplicates, live-renders, and persists `msg.artifacts` across normal, partial, and flushed messages.
- **File Artifact Card UI & Shared Badges (`../src/js/ui.js`, `../src/styles.css`, `../src/js/i18n.js`, `../src/js/share.js`)**:
  - `createArtifactsElement()` renders inline image previews (click to lightbox) and minimalist download cards (format badge, filename, byte size, one-click Blob download) with dark/light/mobile responsiveness.
  - Shared static HTML snapshots (`share.js`) display compact read-only `.share-artifact-pill` metadata badges without embedding multi-MB binary payloads.
- **Quota Metering, Lifecycle Semantics & Sliding Renewal (`v2.41.1` – `v2.41.2`)**:
  - Verified against EdgeOne Makers official documentation: Sandbox Total Memory Time is metered as `Memory (GB) x Runtime (seconds)` against the `100,000 GB-s/month` Free Edition quota. Leaving a 4 GB VM alive idle drains `4 GB-s/s`, so static `timeout: 3600` burns ~14,400 GB-s per session (~6–7 sessions/month) whereas `timeout: 300` burns ~1,200 GB-s (~83 short sessions/month).
  - `agents.sandbox.timeout` is a **hard lifetime** rather than an idle timer: once reached, EdgeOne recycles the VM, and the next request carrying the same `Makers-Conversation-Id` cold-boots (~10s) a completely clean VM sharing no filesystem or installed-package state with the previous instance. Exported deliverables remain safe permanently in client IndexedDB `artifacts`.
  - Instance controls confirmed on `context.sandbox`: `getInfo()` returns `{ instanceId, expiresAt }`, and `extendTimeout(seconds)` accepts positive integer **seconds** (unlike upstream E2B JS `setTimeout(ms)`). `sandbox.js` implements threshold-gated renewal: after workspace preparation, it inspects `expiresAt` (parsing ISO strings, Unix seconds, or Unix ms) and calls `await sandbox.extendTimeout(300)` **only when `< 180s` remain**, preventing TTL stacking during rapid calls while keeping active multi-turn sessions alive.
- **E2B Exit Normalization, Quiet LLM Error Routing & SSE Hardening (`v2.41.1` – `v2.41.2`)**:
  - `runSandboxCommand()` catches `CommandExitError` across `err`, `err.result`, `err.cause`, and exit-code message patterns, returning HTTP `200 { ok: true, exitCode, stdout, stderr }` and preserving Step 3 cleanup and artifact export.
  - `code_sandbox` defines `silentErrorToast: true` and forwards combined `error — detail` straight to the LLM (logging via `console.warn`), allowing silent self-healing without jarring bottom toast notifications.
  - `edge-functions/api/chat.js` polls SSE heartbeats on a sub-interval (`Math.max(10, Math.min(3000, Math.floor(intervalMs / 3)))`) with `10s` silence threshold to eliminate `24s` aliasing gaps and omits the forbidden HTTP/2 `Connection: keep-alive` header.
  - `src/js/chat.js` emits `tool_calls` deltas in `pump()` to show clean `"Writing script…"` / `"正在编写脚本…"` progress without raw byte counts, retries pre-first-byte transient network drops once (`400ms`), and cleans up lingering `running` steps on error.

### 19.16 Modern Web Platform & UX Modernization (`v2.42.0` – `v2.42.7`)
- **Governance & Browser Support (`../AGENTS.md` §1.4)**: Baseline Widely Available platform APIs are adopted natively; Newly/Limited Availability APIs use zero-dependency progressive enhancement (no external polyfill packages) while maintaining iOS Safari and Capacitor WebView parity.
- **Security, IME Safety & Resource Discipline (`../src/js/state.js`, `../src/js/app.js`, `../src/js/share.js`, `../src/js/updater.js`, `../src/js/attachments.js`, `../src/js/plugins.js`, `../src/js/audio.js`, `../src/js/tts.js`)**:
  - `isImeComposing(e)` gates all Enter/Escape submission handlers (preventing premature CJK commits on Safari/WebKit).
  - `isSafeUrl()` validates rendered hyperlinks and image sources; `isNewerVersion()` enforces strict semver; `ZENCHAT_SNAPSHOT_IMPORT` `postMessage` enforces exact `window.location.origin`.
  - PDF.js 3.11.174 loads with verified SHA-384 Subresource Integrity (`crossOrigin="anonymous"`), releases documents via `pdf.destroy()`, and zeroes temporary canvas buffers.
  - All plugin and audio fetches enforce `AbortSignal` timeouts; TTS audio cache enforces an LRU cap (`20` entries) and revokes active object URLs; thread blob URLs are revoked via `revokeThreadObjectUrls()`.
- **Modern CSS, Color Scheme & Adaptive Layout (`../src/styles.css`, `../src/admin.css`, `../src/index.html`, `../src/admin.html`, `../src/js/theme.js`)**:
  - Added `<meta name="color-scheme" content="light dark">`, `<meta name="text-scale" content="scale">`, anti-FOUC theme meta sync, `light-dark()` tokens, scoped `:root[data-theme="light"]` overrides (with `data-theme-option` theme pills preventing selector collisions in Dark Mode), universal `* { scrollbar-width: thin; }` with `scrollbar-color` / `scrollbar-gutter: stable` and WebKit fallback, inset picker list padding (`6px`), descender-safe `.model-picker-label` line height, `100dvh`, full `env(safe-area-inset-*)` padding, container queries (`main-pane`, `plugins-pane`), `field-sizing: content` with `autoGrow()` fallback, `::details-content` intrinsic disclosure transitions, `content-visibility: auto` on long lists, `prefers-reduced-motion`, and `forced-colors` support.
  - Eliminated all `transition: all` declarations and deduplicated redundant spinner/pulse `@keyframes`.
- **Dedicated Settings Page, Native Top Layer Modals & Accessibility (`../src/js/ui.js`, `../src/js/app.js`, `../src/js/admin.js`, `../src/js/share.js`, `../src/admin.css`)**:
  - Migrated Settings from a nested modal dialog to a dedicated two-column `.settings-view` workspace page (`state.activeView = 'chat' | 'plugins' | 'settings'`) featuring a sticky category rail (`General`, `Personalization`, `Voice`, `About`) collapsing to a horizontal pill strip on mobile, flat hairline group headings, borderless horizontal rows, and dead legacy `.settings-modal` / `.settings-modal-footer` CSS cleanup. Aligned both `.plugins-view` and `.settings-view` top clearance to `84px` desktop / `76px` mobile (`+ env(safe-area-inset-top, 0px)`) to clear `#topbar::before`.
  - Migrated modal dialogs and confirmation prompts across SPA and Admin Console (`#search-modal`, `#lightbox`, `#confirm-dialog`, `#edit-modal`, `#edit-apikey-modal`, `#admin-confirm-dialog`) to native `<dialog closedby="any">` with pointer-bounds light-dismiss fallback, explicit `:not([open])` `display: none !important; pointer-events: none` containment, and entry-only `@starting-style` transitions for instant, jump-free `Escape` dismissal; upgraded `#toast` to `popover="manual"`.
  - Configured settings picker panels as `popover="auto"` with CSS Anchor Positioning (`position-area: block-end span-inline-start`) so right-aligned `.settings-row` dropdowns align flush with their trigger buttons and `Escape` closes only the active picker without leaving Settings.
  - Added global shortcuts (`Cmd/Ctrl+K` Search Palette, `Cmd/Ctrl+Shift+O` New Chat), roving `tabindex` + Arrow/Home/End keyboard navigation across Admin tabs, model picker, and parameter pickers, native `switch` + `role="switch"` on toggle inputs, keyboard-operable `.conv`/`.memory-item-content`/`.msg-share-overlay` controls, and `inert` + focus restoration on the mobile sidebar drawer.
- **Incremental Streaming Markdown, Reading UX & Performance (`../src/js/markdown.js`, `../src/js/chat.js`, `../src/js/app.js`, `../src/js/audio.js`)**:
  - `inline()` protects code spans, images, and links prior to emphasis regexes; `renderMd()` closes unclosed trailing fences during streaming, wraps tables in `.md-table-wrap`, and emits `.md-code-block` headers with delegated clipboard copy and `role="status"` announcements.
  - `chat.js` incrementally commits completed Markdown blocks during streaming (keeping user selections and `<pre>` horizontal scroll intact), respects `state.userScrolledUp` with `#scroll-to-bottom-btn` (`.is-visible` / `.has-new`), and renders inline Retry controls on failed/partial responses.
  - `setActiveView()` uses progressive `document.startViewTransition()` with focus routing; `renderConvList()` and `renderThread()` batch DOM insertion via `DocumentFragment`; model/plugins search inputs debounce at `60ms`; `el.model` `change` skips re-rendering non-empty threads; `audio.js` uses `ResizeObserver` canvas sizing, caches theme outside rAF, pauses on `document.hidden` / reduced motion, and cleans up recordings on `pagehide`.

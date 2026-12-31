<div align="center">
  <img src="./src/assets/icon.png" width="96" height="96" alt="ZenMux Chat Logo" style="border-radius: 20px; box-shadow: 0 8px 24px rgba(0,0,0,0.15);">
  <h1>ZenMux Chat</h1>
  <p><b>A fast, elegant, and private AI chat workstation powered by ZenMux & Tencent Cloud EdgeOne</b></p>
  <p>
    <a href="#quick-start">Quick Start</a> •
    <a href="#key-features">Features</a> •
    <a href="#deployment-guide">Deploy</a> •
    <a href="#中文说明">中文说明</a>
  </p>
</div>

---

## Overview

**ZenMux Chat** is a lightweight, all-in-one AI chat workstation designed for personal use. Deployable on **Tencent Cloud EdgeOne Pages**, it gives you high-speed, direct access to the world's leading AI models (OpenAI, Anthropic Claude, DeepSeek, Google Gemini, Qwen, and more) with zero proxy requirements, built-in search tools, and natural voice interaction.

---

## Key Features

* **Direct Access Everywhere**: High-speed, stable connections across global and mainland networks without proxy configuration.
* **Modular Plugin & Tool Ecosystem**: Toggle specialized tools dynamically:
  - **Live Web Search** (AnySearch)
  - **Yuanbao Search** (Tencent Cloud WSA SearchPro real-time web retrieval)
  - **Deep Web Extraction** (Firecrawl v2 for dynamic React and SPA sites)
  - **Semantic Scholar** (200M+ academic papers and citation graph)
  - **OpenAlex Knowledge Base** (250M+ global scientific works, DOI and open-access PDFs)
  - **Wikipedia Knowledge Base** (60M+ encyclopedia articles, concept definitions, and historical facts)
  - **Global News** (NewsAPI for 80,000+ international news outlets)
  - **Global Weather** (Open-Meteo real-time conditions and 7-day forecasts)
  - **GitHub Explorer** (Repository metrics, releases, issues, and trending discovery)
  - **Global Financial Market** (CoinGecko crypto, global fiat exchange rates, and US stock quotes)
  - **Code & Math Sandbox** (In-browser isolated sandbox for exact arithmetic, compound calculations, and algorithmic verification)
  - **Yuanbao Web Fetch** (Tencent Cloud WSA FetchBasic for full-text Markdown, tables, images, links, and online PDF parsing; inactive by default until the sub-service is activated in the console)
* **Native Image Generation Studio**: Choose image-capable models (e.g. gpt-image-2, FLUX) to morph the interface into an image creation studio with custom aspect ratios (1:1, 3:2, 2:3), rendering quality, transparent PNG backgrounds, and zero-cloud-trace IndexedDB local persistence.
* **Personalized Custom Instructions**: Tell the AI your background, favorite writing style, or preferred format so it automatically follows your preferences in every conversation.
* **Smart Long-Term Memory**: The AI remembers your enduring habits, ongoing projects, and background across conversations. You can easily review, click to modify, or clear your memories at any time in Settings.
* **Configurable Dual-Engine TTS & Inline Waveform Cloud ASR**: Listen to responses with natural neural speech (OpenAI TTS-1, Gemini, Qwen, Grok) or zero-cost offline browser synthesis; dictate prompts via one-tap inline scrolling-waveform recording (`✕` cancel, `■` stop & insert text, `↑` transcribe & send) backed by Cloud ASR (`Qwen-Audio-3.1-ASR-Flash` default, Doubao, Qwen3, MiMo, Grok Voice STT, OpenAI GPT Transcribe, and `Meta Muse Voice Transcribe 1.0`) with client-side VAD silence filtering.
* **Streamlined Sidebar, Dedicated Plugins Page & Pill Composer**: Borderless sidebar navigation (`New chat` and `Plugins` opening a full-height 2-column Plugins workspace page with search/filter instead of a popup modal), collapsible `Pinned` and `Recents` conversation sections with per-chat pinning, uniform `34px` topbar controls, lean rounded pill composer (`Attach`, `Input`, chevron-free `Think` pill with 6-step effort slider popover, `Voice`, circular upward-arrow `Send`/`Stop`), right-aligned model capability pills, and one-tap model ID copying.
* **Automatic 80% Non-Destructive Context Compaction**: Monitors turn token utilization and automatically summarizes older messages once approaching 80% of the active model's context window while keeping recent turns verbatim and preserving the full thread behind a collapsible compaction divider.
* **Editorial Turn Layout & Collapsible Activity Timeline**: Avatar-free conversation layout with right-aligned user bubbles and full-width assistant prose, a collapsed-by-default `Worked for Xs` activity header expanding into a vertical hairline timeline with collapsible `Thought` steps and distinct monochrome per-tool icons, plus a compact bottom-right `Sources` pill and drawer.
* **Images, Documents & Code**: Drag-and-drop support for images (`png`, `jpg`, `webp`, `gif`, etc.), rich documents (`PDF`, `DOCX`, `PPTX`, `XLSX` with zero-dependency client-side text and embedded/visual page image extraction), binary-file guarding, and 40+ code file formats.
* **Real-Time Token Usage Metrics**: Transparent tracking of prompt, completion, and reasoning token consumption per conversational turn.
* **One-Click Conversation Sharing**: Generate clean, shareable web links for any conversation turn with customizable expiration dates (1, 7, 30, 90 days, or permanent), preserving full markdown formatting, thinking processes, and images. Seamlessly integrates with native mobile share sheets to send rich preview cards directly to WeChat, Telegram, and X (Twitter). Recipients can view on any device or import the conversation into their own ZenChat with one click.
* **Progressive Web App (PWA) & Mobile APK**: Install directly to your home screen on iOS and Android with full-screen standalone experience, offline shell caching, or compile into a native Android APK via Capacitor.
* **Multi-Thread Concurrent Streaming & Draft Preservation**: Switch threads or start new chats seamlessly while responses continue streaming in the background via per-conversation session isolation, frozen per-turn configuration snapshots, sidebar activity/unread indicators, per-thread unsent input drafts, and zero-overhead `visibilitychange`/`pagehide` partial-response checkpointing to IndexedDB.
* **Isolated TTL Tool Result Cache**: Deduplicates repeated plugin API calls (web search, webpage extraction, Wikipedia, scholar, GitHub, weather, news, finance) inside a dedicated bounded IndexedDB `tool_cache` store (`200`-entry cap, per-tool freshness TTLs, expired-first pruning) without storing raw `role: "tool"` payloads in conversation history.
* **Private & Safe**: Chat history is stored locally in your browser (IndexedDB). API keys are encrypted securely on the edge server and never exposed to the client.
* **Enterprise-Grade Access Governance**: Dedicated Admin Console (`admin.html`) backed by Tencent Cloud EdgeOne Key-Value (KV: `ZENMUX_CHAT`) storage and in-memory V8 isolate caching. Create, enable, or revoke both 8-character web access tokens and high-entropy `zm_sk_*` OpenAI-compatible API keys independently with zero external database configuration.
* **OpenAI-Compatible BYOK API Gateway**: Exposes `POST /v1/chat/completions` via EdgeOne Makers Agents Runtime (up to 30-minute single-turn timeout, warm sticky containers, transparent SSE & JSON streaming) and `GET /v1/models` via Edge Functions (`EDGE_TIMEOUTS.short`, zero Agents `GB-s` overhead), fronted by `middleware.js` early validation and Edge KV API key authentication so external OpenAI-compatible clients and SDKs can connect using `Base URL: https://<your-domain>/v1`.
* **Zero Infrastructure Cost**: Hosted on Tencent Cloud EdgeOne Pages serverless infrastructure.

---

## Quick Start & Deployment Guide

### 1. Fork or Clone this Repository
```bash
git clone https://github.com/xinasuka/zenmux-chat.git
```

### 2. Deploy on Tencent Cloud EdgeOne Pages
1. Log in to [Tencent Cloud EdgeOne](https://edgeone.ai/) (or EdgeOne International).
2. Create a Key-Value (KV) Namespace named `ZENMUX_CHAT` in EdgeOne Console and bind it to your Pages project with variable name `ZENMUX_CHAT`.
3. Navigate to **Pages** -> **New Project** -> Link your GitHub repository.
4. Configure the following **Environment Variables**:
   - `ADMIN_TOKEN`: Master secret password for accessing the `/admin.html` console to generate and manage user tokens.
   - `ZENMUX_API_KEY`: Your API Key from [ZenMux](https://zenmux.ai).
   - `HERENOW_API_KEY` *(Optional)*: Your API Key from [here.now](https://here.now) for publishing one-click shareable conversation snapshot web pages.
   - `ANYSEARCH_API_KEY` *(Optional)*: Your API Key from AnySearch for real-time web search.
   - `WSA_API_KEY` *(Optional)*: Your API Key from Tencent Cloud Yuanbao Search (WSA) for both Yuanbao Search and Yuanbao Web Fetch.
   - `FIRECRAWL_API_KEY` *(Optional)*: Your API Key from [Firecrawl](https://firecrawl.dev) for deep React/SPA webpage extraction.
   - `FINNHUB_API_KEY` *(Optional)*: Your API Key from [Finnhub.io](https://finnhub.io) for US/global stock quotes.
   - `OPENALEX_API_KEY` *(Optional)*: For enhanced OpenAlex academic search rate limits.
   - `NEWSAPI_KEY` *(Optional)*: Your API Key from [NewsAPI.org](https://newsapi.org) for international breaking news.
   - `SEMANTIC_SCHOLAR_KEY` *(Optional)*: For enhanced Semantic Scholar search rate limits.
   - `GITHUB_TOKEN` *(Optional)*: For higher GitHub API rate limits.
5. Click **Deploy**.
6. Visit `https://<your-domain>/admin.html`, log in with your `ADMIN_TOKEN`, and issue access tokens for your users.

### 3. Mobile (Android & iOS)

* **Android App**: Download the pre-built, signed APK directly from [GitHub Releases](https://github.com/xinasuka/zenmux-chat/releases) and install it on your device.
* **Progressive Web App (PWA)**:
  - **iOS (Safari)**: Open your ZenChat URL, tap the **Share** icon, and select **Add to Home Screen** for a standalone, full-screen experience.
  - **Android (Chrome)**: Open the URL, tap the browser menu, and select **Install App** or **Add to Home Screen**.
* **Build from Source (Optional)**:
  ```bash
  npm run build:apk
  ```
  The compiled APK will be generated in `android/app/build/outputs/apk/debug/`.

---

<br>

<div align="center" id="中文说明">
  <h2>中文说明</h2>
  <p><b>轻量、优雅、零成本的个人 AI 聊天工作站</b></p>
</div>

**ZenMuxChat** 专为个人日常使用打造，基于 **腾讯云 EdgeOne Pages** 无服务器架构托管。无需代理工具，即可高速直连 ZenMux 聚合的全球顶尖 AI 模型（DeepSeek-V3/R1、Claude 3.7/3.5、GPT-4o/o1/o3、通义千问等）。

### 核心亮点

1. **高速直连**：腾讯云全球边缘节点加速，告别繁琐的网络代理配置。
2. **可插拔插件工具库**：支持随心开启或关闭专属扩展工具：
   - **实时全网搜索** (AnySearch)
   - **元宝搜索** (腾讯云 WSA SearchPro 高质量中文与全网实时搜索)
   - **深度网页抓取** (Firecrawl v2 解析 React/SPA 动态站点)
   - **Semantic Scholar 文献检索** (检索 2 亿+ 论文与引用)
   - **OpenAlex 学术智库** (检索 2.5 亿+ 全球开放科研作品与 DOI)
   - **维基百科权威知识库** (Wikimedia 免 Key 检索 6,000 万+ 百科词条与概念定义)
   - **全球时事新闻** (NewsAPI 检索 80,000+ 国际权威媒体时事快讯)
   - **全球精准气象** (Open-Meteo 免 Key 实时天气与 7 日预报)
   - **GitHub 开源探索** (GitHub REST API 探索热门榜单、Star、Release 与技术栈)
   - **全球金融市场** (CoinGecko 加密货币、全球法定汇率换算与美股实时行情)
   - **代码与数学沙盒** (浏览器隔离沙盒免 Key 零延迟运行 JavaScript，验证高精度算术与算法推导)
   - **元宝网页解析** (腾讯云 WSA FetchBasic 解析网页与在线 PDF 正文 Markdown、表格、图片与子链；默认未启用，待控制台开通对应子服务后开放)
3. **原生生图创作工作台**：切换至具有生图能力的大模型（如 gpt-image-2、FLUX）时，输入控制台自适应展开比例尺寸（1:1、3:2、2:3）、精度画质与透明背景设置；图片以二进制 Blob 原生持久化在浏览器 IndexedDB 中，秒开加载且完全不留云端存储痕迹。
4. **个性化设定 (Custom Instructions)**：告诉 AI 你的身份背景、常用偏好或期望的回答风格，AI 在每次对话中都会自动遵循。
5. **智能长期记忆 (Long-Term Memory)**：AI 会在聊天中自动记住关于你的重要习惯和背景，跨会话持续生效。你可以在设置中随时查看、点击直接修改或清空所有记忆。
6. **现代对话排版与可折叠活动时间线**：去除方形头像，采用右对齐用户气泡与全宽助手正文排版；默认折叠的 `已处理 X 秒` 状态栏展开后呈现垂直发丝线时间线，内含默认折叠的 `思考` 节点与各工具专属单色图标，参考来源收敛至回答右下角的紧凑徽章与展开抽屉。
7. **双向语音交互**：支持双引擎语音朗读（可自由配置 OpenAI、Gemini、通义千问、Grok 等云端拟真大模型或零消耗本地引擎，支持毫秒级进度拖拽与倍速切换），以及单击启动的极简内联滚动波形录音条（`✕` 取消、`■` 停止并转入输入框、`↑` 转录并直接发送），基于大模型云端 ASR（`Qwen-Audio-3.1-ASR-Flash` 默认、豆包、Qwen3、MiMo、Grok Voice STT、OpenAI GPT Transcribe 与 `Meta Muse Voice Transcribe 1.0`）与端侧 VAD 智能静音切除。
8. **极简侧边栏导航、独立插件管理页与胶囊输入栏**：将`插件`迁移至侧边栏`新建对话`下方并升级为独立全屏插件管理页（支持搜索筛选、双列卡片与一键启停，告别弹窗遮罩），会话列表支持可折叠`置顶`与`最近`分组及单条置顶/取消置顶，顶栏控件统一为 `34px` 等高；输入栏回归极简胶囊布局（附件 → 输入框 → 无箭头`思考`胶囊及 6 档滑块 → 语音 → 圆形`↑`发送按钮），同时支持模型 ID 一键复制与能力标签右对齐。
9. **自动 80% 无损上下文压缩**：会话接近当前模型上下文窗口 80% 时自动摘要早期对话并保留最近轮次原文，完整聊天记录无损展示并附可折叠压缩分割线。
10. **多模态与富文档解析**：支持图片上传、40+ 种常用编程语言与文档附件，以及全浏览器端零依赖解析 `PDF`、`DOCX`、`PPTX`、`XLSX` 的结构化文本与内嵌/视觉页面图像（附带二进制文件防乱码保护）。
11. **Token 用量与消耗透明追踪**：每轮对话均支持直观查看 Prompt 输入、Completion 输出及深度推理的精确 Token 消耗指标。
12. **一键对话快照与原生分享**：支持将任意轮次的精彩问答一键发布为在线网页，支持自选有效期（1天、7天、30天、90天或永久有效），完整保留排版、思考过程与配图。一键唤起手机系统分享，发送至微信、Telegram、X (Twitter) 等社交平台时自动呈现精美预览大卡片；好友无需注册即可直接浏览，或一键导入到自己的 ZenChat 中继续追问。
13. **PWA 与 Android APK 原生编译**：支持一键添加到 iOS 与 Android 桌面作为独立全屏应用使用；同时内置 Capacitor 工具链，支持一行命令编译生成独立的 Android APK 安装包。
14. **多租户口令与 API 密钥管理后台**：内置基于腾讯云 EdgeOne 边缘键值存储（KV: `ZENMUX_CHAT`）的管理后台 (`admin.html`)，支持独立签发、禁用或删除网页 8 位访问口令与高熵 `zm_sk_*` 外部 API 密钥，零外部数据库依赖。
15. **多线程并发流式对话与草稿保护**：基于按会话隔离的流式会话映射（`activeSessions`）、单轮配置快照冻结、侧边栏后台生成/未读完成指示灯与独立输入草稿缓存，可在生成回答期间自由切换或新建对话；并在切出或关闭标签页（`visibilitychange` / `pagehide`）时按需向 IndexedDB 写入 `partial` 断点快照，避免意外中断丢失已返回内容。
16. **独立 TTL 工具结果缓存 (`tool_cache`)**：将可缓存插件调用（联网搜索、网页抓取、百科、学术、GitHub、天气、新闻、金融）的返回结果写入独立的 IndexedDB `tool_cache` 对象仓库（按工具配置差异化 TTL，上限 `200` 条自动清理过期与最旧条目），在不污染会话历史与跨模型兼容性的前提下复用结果并减少外部 API 调用。
17. **OpenAI 兼容 API 网关 (`/v1/chat/completions`, `/v1/models`)**：`POST /v1/chat/completions` 基于 EdgeOne Makers Agents Runtime（支持单轮最长 30 分钟超时、会话粘性热实例与原生 SSE 流式透传，结合 `middleware.js` 边缘前置校验与 KV 旁路鉴权）；`GET /v1/models` 运行于 Edge Functions 边缘节点（零 Agents `GB-s` 消耗），为外部 BYOK 客户端及 OpenAI SDK 提供标准 `https://<你的域名>/v1` 接入能力。
18. **隐私与安全**：对话数据保存在本地浏览器中，API 密钥加密存放在边缘端，绝不泄露给前端。
19. **零服务器成本**：借助 EdgeOne Pages 免费额度，个人日常使用 0 服务器费用。

### 极速部署指南

1. **获取代码**：Fork 本项目到你的 GitHub 账户。
2. **创建 KV 命名空间**：在腾讯云 EdgeOne 控制台「边缘函数/边缘键值存储 KV」中创建命名空间 `ZENMUX_CHAT`，并在 Pages 项目中绑定变量名 `ZENMUX_CHAT`。
3. **连接 EdgeOne**：在 [腾讯云 EdgeOne 控制台](https://edgeone.ai/) 新建 Pages 项目并绑定该仓库。
4. **配置环境变量**：
   - `ADMIN_TOKEN`：管理员主控密码（用于登录 `/admin.html` 生成和管理用户口令）。
   - `ZENMUX_API_KEY`：[ZenMux.ai](https://zenmux.ai) 平台的 API Key。
   - `HERENOW_API_KEY`（可选）：[here.now](https://here.now) 平台的 API Key，用于开启一键发布对话快照在线分享网页。
   - `ANYSEARCH_API_KEY`（可选）：联网检索服务的 API Key。
   - `WSA_API_KEY`（可选）：腾讯云元宝搜索 (WSA) 服务的 API Key，同时供「元宝搜索」与「元宝网页解析」使用。
   - `FIRECRAWL_API_KEY`（可选）：[Firecrawl](https://firecrawl.dev) 深度网页抓取服务的 API Key。
   - `FINNHUB_API_KEY`（可选）：[Finnhub.io](https://finnhub.io) 美股与股票行情 API Key。
   - `OPENALEX_API_KEY`（可选）：OpenAlex 学术检索 API Key。
   - `NEWSAPI_KEY`（可选）：[NewsAPI.org](https://newsapi.org) 新闻检索 API Key。
   - `SEMANTIC_SCHOLAR_KEY`（可选）：学术检索 API Key。
   - `GITHUB_TOKEN`（可选）：GitHub API Token。
5. **一键部署**：点击部署，完成首次构建。
6. **分配访问口令**：在浏览器中打开 `https://<你的域名>/admin.html`，输入 `ADMIN_TOKEN` 登录管理后台，为使用者生成访问口令，用户凭口令即可进入主站畅快使用。

### 移动端（Android 与 iOS）

* **Android 客户端**：前往 [GitHub Releases](https://github.com/xinasuka/zenmux-chat/releases) 下载官方签名的正式版安装包（APK）并在手机上直接安装。
* **渐进式 Web 应用 (PWA)**：
  - **iOS (Safari 浏览器)**：访问站点，点击分享按钮并选择「添加到主屏幕」即可作为全屏独立应用使用，永不过期。
  - **Android (Chrome 浏览器)**：访问站点，点击浏览器菜单选择「添加到主屏幕」或「安装应用」。
* **源码编译（可选）**：
  ```bash
  npm run build:apk
  ```
  编译完成的安装包生成于 `android/app/build/outputs/apk/debug/`。

---

## License
Apache License 2.0. See [LICENSE](LICENSE) for details.

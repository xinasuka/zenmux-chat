<div align="center">
  <img src="./src/assets/icon.png" width="96" height="96" alt="ZenMux Chat Logo" style="border-radius: 20px; box-shadow: 0 8px 24px rgba(0,0,0,0.15);">
  <h1>ZenMux Chat</h1>
  <p><b>A fast, private, ready-to-deploy personal AI chat app</b></p>
  <p>
    <a href="#features">Features</a> •
    <a href="#deploy">Deploy</a> •
    <a href="#mobile">Mobile</a> •
    <a href="#中文说明">中文说明</a>
  </p>
</div>

---

## Overview

**ZenMux Chat** is a lightweight personal AI workspace hosted on **Tencent Cloud EdgeOne Pages**. Deploy it in a few minutes to chat directly with leading AI models (OpenAI, Anthropic Claude, DeepSeek, Google Gemini, Qwen, and more) with no proxy required, optional web search tools, voice input/output, and full browser-side privacy.

---

## Features

* **Direct Access, No Proxy Needed**: Connect smoothly from both global and mainland networks.
* **Built-In Plugins & Tools**: Open **Plugins** in the sidebar to turn tools on or off anytime:
  - **Web Search** (AnySearch)
  - **Yuanbao Search** (Tencent Cloud WSA)
  - **Deep Web Reading** (Firecrawl)
  - **Academic Search** (Semantic Scholar & OpenAlex)
  - **Wikipedia**, **Global News**, **Weather**, **GitHub Explorer**, and **Financial Markets**
  - **Code & Math Runner** (run quick calculations and snippets right in your browser)
  - **Yuanbao Web Fetch** (inactive by default until enabled in the Tencent Cloud console)
* **Image Generation Studio**: Switch to an image model (such as GPT Image or FLUX) to pick aspect ratios, quality, and transparent backgrounds directly in the chat bar.
* **Voice Input & Read-Aloud**: Tap once to dictate with a clean live waveform bar, or listen to any reply using cloud voices or your browser's built-in speech.
* **Images, Documents & Code Uploads**: Drag and drop images, PDFs, Word, PowerPoint, Excel, and code files into any conversation.
* **Custom Instructions & Memory**: Set your preferred writing style and let the assistant remember key details across chats. Review, edit, or clear memories anytime in Settings.
* **Clean, Effortless Workspace**: Organize chats with collapsible **Pinned** and **Recents** sections, search past titles and messages instantly (`Ctrl+K` / `⌘K` or the sidebar search icon) and jump straight to the matching reply, adjust thinking depth with a simple slider, expand or collapse reasoning and tool steps, let conversations auto-name after the first turn, auto-summarize very long threads, and switch freely between chats while replies keep generating.
* **One-Click Conversation Sharing**: Publish clean share links with custom expiration dates and rich preview cards for WeChat, Telegram, and X. Anyone with the link can read or import the chat into their own ZenChat.
* **OpenAI-Compatible API Access**: Create dedicated API keys in the Admin Console to connect external apps (such as Claude Code, Codex, Cursor, or OpenAI SDKs) using `https://<your-domain>/v1`.
* **Private & Multi-User Ready**: Your chat history stays on your own device, and your API keys stay on the server. Use `/admin.html` to create, disable, or revoke user passcodes and API keys.
* **Mobile Ready**: Install as a home-screen app (PWA) on iOS/Android, or use the Android APK.

---

## Deploy

### 1. Fork or Clone
```bash
git clone https://github.com/xinasuka/zenmux-chat.git
```

### 2. Deploy on Tencent Cloud EdgeOne Pages
1. Sign in to [Tencent Cloud EdgeOne](https://edgeone.ai/).
2. Create a Key-Value (KV) namespace named `ZENMUX_CHAT`, and bind it to your Pages project with variable name `ZENMUX_CHAT`.
3. Go to **Pages** -> **New Project** and connect your GitHub repository.
4. Add your **Environment Variables**:

   **Required**
   - `ADMIN_TOKEN`: Password for logging in to `/admin.html` to manage passcodes and API keys.
   - `ZENMUX_API_KEY`: Your API key from [ZenMux](https://zenmux.ai).

   **Optional**
   - `HERENOW_API_KEY`: [here.now](https://here.now) API key for one-click shareable web links.
   - `ANYSEARCH_API_KEY`: AnySearch API key for live web search.
   - `WSA_API_KEY`: Tencent Cloud Yuanbao Search (WSA) API key.
   - `FIRECRAWL_API_KEY`: [Firecrawl](https://firecrawl.dev) API key for deep webpage reading.
   - `FINNHUB_API_KEY`: [Finnhub.io](https://finnhub.io) API key for stock quotes.
   - `OPENALEX_API_KEY`: Higher rate limits for OpenAlex academic search.
   - `NEWSAPI_KEY`: [NewsAPI.org](https://newsapi.org) API key for global news.
   - `SEMANTIC_SCHOLAR_KEY`: Higher rate limits for Semantic Scholar.
   - `GITHUB_TOKEN`: Higher rate limits for GitHub Explorer.

5. Click **Deploy**.
6. Visit `https://<your-domain>/admin.html`, sign in with `ADMIN_TOKEN`, and create access passcodes (or API keys) for yourself and other users.

---

## Mobile

* **Android APK**: Download the pre-built APK from [GitHub Releases](https://github.com/xinasuka/zenmux-chat/releases).
* **PWA (iOS & Android)**: Open your deployed site in Safari or Chrome and choose **Add to Home Screen** / **Install App**.
* **Build APK from Source (Optional)**:
  ```bash
  npm run build:apk
  ```
  The APK is output to `android/app/build/outputs/apk/debug/`.

---

## Technical Documentation

For system architecture, API details, and contributor guidelines, see [design/arch.md](./design/arch.md) and [AGENTS.md](./AGENTS.md).

---

<br>

<div align="center" id="中文说明">
  <h2>中文说明</h2>
  <p><b>轻量、隐私、开箱即用的个人 AI 聊天工作站</b></p>
</div>

**ZenMux Chat** 是一款可部署在 **腾讯云 EdgeOne Pages** 上的个人 AI 聊天应用。几分钟即可完成部署，无需代理工具，直连全球主流大模型（OpenAI、Claude、DeepSeek、Gemini、通义千问等），支持常用联网插件、语音交互与多端使用。

### 核心亮点

1. **高速直连**：海内外均可流畅访问，告别繁琐代理配置。
2. **常用插件随心开关**：在侧边栏打开「插件」页面即可按需启用或关闭：
   - **实时全网搜索**（AnySearch）
   - **元宝搜索**（腾讯云 WSA）
   - **深度网页抓取**（Firecrawl）
   - **学术文献检索**（Semantic Scholar 与 OpenAlex）
   - **维基百科**、**全球新闻**、**天气预报**、**GitHub 探索** 与 **金融市场行情**
   - **代码与数学沙盒**（在浏览器内快速验证计算与脚本）
   - **元宝网页解析**（默认未启用，待腾讯云控制台开通对应服务后开放）
3. **生图创作模式**：切换至生图模型（如 GPT Image、FLUX）后，可直接选择画面比例、画质与透明背景。
4. **语音听写与朗读**：单击开启极简波形语音输入；支持云端拟真音色或浏览器本地语音朗读回复。
5. **图片、文档与代码上传**：支持拖拽上传图片、PDF、Word、PowerPoint、Excel 以及各类代码文件。
6. **个性化设定与长期记忆**：自定义回答偏好，AI 可跨对话记住常用背景，并支持在设置中随时查看、修改或清空。
7. **简洁顺手的对话体验**：侧边栏支持可折叠的「置顶」与「最近」分组；支持点击侧边栏顶栏搜索图标（或按 `Ctrl+K` / `⌘K`）秒级检索历史标题与消息并直接跳转至匹配段落；支持滑块调节思考强度、展开/折叠思考与工具步骤、首轮自动生成标题、长对话自动摘要，并可在生成期间自由切换其他对话。
8. **一键分享对话**：将任意问答发布为在线网页链接，自选有效期并自动生成微信、Telegram、X 预览卡片，对方可直接浏览或一键导入自己的 ZenChat。
9. **兼容 OpenAI 接口接入**：可在管理后台签发专用 API 密钥，供 Claude Code、Codex、Cursor 或 OpenAI SDK 等外部工具通过 `https://<你的域名>/v1` 调用。
10. **隐私与多用户管理**：聊天记录保存在本地浏览器，API 密钥仅存放在服务端；通过 `/admin.html` 随时创建、停用或删除访问口令与 API 密钥。
11. **多端支持**：支持 iOS / Android 添加到主屏幕（PWA），并提供可直接安装的 Android APK。

### 极速部署指南

1. **Fork 或克隆仓库**：
   ```bash
   git clone https://github.com/xinasuka/zenmux-chat.git
   ```
2. **创建 KV 命名空间**：在腾讯云 EdgeOne 控制台创建名为 `ZENMUX_CHAT` 的 KV 命名空间，并在 Pages 项目中以变量名 `ZENMUX_CHAT` 绑定。
3. **新建 Pages 项目**：登录 [腾讯云 EdgeOne 控制台](https://edgeone.ai/)，关联你的 GitHub 仓库。
4. **配置环境变量**：

   **必填**
   - `ADMIN_TOKEN`：登录 `/admin.html` 管理后台的管理员密码。
   - `ZENMUX_API_KEY`：[ZenMux](https://zenmux.ai) 平台的 API Key。

   **可选**
   - `HERENOW_API_KEY`：[here.now](https://here.now) API Key，用于一键生成在线分享链接。
   - `ANYSEARCH_API_KEY`：AnySearch 联网搜索 API Key。
   - `WSA_API_KEY`：腾讯云元宝搜索（WSA）API Key。
   - `FIRECRAWL_API_KEY`：[Firecrawl](https://firecrawl.dev) 深度网页抓取 API Key。
   - `FINNHUB_API_KEY`：[Finnhub.io](https://finnhub.io) 股票行情 API Key。
   - `OPENALEX_API_KEY`：提升 OpenAlex 学术检索速率限制。
   - `NEWSAPI_KEY`：[NewsAPI.org](https://newsapi.org) 全球新闻 API Key。
   - `SEMANTIC_SCHOLAR_KEY`：提升 Semantic Scholar 学术检索速率限制。
   - `GITHUB_TOKEN`：提升 GitHub 探索速率限制。

5. **一键部署**：点击部署等待构建完成。
6. **开始使用**：打开 `https://<你的域名>/admin.html`，输入 `ADMIN_TOKEN` 登录后，为用户生成访问口令或外部 API 密钥即可畅快使用。

### 移动端使用

* **Android 安装包**：前往 [GitHub Releases](https://github.com/xinasuka/zenmux-chat/releases) 下载已签名的 APK 直接安装。
* **PWA（iOS / Android）**：用 Safari 或 Chrome 打开部署地址，选择「添加到主屏幕」或「安装应用」。
* **源码编译 APK（可选）**：
  ```bash
  npm run build:apk
  ```
  产物输出至 `android/app/build/outputs/apk/debug/`。

---

## 技术文档

如需了解系统架构、接口规范与开发约束，请参阅 [design/arch.md](./design/arch.md) 与 [AGENTS.md](./AGENTS.md)。

---

## License
Apache License 2.0. See [LICENSE](LICENSE) for details.

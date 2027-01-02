# AGENTS.md - ZenMux Chat Engineering & Workflow Guidelines

This document outlines the mandatory engineering standards, development lifecycle, testing protocols, and versioning rules for ZenMux Chat. All AI agents operating in this repository must strictly adhere to these practices without exception.

---

## 1. Core Engineering Dogmas & Research Protocol

### 1.1 Empirical Verification & Best Practice First
- Always recall and apply industry-standard best practices (e.g. Effective Go/Node.js, W3C standards, OpenAPI specifications, and clean architectural separation).
- **Never Hallucinate or Guess**: Do not guess API endpoints, query parameters, authentication headers, rate limits, or library behaviors.
- **Mandatory Online Verification**: If you are uncertain about any third-party service, API specification, or modern web standard, you **MUST actively search and check official online documentation first** before writing any code.

### 1.2 Preservation of Integrity & Occam's Razor
- Code must be terse, crystalline, and modular. Eliminate superfluous complexity without compromising semantic clarity or robustness.
- Do not delete or refactor existing code without empirical verification of systemic impact.

### 1.3 DOM Observer & Reactive Sync Invariant (Zero Feedback Loops)
- **Strictly Forbidden — Mutating Observed Elements Inside Observer Callbacks**: Never write back to any attribute or child list watched by a `MutationObserver` inside its callback or any sync helper it invokes (for example, `syncUI()` in `initParamPickers()` or `initSettingsPickers()` must never write `sel.title`, `sel.disabled`, or mutate `sel`'s children). Per the W3C DOM specification, assigning an observed attribute queues a new `MutationObserver` microtask **even when the value is unchanged**, triggering an infinite microtask loop that freezes the browser tab (`Page Unresponsive`).
- **One-Way Data Flow**: Reactive sync helpers must read from the observed source element and write only to separate derived UI elements (e.g., `sel` -> `btn`), never back to the observed element.
- **Read Full Binding Scope First**: Before editing any DOM sync helper, inspect every `MutationObserver` and `addEventListener` attached to the same elements in that module.

### 1.4 Browser Support & Modern Web Policy
- **Baseline Widely Available**: Features such as `<dialog>`, `color-scheme`, `light-dark()`, `@layer`, `:has()`, `@container`, `dvh`/`svh`, `inert`, `replaceChildren()`, `AbortSignal.timeout()`/`any()`, `toSorted()`/`findLast()`, and `structuredClone()` are used natively without fallbacks.
- **Baseline Newly Available & Limited Availability**: Features such as `popover`, `closedby="any"`, `field-sizing: content`, `scrollbar-color`, `position-area`, `@starting-style`, `transition-behavior: allow-discrete`, `interpolate-size`, `::details-content`, `content-visibility: auto`, `document.startViewTransition()`, `scheduler.yield()`, and `scroll-state` container queries are adopted with progressive enhancement or lightweight zero-dependency JS/CSS fallbacks (no external polyfill npm packages; preserve Capacitor WebView and iOS Safari compatibility).
- **Modern Web Guidance Standards**: Prefer `replaceChildren()` over `innerHTML = ''`, validate all URL schemes and `postMessage` origins, guard all custom `Enter`/`Escape` text handlers with `isImeComposing(e)` (`e.isComposing || e.keyCode === 229`), prefer top-layer `<dialog>`/`popover` over ad-hoc `z-index` stacking, maintain visible `:focus-visible` indicators, and honor `prefers-reduced-motion` and `forced-colors`.

---

## 2. Semantic Versioning & Git Commit Protocol

Every feature, refactor, bugfix, or documentation update must be accompanied by an atomic semantic version bump and a strictly formatted Git commit.

### 2.1 Single Source of Truth (SSOT) Versioning
Version management is centralized in `package.json` as the canonical Single Source of Truth (SSOT):
- Execute the version bump utility: `npm run bump patch`, `npm run bump minor`, or `node scripts/bump.js <target_version>`.
- The script automatically synchronizes `package.json`, `src/js/state.js` (`APP_VERSION`), `src/sw.js` (`CACHE_NAME`), and `src/version.json`.
- `scripts/build.js` stamps `?v=<version>` onto CSS/JS links in `dist/index.html` and `dist/admin.html` at build time, while `src/index.html` dynamically hydrates all `.app-version-badge` elements at runtime via `initApp()` in `src/js/app.js`. **Do not manually edit `src/index.html` for version increments.**

### 2.2 Version Badge UI Styling Rule
- The version badge in the sidebar header must remain minimalist and clean: compact font size, subtle text color, and **no background pill color**.

### 2.3 Commit Message Format
Every commit message must follow Conventional Commits and explicitly contain the semantic version tag:
- `feat(vX.Y.Z): add <feature description>`
- `fix(vX.Y.Z): resolve <bug description>`
- `refactor(vX.Y.Z): <refactoring scope>`
- `chore(vX.Y.Z): <maintenance scope>`
- `docs(vX.Y.Z): <documentation update>`

### 2.4 Atomic Commit & Remote Push Protocol
- **Lockstep Execution**: Commit and push operations must ALWAYS be executed together as a single atomic workflow.
- **Immediate Remote Synchronization**: Whenever changes are staged and committed, the agent must immediately execute `git push` to publish the revision to `origin/main` without waiting for separate user instructions.

---

## 3. Test-Driven Development (TDD) & Pre-Commit Verification

### 3.1 Scratch Test Directory
- Store all temporary test scripts, API simulation runners, and scratch validation code strictly under `scratch/` (e.g. `scratch/test_<feature>.js`).
- `scratch/` is ignored in `.gitignore` and must never be committed to Git.

### 3.2 Pre-Implementation Simulation
- Before modifying production files in `edge-functions/` or `src/js/`, write and run a standalone simulation script in `scratch/` to verify upstream API response schemas, status codes, and edge-case behaviors against real payloads.

### 3.3 Automated Static Integrity & Boot Verification Gate
- Run `npm run verify` before every commit. It validates syntax (`node --check`), relative import/export integrity, `state.js` DOM ID integrity against `src/index.html`, `zh`/`en` i18n parity and reference resolution, `esbuild` compilation with zero warnings, live `initApp()` boot execution against hydrated `src/index.html` DOM nodes (executing `initParamPickers()`, `initSettingsPickers()`, and `syncEffort()` under a spec-accurate `MutationObserver` infinite-loop detector), and zero emojis in tracked markdown docs.

---

## 4. Architecture & Plugin System Best Practices

### 4.1 Single Source of Truth for Tools
- `src/js/plugins.js` is the sole module defining client-side tool calling schemas, CoT reasoning markers, result formatters, and reference source card extractors.
- `src/js/chat.js` must remain completely generic, delegating all tool execution to `PluginRegistry`.

### 4.2 Serverless Edge Functions (`edge-functions/api/plugins/`)
- **Master Exception Boundary**: Wrap entire request handling in `try / catch (fatalErr)` blocks to guarantee the function returns clean `{ error, detail }` JSON and never triggers Tencent Cloud EdgeOne `HTTP 545` worker crashes.
- **Header & Secret Sanitization**: Always apply `.trim()` to secret environment variables (`OPENALEX_API_KEY`, `NEWSAPI_KEY`, `GITHUB_TOKEN`, etc.) to prevent whitespace-induced `TypeError: Invalid character in header content` failures.
- **Polite User-Agent**: Provide descriptive user-agent headers with contact email (e.g. `ZenMux-Chat-<Plugin>/X.Y (contact@zenmux.ai)`).

### 4.3 User-Facing Copywriting
- Do not use developer-centric jargon like `Function Calling` in UI text. Use natural, intuitive phrasing (e.g., *"开启的插件将注入模型决策流，模型在思考时可自主调度并执行"*).

---

## 5. Documentation & Style Guidelines

### 5.1 README.md Rules
- `README.md` must be clean, professional, and elegant.
- **Zero Emojis**: Do not use emojis anywhere in `README.md`. Use clean Markdown headings, bullet points, and tables.

### 5.2 Architectural Design Documentation & Privacy Sanitization
- **Canonical Architectural Specifications (`design/arch.md` & `design/design.md`)**:
  - Both `design/arch.md` (concise system topology, diagrams, and subsystem overview) and `design/design.md` (comprehensive technical specification and platform evolution addendum) are version-controlled in Git (`!design/arch.md`, `!design/design.md`).
  - Keep both synchronized whenever new features, gateways, or architectural invariants are introduced.
  - **Mandatory Sanitization Before Commit**: Never commit real API keys, tokens, credentials, personal domains, private IPs, email addresses, or local machine filesystem paths (`file:///Users/...`) into either document. Use relative repository links (e.g., `../edgeone.json`) and placeholder domains (`zenchat.example.com`).
  - **Zero Emojis**: Do not use emojis anywhere in `design/arch.md` or `design/design.md` (enforced by `npm run verify`).

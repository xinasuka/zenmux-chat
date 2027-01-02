// js/share.js
// Session Save & Share Engine: Compiles conversations into hermetic standalone HTML snapshots,
// transcodes binary media to Base64 data URIs, and publishes snapshots via here.now edge gateway.

import { state, el, esc, formatSize, getHostname, isSafeUrl } from './state.js';
import { renderMd } from './markdown.js';
import { t } from './i18n.js';
import { ZenMuxDB } from './db.js';
import { toast, TRACE_ICON_SVGS, getMonogramHue, formatThinkingDuration } from './ui.js';

// Embedded authentic ZenChat 48x48 brand icon data URL
const ZENCHAT_ICON_DATA_URL = 'data:image/png;base64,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';

/**
 * Extracts structured prompt-response dyads (turns) from a conversation.
 */
export function extractDyads(conv) {
  if (!conv || !Array.isArray(conv.messages)) return [];
  const messages = conv.messages;
  const dyads = [];

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'user') {
      const dyad = {
        id: `dyad-${dyads.length + 1}`,
        turnIndex: dyads.length + 1,
        userIndex: i,
        userMsg: m,
        userText: m.displayContent || m.content || '',
        userImages: Array.isArray(m.images) ? m.images : [],
        userFiles: Array.isArray(m.files) ? m.files : [],
        asstMsg: null,
        asstIndex: -1,
        asstText: '',
        asstReasoning: '',
        asstTrace: [],
        asstThinkingMs: 0,
        asstModel: '',
        asstUsage: null,
        asstSources: [],
        asstArtifacts: [],
        asstImageMeta: null,
      };

      // Find the directly paired assistant message
      for (let j = i + 1; j < messages.length; j++) {
        if (messages[j].role === 'assistant') {
          const asst = messages[j];
          dyad.asstMsg = asst;
          dyad.asstIndex = j;
          dyad.asstText = asst.content || '';
          dyad.asstReasoning = asst.reasoning || '';
          dyad.asstTrace = Array.isArray(asst.trace) ? asst.trace : [];
          dyad.asstThinkingMs = Number(asst.thinkingMs) || 0;
          dyad.asstModel = asst.model || state.model || '';
          dyad.asstUsage = asst.usage || null;
          dyad.asstSources = Array.isArray(asst.sources) ? asst.sources : [];
          dyad.asstArtifacts = Array.isArray(asst.artifacts) ? asst.artifacts : [];
          if (asst.type === 'image') {
            dyad.asstImageMeta = {
              imageId: asst.imageId,
              prompt: asst.prompt || asst.content,
              revisedPrompt: asst.revisedPrompt,
              size: asst.size,
              quality: asst.quality,
              url: asst.url,
            };
          }
          break;
        } else if (messages[j].role === 'user') {
          // Another user message without assistant response
          break;
        }
      }

      dyads.push(dyad);
    }
  }

  return dyads;
}

/**
 * Converts a Blob to a Base64 data URL string.
 */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Resolves an image source or image metadata into a standalone Base64 Data URL.
 */
async function resolveImageAsBase64(imgSrc, imageMeta) {
  if (!imgSrc && (!imageMeta || !imageMeta.imageId)) return '';
  if (imgSrc && imgSrc.startsWith('data:image/')) return imgSrc;

  // 1. Try local IndexedDB binary store if imageId is provided
  if (imageMeta && imageMeta.imageId) {
    try {
      const rec = await ZenMuxDB.getImage(imageMeta.imageId);
      if (rec && rec.blob) {
        return await blobToDataUrl(rec.blob);
      }
      if (rec && rec.url && rec.url.startsWith('data:image/')) {
        return rec.url;
      }
    } catch (_) {}
  }

  // 2. Try fetching blob URL or remote URL directly
  if (imgSrc && (imgSrc.startsWith('blob:') || imgSrc.startsWith('http'))) {
    try {
      const res = await fetch(imgSrc);
      if (res.ok) {
        const blob = await res.blob();
        return await blobToDataUrl(blob);
      }
    } catch (_) {
      // Remote fetch failed (e.g. CORS) -> return original URL as fallback
      return imgSrc;
    }
  }

  return imgSrc || '';
}

/**
 * Resolves the primary application origin for cross-site interactions (e.g. Fork in ZenChat).
 * Reverts to production default if running on private, loopback, or invalid origins.
 */
export function resolveAppOrigin() {
  if (typeof window !== 'undefined' && window.location) {
    const origin = window.location.origin;
    const hostname = window.location.hostname;
    const isPrivate = (
      !hostname ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      hostname.endsWith('.local')
    );
    if (!isPrivate && origin && origin !== 'null') {
      return origin;
    }
  }
  return 'https://zenchat.cc.cd';
}

/**
 * Compiles selected dyads into a self-contained, beautifully styled HTML snapshot document.
 */
export async function compileStandaloneHtml({ title, dyads, conversation = null, options = {}, slug = undefined }) {
  const {
    includeReasoning = true,
    includeMetrics = true,
    theme = 'dark',
    lang = state.lang || 'zh',
  } = options;

  const createdAt = new Date().toLocaleString(lang === 'en' ? 'en-US' : 'zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const appOrigin = resolveAppOrigin();
  const targetSlug = typeof slug === 'string' && slug.trim().length > 0 ? slug.trim() : null;
  const ogImageUrl = targetSlug
    ? `https://here.now/og/${encodeURIComponent(targetSlug)}.jpg`
    : (slug === null ? `${appOrigin}/icon-512.png` : '__ZENCHAT_OG_IMAGE_URL__');

  // Extract messages corresponding to selected dyads for lossless IndexedDB clone
  const snapshotMessages = [];
  for (const d of dyads) {
    if (d.userMsg) snapshotMessages.push(d.userMsg);
    if (d.asstMsg) snapshotMessages.push(d.asstMsg);
  }

  const conversationPayload = {
    id: (conversation && conversation.id) || `conv_${Date.now()}`,
    title: title || (conversation && conversation.title) || 'Shared Conversation',
    model: (conversation && conversation.model) || (dyads[0] && dyads[0].asstModel) || state.model || '',
    createdAt: (conversation && conversation.createdAt) || Date.now(),
    updatedAt: Date.now(),
    messages: snapshotMessages.length > 0 ? snapshotMessages : (conversation && conversation.messages ? conversation.messages : []),
  };

  const safeJsonIsland = JSON.stringify(conversationPayload).replace(/</g, '\\u003c');

  // Asynchronously resolve all images in user and assistant messages to Base64
  const resolvedDyads = await Promise.all(
    dyads.map(async (d) => {
      // User images
      const resolvedUserImages = await Promise.all(
        (Array.isArray(d.userImages) ? d.userImages : []).map(async (img) => {
          const base64 = await resolveImageAsBase64(img.dataUrl || img.src);
          return { ...img, dataUrl: base64 };
        })
      );

      // Assistant generated image (if any)
      let resolvedAsstImageSrc = '';
      if (d.asstImageMeta) {
        resolvedAsstImageSrc = await resolveImageAsBase64(d.asstImageMeta.url, d.asstImageMeta);
      }

      return {
        ...d,
        userImages: resolvedUserImages,
        resolvedAsstImageSrc,
      };
    })
  );

  // Render turns HTML using SVG symbol sprite references (#icon-copy)
  const turnsHtml = resolvedDyads.map((d) => {
    // User images grid
    let userImgsHtml = '';
    if (d.userImages && d.userImages.length) {
      userImgsHtml = `
        <div class="msg-images">
          ${d.userImages.map((img) => {
            const safeImgSrc = isSafeUrl(img.dataUrl, { allowDataImage: true }) ? img.dataUrl : '';
            if (!safeImgSrc) return '';
            return `<button type="button" class="img-thumb" data-lightbox-src="${esc(safeImgSrc)}" aria-label="${esc(img.name || 'Image')}"><img src="${esc(safeImgSrc)}" alt="${esc(img.name || 'Image')}" loading="lazy"></button>`;
          }).join('')}
        </div>
      `;
    }

    // User attached files
    let userFilesHtml = '';
    if (d.userFiles && d.userFiles.length) {
      userFilesHtml = `
        <div class="msg-files">
          ${d.userFiles.map((f) => `
            <details class="file-card">
              <summary><strong>${esc(f.name)}</strong> <span class="file-size">${formatSize(f.size || 0)}</span></summary>
              <pre><code>${esc(f.text || '')}</code></pre>
            </details>
          `).join('')}
        </div>
      `;
    }

    // Assistant activity trace (modern collapsed rail; backward-compatible with legacy reasoning-only turns)
    let activityHtml = '';
    if (includeReasoning) {
      const rawTrace = Array.isArray(d.asstTrace) && d.asstTrace.length
        ? d.asstTrace
        : (d.asstMsg && Array.isArray(d.asstMsg.trace) ? d.asstMsg.trace : []);
      const rawReasoning = (typeof d.asstReasoning === 'string' && d.asstReasoning.trim())
        ? d.asstReasoning
        : (d.asstMsg && typeof d.asstMsg.reasoning === 'string' ? d.asstMsg.reasoning : '');
      const thinkingMs = Number(d.asstThinkingMs) || Number(d.asstMsg && d.asstMsg.thinkingMs) || 0;

      const traceSteps = [];
      if (rawTrace.length) {
        for (const step of rawTrace) {
          if (!step) continue;
          if (step.kind === 'thought' && step.text && step.text.trim()) {
            traceSteps.push({ kind: 'thought', text: step.text });
          } else if (step.kind === 'tool') {
            traceSteps.push(step);
          }
        }
      } else if (rawReasoning && rawReasoning.trim()) {
        traceSteps.push({ kind: 'thought', text: rawReasoning });
      }

      if (traceSteps.length) {
        const workedLabel = thinkingMs > 0
          ? (lang === 'en'
            ? `Worked for ${formatThinkingDuration(thinkingMs, 'en')}`
            : `已处理 ${formatThinkingDuration(thinkingMs, 'zh')}`)
          : (lang === 'en' ? 'Worked' : '已处理');
        const thoughtLabel = lang === 'en' ? 'Thought' : '思考';

        const stepsHtml = traceSteps.map((step) => {
          if (step.kind === 'thought') {
            return `
              <div class="trace-step trace-thought" data-step-kind="thought">
                <span class="trace-step-gutter" aria-hidden="true">${TRACE_ICON_SVGS.brain}</span>
                <details class="trace-thought-details">
                  <summary class="trace-thought-summary">
                    <span class="trace-thought-title">${thoughtLabel}</span>
                    <span aria-hidden="true">${TRACE_ICON_SVGS.thoughtChevron}</span>
                  </summary>
                  <div class="trace-thought-body">${renderMd(step.text)}</div>
                </details>
              </div>
            `;
          }
          const isError = step.status === 'error';
          const iconSvg = TRACE_ICON_SVGS[step.iconKey] || TRACE_ICON_SVGS.tool;
          const stepLabel = step.doneLabel || step.activeLabel || '';
          const queryVal = step.query || '';
          const metaVal = step.meta || '';
          return `
            <div class="trace-step trace-tool${isError ? ' is-error' : ''}" data-step-kind="tool">
              <span class="trace-step-gutter" aria-hidden="true">${iconSvg}</span>
              <div class="trace-step-main trace-tool-row">
                <span class="trace-tool-label">${esc(stepLabel)}</span>
                ${queryVal ? `<span class="trace-tool-query" title="${esc(queryVal)}">${esc(queryVal)}</span>` : ''}
                ${metaVal ? `<span class="trace-tool-meta">${esc(metaVal)}</span>` : ''}
              </div>
            </div>
          `;
        }).join('');

        activityHtml = `
          <details class="activity-trace">
            <summary class="activity-summary">
              <span class="activity-summary-label">${esc(workedLabel)}</span>
              <span class="activity-summary-chevron-wrap" aria-hidden="true">${TRACE_ICON_SVGS.chevron}</span>
            </summary>
            <div class="activity-rail">${stepsHtml}</div>
          </details>
        `;
      }
    }

    // Assistant bottom-right compact sources pill + collapsible drawer
    let sourcesPillHtml = '';
    let sourcesDrawerHtml = '';
    if (d.asstSources && d.asstSources.length) {
      const uniqueHosts = [];
      for (const s of d.asstSources) {
        const host = s && s.url ? getHostname(s.url) : '';
        if (host && !uniqueHosts.includes(host)) {
          uniqueHosts.push(host);
          if (uniqueHosts.length >= 3) break;
        }
      }
      const dotsHtml = uniqueHosts.map((host) => {
        const hue = getMonogramHue(host);
        return `<span class="source-monogram-dot" style="background:hsl(${hue}, 42%, 44%)">${esc(host.charAt(0).toUpperCase() || '·')}</span>`;
      }).join('');
      const pillText = d.asstSources.length === 1
        ? (lang === 'en' ? '1 source' : '1 个来源')
        : (lang === 'en' ? `${d.asstSources.length} sources` : `${d.asstSources.length} 个来源`);
      const sourcesTitle = lang === 'en'
        ? `Sources (${d.asstSources.length})`
        : `参考来源 (${d.asstSources.length})`;

      sourcesPillHtml = `
        <button type="button" class="msg-sources-pill" onclick="toggleSources('${d.id}', this)" title="${esc(sourcesTitle)}" aria-expanded="false">
          <span class="sources-monogram-stack" aria-hidden="true">${dotsHtml}</span>
          <span>${esc(pillText)}</span>
        </button>
      `;
      sourcesDrawerHtml = `
        <div class="msg-sources-drawer hide" id="sources-${d.id}">
          <div class="sources-list">
            ${d.asstSources.map((s, idx) => {
              const safeHref = isSafeUrl(s && s.url) ? s.url : '#';
              const label = (s && (s.title || s.url)) || '';
              return `
              <a href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer" class="source-item">
                <span class="source-index">[${idx + 1}]</span>
                <span class="source-title" title="${esc(label)}">${esc(label)}</span>
                <span class="source-domain">${esc(getHostname(safeHref))}</span>
              </a>`;
            }).join('')}
          </div>
        </div>
      `;
    }

    // Assistant generated image or text
    let asstContentHtml = '';
    if (d.asstImageMeta && d.resolvedAsstImageSrc) {
      const safeAsstSrc = isSafeUrl(d.resolvedAsstImageSrc, { allowDataImage: true }) ? d.resolvedAsstImageSrc : '';
      asstContentHtml = `
        <div class="img-output-card">
          ${safeAsstSrc ? `<button type="button" class="gen-img-btn" data-lightbox-src="${esc(safeAsstSrc)}" aria-label="${esc(d.asstImageMeta.prompt || 'Generated Image')}"><img src="${esc(safeAsstSrc)}" alt="${esc(d.asstImageMeta.prompt || 'Generated Image')}" class="gen-img"></button>` : ''}
          <div class="img-meta">
            <span class="prompt-text">${esc(d.asstImageMeta.prompt || '')}</span>
            ${d.asstImageMeta.size ? `<span class="size-tag">${esc(d.asstImageMeta.size)}</span>` : ''}
          </div>
        </div>
      `;
    } else {
      asstContentHtml = `<div class="msg-text">${renderMd(d.asstText)}</div>`;
    }

    let asstArtifactsHtml = '';
    if (Array.isArray(d.asstArtifacts) && d.asstArtifacts.length) {
      const artItems = d.asstArtifacts.map((a) => {
        const aName = (a && a.name) || 'file';
        const aExt = (aName.includes('.') ? aName.split('.').pop() : 'FILE').slice(0, 4).toUpperCase();
        return `<span class="share-artifact-pill"><span class="share-artifact-ext">${esc(aExt)}</span><span class="share-artifact-name" title="${esc(aName)}">${esc(aName)}</span><span class="share-artifact-size">${esc(formatSize((a && a.size) || 0))}</span></span>`;
      }).join('');
      asstArtifactsHtml = `<div class="share-artifacts">${artItems}</div>`;
    }

    // Metrics tag
    let metricsHtml = '';
    if (includeMetrics) {
      const parts = [];
      if (d.asstModel) parts.push(esc(d.asstModel));
      if (d.asstUsage && d.asstUsage.total_tokens) {
        parts.push(`${d.asstUsage.total_tokens.toLocaleString()} Tokens`);
      }
      if (parts.length) {
        metricsHtml = `<div class="turn-meta-tag">${parts.join(' · ')}</div>`;
      }
    }

    // Plain text version for clipboard copying
    const rawInteractionText = `User: ${d.userText}\n\nAssistant: ${d.asstText}`;

    return `
      <article class="thread-turn" id="${d.id}" data-raw="${esc(rawInteractionText)}">
        <!-- User Row (Right-aligned bubble, no avatar) -->
        <div class="user-row">
          <div class="user-bubble">
            ${userImgsHtml}
            ${userFilesHtml}
            <div class="msg-text">${renderMd(d.userText)}</div>
          </div>
        </div>

        <!-- Assistant Row (Left-aligned, no avatar) -->
        <div class="asst-row">
          <div class="asst-bubble">
            ${activityHtml}
            ${asstContentHtml}
            ${asstArtifactsHtml}

            <!-- Assistant Footer: Metrics, Compact Sources Pill and Circular Copy Button -->
            <div class="asst-footer">
              <div class="asst-metrics">${metricsHtml}</div>
              <div class="asst-footer-right">
                ${sourcesPillHtml}
                <button class="turn-copy-btn" onclick="copyDyad('${d.id}', this)" title="${lang === 'en' ? 'Copy interaction' : '复制本轮对话'}" aria-label="${lang === 'en' ? 'Copy interaction' : '复制本轮对话'}">
                  <svg class="zm-icon zm-icon-sm" aria-hidden="true"><use href="#icon-copy"></use></svg>
                </button>
              </div>
            </div>
            ${sourcesDrawerHtml}
          </div>
        </div>
      </article>
    `;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="${lang === 'en' ? 'en' : 'zh-CN'}" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)} · ZenChat</title>
  <meta name="description" content="Shared Conversation from ZenChat">
  <meta property="og:title" content="${esc(title)} · ZenChat">
  <meta property="og:description" content="Shared Conversation from ZenChat">
  <meta property="og:site_name" content="ZenChat">
  <meta property="og:type" content="article">
  <meta property="og:image" content="${esc(ogImageUrl)}">
  <meta property="og:image:width" content="1280">
  <meta property="og:image:height" content="720">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)} · ZenChat">
  <meta name="twitter:description" content="Shared Conversation from ZenChat">
  <meta name="twitter:image" content="${esc(ogImageUrl)}">
  <link rel="icon" type="image/png" sizes="192x192" href="${esc(appOrigin)}/icon-192.png">
  <link rel="icon" type="image/x-icon" href="${esc(appOrigin)}/favicon.ico">
  <link rel="apple-touch-icon" sizes="512x512" href="${esc(appOrigin)}/icon-512.png">
  <meta name="zenchat:app-origin" content="${esc(appOrigin)}">
  <style>
    :root {
      --bg: #1c1c1e;
      --bg-side: #171719;
      --bg-elev: #232326;
      --bg-surface: #232326;
      --line: #2f2f33;
      --line-soft: #26262a;
      --fg: #e8e8ea;
      --fg-dim: #9a9aa0;
      --fg-faint: #6b6b72;
      --accent: #7f77dd;
      --accent-hover: #928bf2;
      --accent-glow: rgba(127, 119, 221, 0.22);
      --radius: 12px;
      --card-bg: #141418;
      --card-item-bg: #1a1a1e;
      --card-border: rgba(255, 255, 255, 0.04);
      --code-block-bg: #131315;
      --danger: #e24b4a;
      --inline-code-bg: #2a2a30;
      --inline-code-fg: #e2b7b5;
      --bg-bubble-user: #28282d;
      --bubble-user-border: #383840;
      --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif;
      --brand-font: "Newsreader", "Charter", "Bitstream Charter", "Georgia", "Cambria", ui-serif, serif;
      --mono: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
    }

    [data-theme="light"] {
      --bg: #FAF9F5;
      --bg-side: #EFECE6;
      --bg-elev: #FFFFFF;
      --bg-surface: #FFFFFF;
      --line: #E5E0D3;
      --line-soft: #ECE7DB;
      --fg: #1F1E1B;
      --fg-dim: #6B685C;
      --fg-faint: #9B978B;
      --accent: #CC785C;
      --accent-hover: #B86549;
      --accent-glow: rgba(204, 120, 92, 0.16);
      --radius: 12px;
      --card-bg: #F5F2EA;
      --card-item-bg: #FFFFFF;
      --card-border: rgba(60, 50, 40, 0.08);
      --code-block-bg: #EFECE3;
      --danger: #c93b3a;
      --inline-code-bg: #ECE6DA;
      --inline-code-fg: #9E3B20;
      --bg-bubble-user: #EAE5D9;
      --bubble-user-border: #D8D1C2;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    ::selection { background: var(--accent-glow); color: var(--fg); }
    [data-theme="light"] ::selection { background: rgba(204, 120, 92, 0.25); color: #1F1E1B; }

    body {
      background-color: var(--bg);
      color: var(--fg);
      font-family: var(--font);
      font-size: 15px;
      line-height: 1.65;
      -webkit-font-smoothing: antialiased;
      padding: 32px 16px 80px;
      transition: background 0.2s ease, color 0.2s ease;
    }

    .zenmux-doc { max-width: 760px; margin: 0 auto; }

    .zm-icon {
      width: 15px;
      height: 15px;
      display: inline-block;
      vertical-align: middle;
      flex-shrink: 0;
    }
    .zm-icon-sm { width: 13px; height: 13px; }
    .zm-icon-xs { width: 12px; height: 12px; }

    /* Header */
    .zenmux-header {
      padding: 20px 24px;
      background: var(--bg-surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      margin-bottom: 28px;
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.05);
      transition: background 0.2s ease, border-color 0.2s ease;
    }
    .zenmux-brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 14px;
      gap: 12px;
      min-width: 0;
    }
    .brand-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex-shrink: 1;
    }
    .brand-logo { border-radius: 6px; display: block; flex-shrink: 0; }
    .brand-title {
      font-family: var(--brand-font);
      font-size: 20px;
      font-weight: 600;
      letter-spacing: -0.3px;
      color: var(--fg);
      line-height: 1.2;
      flex-shrink: 0;
    }
    .brand-sep { color: var(--fg-faint); font-size: 11px; flex-shrink: 0; }
    .brand-sub {
      font-size: 12px;
      font-weight: 500;
      color: var(--accent);
      letter-spacing: 0.1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .brand-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .fork-btn {
      background: var(--accent);
      color: #fff;
      border: 1px solid transparent;
      border-radius: 999px;
      padding: 0 14px;
      height: 32px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.15s ease, opacity 0.15s ease;
      white-space: nowrap;
    }
    .fork-btn:hover { background: var(--accent-hover); }
    [data-theme="light"] .fork-btn { color: #fff; }
    .header-icon-btn {
      background: transparent;
      border: 1px solid var(--line);
      color: var(--fg-dim);
      width: 32px;
      height: 32px;
      border-radius: 50%;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      flex-shrink: 0;
    }
    .header-icon-btn:hover {
      background: var(--card-bg);
      color: var(--fg);
      border-color: var(--accent);
    }
    .zenmux-title {
      font-size: 20px;
      font-weight: 600;
      letter-spacing: -0.2px;
      margin-bottom: 8px;
      color: var(--fg);
      word-break: break-word;
    }
    .zenmux-meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      font-size: 12px;
      color: var(--fg-dim);
    }
    .zenmux-time { color: var(--fg-dim); }
    .zenmux-disclaimer {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--fg-dim);
      background: var(--card-bg);
      padding: 3px 8px;
      border-radius: 6px;
      border: 1px solid var(--line-soft);
      font-size: 11.5px;
    }

    /* Thread Turns */
    .zenmux-thread { display: flex; flex-direction: column; gap: 26px; }
    .thread-turn {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--line-soft);
    }
    .thread-turn:last-child { border-bottom: none; padding-bottom: 0; }

    /* User Bubble */
    .user-row { display: flex; justify-content: flex-end; width: 100%; }
    .user-bubble {
      max-width: min(85%, 660px);
      background: var(--bg-bubble-user);
      border: 1px solid var(--bubble-user-border);
      border-radius: 18px 18px 4px 18px;
      padding: 11px 16px;
      color: var(--fg);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
      font-size: 14.5px;
      line-height: 1.6;
    }

    /* Assistant Bubble */
    .asst-row { display: flex; justify-content: flex-start; width: 100%; }
    .asst-bubble {
      width: 100%;
      background: transparent;
      padding: 2px 0 6px;
      color: var(--fg);
      font-size: 15px;
      line-height: 1.65;
    }

    /* Typography & Markdown */
    .msg-text { word-break: break-word; overflow-wrap: anywhere; }
    .msg-text p { margin-bottom: 12px; }
    .msg-text p:last-child { margin-bottom: 0; }
    .msg-text h1, .msg-text h2, .msg-text h3, .msg-text h4 {
      font-size: 16px;
      font-weight: 600;
      margin: 18px 0 8px;
      color: var(--fg);
    }
    .msg-text ul, .msg-text ol { margin: 0 0 12px; padding-left: 22px; }
    .msg-text li { margin: 3px 0; }
    .msg-text blockquote {
      margin: 12px 0;
      padding: 4px 0 4px 14px;
      border-left: 3px solid var(--accent);
      background: var(--accent-glow);
      border-radius: 0 8px 8px 0;
      color: var(--fg);
      font-size: 13.5px;
    }
    .msg-text a { color: var(--accent); text-decoration: none; }
    .msg-text a:hover { text-decoration: underline; }
    .msg-text code {
      background: var(--inline-code-bg);
      border-radius: 5px;
      padding: 1.5px 5px;
      font-size: 13px;
      color: var(--inline-code-fg);
      font-family: var(--mono);
    }
    .msg-text pre {
      background: var(--code-block-bg);
      border: 1px solid var(--line-soft);
      border-radius: 10px;
      padding: 12px 14px;
      overflow-x: auto;
      margin: 12px 0;
    }
    .msg-text pre code {
      background: transparent;
      border: none;
      padding: 0;
      color: var(--fg);
      font-size: 13px;
      line-height: 1.55;
      white-space: pre;
      font-family: var(--mono);
    }
    .msg-text table {
      border-collapse: collapse;
      margin: 12px 0;
      font-size: 13.5px;
      width: 100%;
      overflow-x: auto;
      display: block;
    }
    .msg-text th, .msg-text td { border: 1px solid var(--line); padding: 6px 10px; }
    .msg-text th { background: var(--card-bg); font-weight: 600; text-align: left; }

    /* Activity Trace Timeline (Modern v2.34+ Editorial Layout) */
    .hide { display: none !important; }
    .activity-trace {
      margin: 0 0 12px;
      min-width: 0;
    }
    .activity-summary {
      list-style: none;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      max-width: 100%;
      cursor: pointer;
      user-select: none;
      outline: none;
      padding: 3px 0;
      color: var(--fg-dim);
      font-size: 13px;
      font-weight: 500;
      line-height: 1.4;
      transition: color 0.15s ease;
    }
    .activity-summary::-webkit-details-marker { display: none; }
    .activity-summary:hover { color: var(--fg); }
    .activity-summary-label {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .activity-summary-chevron-wrap {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
      line-height: 0;
    }
    .activity-summary-chevron {
      flex: 0 0 auto;
      color: var(--fg-faint);
      transition: transform 0.16s cubic-bezier(.16, 1, .3, 1), color 0.15s ease;
    }
    .activity-trace[open] > .activity-summary .activity-summary-chevron {
      transform: rotate(90deg);
    }
    .activity-rail {
      position: relative;
      margin: 8px 0 6px;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .trace-step {
      position: relative;
      display: flex;
      align-items: flex-start;
      gap: 10px;
      min-width: 0;
    }
    .trace-step:not(:last-child)::before {
      content: '';
      position: absolute;
      left: 10.5px;
      top: 22px;
      bottom: -10px;
      width: 1px;
      background: var(--line);
    }
    .trace-step-gutter {
      position: relative;
      z-index: 1;
      width: 22px;
      height: 22px;
      flex: 0 0 22px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--fg-dim);
      background: var(--bg);
      border-radius: 50%;
      margin-top: 0;
    }
    .trace-step-gutter svg { display: block; }
    .trace-tool.is-error .trace-step-gutter { color: var(--danger); }
    .trace-step-main { flex: 1; min-width: 0; }
    .trace-thought-details { flex: 1; min-width: 0; }
    .trace-thought-summary {
      list-style: none;
      display: flex;
      width: fit-content;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      user-select: none;
      outline: none;
      height: 22px;
      min-height: 22px;
      color: var(--fg-dim);
      font-size: 12.5px;
      font-weight: 500;
      line-height: 1;
      transition: color 0.15s ease;
    }
    .trace-thought-summary::-webkit-details-marker { display: none; }
    .trace-thought-summary:hover { color: var(--fg); }
    .trace-thought-chevron {
      flex: 0 0 auto;
      color: var(--fg-faint);
      display: block;
      transition: transform 0.16s cubic-bezier(.16, 1, .3, 1);
    }
    .trace-thought-details[open] > .trace-thought-summary .trace-thought-chevron {
      transform: rotate(90deg);
    }
    .trace-thought-details[open] > .trace-thought-body { margin-top: 4px; }
    .trace-thought-title {
      font-size: 12.5px;
      font-weight: 500;
      color: inherit;
      line-height: 1;
    }
    .trace-thought-body {
      font-size: 12.5px;
      line-height: 1.58;
      color: var(--fg-dim);
      min-width: 0;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .trace-thought-body p { margin: 0 0 6px; }
    .trace-thought-body p:last-child { margin-bottom: 0; }
    .trace-thought-body ul, .trace-thought-body ol { margin: 3px 0 6px; padding-left: 20px; }
    .trace-thought-body code {
      font-size: 11.5px;
      background: var(--card-item-bg);
      color: var(--fg);
      padding: 1px 4px;
      border-radius: 4px;
      font-family: var(--mono);
    }
    .trace-thought-body pre {
      background: var(--code-block-bg);
      border: 1px solid var(--line-soft);
      margin: 6px 0;
      padding: 8px 10px;
      border-radius: 8px;
      overflow-x: auto;
    }
    .trace-thought-body pre code {
      background: transparent;
      padding: 0;
      font-size: 12px;
      white-space: pre;
    }
    .trace-tool-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 7px;
      row-gap: 4px;
      min-height: 22px;
      font-size: 12.5px;
      line-height: 1.4;
      color: var(--fg-dim);
    }
    .trace-tool-label {
      color: var(--fg-dim);
      font-weight: 500;
      white-space: nowrap;
    }
    .trace-tool-query {
      font-size: 11.5px;
      color: var(--fg-dim);
      background: var(--card-item-bg);
      border: 1px solid var(--line-soft);
      border-radius: 6px;
      padding: 1px 6px;
      max-width: 280px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-family: var(--mono);
    }
    .trace-tool-meta {
      margin-left: auto;
      font-size: 11.5px;
      color: var(--fg-faint);
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .trace-tool.is-error .trace-tool-meta { color: var(--danger); }

    /* Images and Files */
    .msg-images { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
    .img-thumb {
      width: 88px;
      height: 88px;
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid var(--line-soft);
      cursor: pointer;
    }
    .img-thumb img { width: 100%; height: 100%; object-fit: cover; }
    .gen-img {
      max-width: 100%;
      border-radius: 8px;
      border: 1px solid var(--line-soft);
      cursor: pointer;
      display: block;
      margin-bottom: 8px;
    }
    .img-meta { font-size: 12px; color: var(--fg-faint); display: flex; justify-content: space-between; }
    .file-card {
      background: var(--card-bg);
      border: 1px solid var(--line-soft);
      border-radius: 8px;
      padding: 8px 12px;
      margin-bottom: 8px;
      font-size: 12.5px;
      color: var(--fg);
    }
    .file-card summary { cursor: pointer; display: flex; justify-content: space-between; color: var(--fg-dim); }
    .file-card summary:hover { color: var(--fg); }
    .file-size { color: var(--fg-faint); font-size: 11px; }

    /* Compact Bottom-Right Sources Pill & Drawer */
    .msg-sources-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      background: var(--card-item-bg);
      border: 1px solid var(--line-soft);
      border-radius: 999px;
      padding: 3px 10px 3px 6px;
      color: var(--fg-dim);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.3;
      transition: background 0.15s, border-color 0.15s, color 0.15s;
    }
    .msg-sources-pill:hover, .msg-sources-pill.active {
      color: var(--fg);
      border-color: var(--accent);
      background: var(--accent-glow);
    }
    .sources-monogram-stack {
      display: inline-flex;
      align-items: center;
    }
    .source-monogram-dot {
      width: 17px;
      height: 17px;
      border-radius: 50%;
      color: #fff;
      font-size: 9.5px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1.5px solid var(--bg);
      flex-shrink: 0;
    }
    .source-monogram-dot + .source-monogram-dot { margin-left: -6px; }
    .msg-sources-drawer {
      margin-top: 8px;
      padding: 10px;
      background: var(--card-bg);
      border: 1px solid var(--line-soft);
      border-radius: 10px;
    }
    .share-artifacts {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 10px 0 4px;
    }
    .share-artifact-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 100%;
      padding: 5px 10px;
      border-radius: 8px;
      background: var(--card-bg);
      border: 1px solid var(--line-soft);
      font-size: 12px;
      color: var(--fg-dim);
    }
    .share-artifact-ext {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.03em;
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--inline-code-bg);
      color: var(--fg);
      flex-shrink: 0;
    }
    .share-artifact-name {
      color: var(--fg);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 220px;
    }
    .share-artifact-size {
      font-size: 11px;
      color: var(--fg-faint);
      flex-shrink: 0;
    }
    .sources-list { display: flex; flex-direction: column; gap: 5px; }
    .source-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 9px;
      border-radius: 7px;
      background: var(--card-item-bg);
      border: 1px solid var(--card-border);
      color: var(--fg);
      text-decoration: none;
      font-size: 12.5px;
      transition: background 0.15s, color 0.15s, border-color 0.15s;
    }
    .source-item:hover {
      background: var(--bg-surface);
      color: var(--accent);
      border-color: var(--accent);
    }
    .source-index {
      font-size: 11px;
      font-weight: 600;
      color: var(--accent);
      font-family: var(--mono);
      flex-shrink: 0;
    }
    .source-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .source-domain {
      font-size: 11px;
      color: var(--fg-faint);
      white-space: nowrap;
      flex-shrink: 0;
    }

    /* Assistant Footer */
    .asst-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-top: 12px;
      padding-top: 6px;
    }
    .asst-footer-right {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-left: auto;
      flex-shrink: 0;
    }
    .asst-metrics, .turn-meta-tag { font-size: 11.5px; color: var(--fg-faint); font-variant-numeric: tabular-nums; }
    .turn-copy-btn {
      background: transparent;
      border: 1px solid var(--line);
      color: var(--fg-faint);
      width: 28px;
      height: 28px;
      border-radius: 50%;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;
    }
    .turn-copy-btn:hover { color: var(--fg); border-color: var(--accent); background: var(--card-bg); }

    /* Lightbox modal */
    #lightbox {
      display: none;
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0, 0, 0, 0.84);
      z-index: 9999;
      align-items: center;
      justify-content: center;
      cursor: zoom-out;
      backdrop-filter: blur(4px);
    }
    #lightbox img { max-width: 90vw; max-height: 90vh; border-radius: 8px; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5); }

    /* Responsive */
    @media (max-width: 640px) {
      body { padding: 14px 10px 60px; }
      .zenmux-header { padding: 14px 16px; margin-bottom: 18px; }
      .brand-sep, .brand-sub { display: none; }
      .brand-actions { gap: 6px; }
      .fork-btn span { display: none; }
      .fork-btn { width: 32px; height: 32px; padding: 0; justify-content: center; }
      .user-bubble { max-width: 92%; padding: 10px 14px; }
      .zenmux-title { font-size: 18px; }
    }
  </style>
</head>
<body>
  <!-- Hidden SVG Symbol Sprite -->
  <svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">
    <symbol id="icon-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </symbol>
    <symbol id="icon-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="20 6 9 17 4 12"></polyline>
    </symbol>
    <symbol id="icon-fork" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <line x1="6" y1="3" x2="6" y2="15"></line>
      <circle cx="18" cy="6" r="3"></circle>
      <circle cx="6" cy="18" r="3"></circle>
      <path d="M18 9a9 9 0 0 1-9 9"></path>
    </symbol>
    <symbol id="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="5"></circle>
      <line x1="12" y1="1" x2="12" y2="3"></line>
      <line x1="12" y1="21" x2="12" y2="23"></line>
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
      <line x1="1" y1="12" x2="3" y2="12"></line>
      <line x1="21" y1="12" x2="23" y2="12"></line>
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
    </symbol>
    <symbol id="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
    </symbol>
    <symbol id="icon-info" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="10"></circle>
      <line x1="12" y1="16" x2="12" y2="12"></line>
      <line x1="12" y1="8" x2="12.01" y2="8"></line>
    </symbol>
  </svg>

  <div style="position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;width:0;height:0;overflow:hidden;" aria-hidden="true">
    <img src="${esc(ogImageUrl)}" width="1280" height="720" alt="ZenChat Snapshot">
  </div>

  <div class="zenmux-doc">
    <header class="zenmux-header">
      <div class="zenmux-brand-row">
        <div class="brand-badge">
          <img src="${ZENCHAT_ICON_DATA_URL}" width="22" height="22" class="brand-logo" alt="ZenChat">
          <span class="brand-title">ZenChat</span>
          <span class="brand-sep">·</span>
          <span class="brand-sub">${lang === 'en' ? 'Shared Conversation' : '共享对话'}</span>
        </div>
        <div class="brand-actions">
          <button class="fork-btn" id="fork-btn" onclick="continueInZenChat()" title="${lang === 'en' ? 'Continue in ZenChat' : '在 ZenChat 中继续'}" aria-label="${lang === 'en' ? 'Continue in ZenChat' : '在 ZenChat 中继续'}">
            <svg class="zm-icon" aria-hidden="true"><use href="#icon-fork"></use></svg>
            <span>${lang === 'en' ? 'Continue in ZenChat' : '在 ZenChat 中继续'}</span>
          </button>
          <button class="header-icon-btn" onclick="copyAll(this)" title="${lang === 'en' ? 'Copy All' : '复制全文'}" aria-label="${lang === 'en' ? 'Copy All' : '复制全文'}">
            <svg class="zm-icon" aria-hidden="true"><use href="#icon-copy"></use></svg>
          </button>
          <button class="header-icon-btn" onclick="toggleTheme()" title="${lang === 'en' ? 'Toggle Theme' : '切换主题'}" aria-label="${lang === 'en' ? 'Toggle Theme' : '切换主题'}">
            <svg class="zm-icon sun-icon" aria-hidden="true" style="${theme === 'light' ? 'display:none' : ''}"><use href="#icon-sun"></use></svg>
            <svg class="zm-icon moon-icon" aria-hidden="true" style="${theme === 'light' ? 'display:block' : 'display:none'}"><use href="#icon-moon"></use></svg>
          </button>
        </div>
      </div>
      <h1 class="zenmux-title">${esc(title)}</h1>
      <div class="zenmux-meta-row">
        <span class="zenmux-time">${createdAt}</span>
        <div class="zenmux-disclaimer">
          <svg class="zm-icon zm-icon-xs" aria-hidden="true"><use href="#icon-info"></use></svg>
          <span>${lang === 'en' ? 'This shared conversation is generated by AI, for reference only.' : '此共享对话由 AI 生成，仅供参考。'}</span>
        </div>
      </div>
    </header>

    <main class="zenmux-thread">
      ${turnsHtml}
    </main>
  </div>

  <!-- Raw Session Data Island for Direct Import / Fork -->
  <script type="application/json" id="zenchat-snapshot-data">
${safeJsonIsland}
  </script>

  <dialog id="lightbox" class="snap-lightbox" closedby="any" aria-label="Full image preview">
    <button type="button" id="lightbox-close" class="snap-lightbox-close" aria-label="Close">×</button>
    <img id="lightbox-img" src="" alt="Full view">
  </dialog>

  <script>
    function copyDyad(cardId, btn) {
      const card = document.getElementById(cardId);
      if (!card) return;
      const raw = card.getAttribute('data-raw') || card.innerText;
      navigator.clipboard.writeText(raw).then(() => {
        if (btn) {
          const origHtml = btn.innerHTML;
          btn.innerHTML = '<svg class="zm-icon zm-icon-sm" style="color:#10b981" aria-hidden="true"><use href="#icon-check"></use></svg>';
          setTimeout(() => { btn.innerHTML = origHtml; }, 1800);
        }
      });
    }

    function copyAll(btn) {
      const cards = document.querySelectorAll('.thread-turn');
      const allText = Array.from(cards).map(c => c.getAttribute('data-raw')).join('\\n\\n---\\n\\n');
      navigator.clipboard.writeText(allText).then(() => {
        if (btn) {
          const origHtml = btn.innerHTML;
          btn.innerHTML = '<svg class="zm-icon" style="color:#10b981" aria-hidden="true"><use href="#icon-check"></use></svg>';
          setTimeout(() => { btn.innerHTML = origHtml; }, 1800);
        }
      });
    }

    function updateThemeIcons(th) {
      const sun = document.querySelector('.sun-icon');
      const moon = document.querySelector('.moon-icon');
      if (!sun || !moon) return;
      if (th === 'light') {
        sun.style.display = 'none';
        moon.style.display = 'block';
      } else {
        sun.style.display = 'block';
        moon.style.display = 'none';
      }
    }

    function toggleTheme() {
      const cur = document.documentElement.getAttribute('data-theme');
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('zm.snap.theme', next);
      updateThemeIcons(next);
    }

    function continueInZenChat() {
      const meta = document.querySelector('meta[name="zenchat:app-origin"]');
      const defaultOrigin = (meta && meta.content) ? meta.content : 'https://zenchat.cc.cd';
      let targetOrigin = defaultOrigin;
      try {
        const custom = localStorage.getItem('zm.custom.origin');
        if (custom && custom.trim()) {
          const parsed = new URL(custom.trim());
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            targetOrigin = parsed.origin;
          }
        }
      } catch (e) {}

      const dataIsland = document.getElementById('zenchat-snapshot-data');
      if (!dataIsland || !dataIsland.textContent) return;

      const newWin = window.open(targetOrigin, '_blank');
      if (!newWin) return;

      const payload = {
        type: 'ZENCHAT_SNAPSHOT_IMPORT',
        rawJson: dataIsland.textContent.trim(),
      };

      function sendPayload() {
        try {
          newWin.postMessage(payload, targetOrigin);
        } catch (_) {}
      }

      let attempts = 0;
      const timer = setInterval(() => {
        attempts++;
        if (attempts > 30 || newWin.closed) {
          clearInterval(timer);
          return;
        }
        sendPayload();
      }, 300);

      window.addEventListener('message', function onMessage(ev) {
        if (ev.origin === targetOrigin && ev.data) {
          if (ev.data.type === 'ZENCHAT_RECEIVER_READY') {
            sendPayload();
          } else if (ev.data.type === 'ZENCHAT_IMPORT_ACK') {
            clearInterval(timer);
            window.removeEventListener('message', onMessage);
          }
        }
      });
    }

    function toggleSources(dyadId, btn) {
      const drawer = document.getElementById('sources-' + dyadId);
      if (!drawer) return;
      const isHidden = drawer.classList.contains('hide');
      drawer.classList.toggle('hide', !isHidden);
      if (btn) {
        btn.classList.toggle('active', isHidden);
        btn.setAttribute('aria-expanded', String(isHidden));
      }
    }

    function openLightbox(src) {
      if (!src) return;
      const box = document.getElementById('lightbox');
      const img = document.getElementById('lightbox-img');
      if (!box || !img) return;
      img.src = src;
      if (typeof box.showModal === 'function') {
        if (!box.open) box.showModal();
      } else {
        box.style.display = 'flex';
      }
    }

    function closeLightbox() {
      const box = document.getElementById('lightbox');
      const img = document.getElementById('lightbox-img');
      if (!box) return;
      if (typeof box.close === 'function' && box.open) {
        box.close();
      } else {
        box.style.display = 'none';
      }
      if (img) img.src = '';
    }

    document.addEventListener('click', (ev) => {
      const trigger = ev.target.closest && ev.target.closest('[data-lightbox-src]');
      if (trigger) {
        openLightbox(trigger.getAttribute('data-lightbox-src'));
      }
    });

    (function initLightbox() {
      const box = document.getElementById('lightbox');
      const closeBtn = document.getElementById('lightbox-close');
      if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
      if (box) {
        box.addEventListener('click', (ev) => {
          if (ev.target === box) closeLightbox();
        });
        box.addEventListener('close', () => {
          const img = document.getElementById('lightbox-img');
          if (img) img.src = '';
        });
      }
    })();

    (function init() {
      const saved = localStorage.getItem('zm.snap.theme');
      if (saved) {
        document.documentElement.setAttribute('data-theme', saved);
        updateThemeIcons(saved);
      } else {
        updateThemeIcons(document.documentElement.getAttribute('data-theme') || '${theme}');
      }
    })();
  </script>
</body>
</html>`;
}

/**
 * Dispatches the compiled HTML snapshot using the unified 3-phase presigned storage upload protocol.
 * Phase 1: Calls EdgeOne /api/share (action: 'prepare') to obtain the presigned R2 PUT URL.
 * Phase 2: Directly uploads the raw HTML binary to Cloudflare R2, completely bypassing EdgeOne's 1 MB limit.
 * Phase 3: Calls EdgeOne /api/share (action: 'finalize') to activate the new version on here.now.
 */
export async function publishSessionShare({ title, html, ttlDays, slug }) {
  const token = state.token;
  if (!token) {
    throw new Error(t('gate.invalidKey') || '未提供用户访问口令');
  }

  const encoder = new TextEncoder();
  const htmlBytes = encoder.encode(html);
  const htmlSize = htmlBytes.byteLength;

  // Phase 1: Stage Publish Manifest via EdgeOne Control Plane (< 1 KB JSON)
  const prepRes = await fetch('/api/share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Access-Token': token,
    },
    body: JSON.stringify({
      action: 'prepare',
      title,
      ttlDays,
      htmlSize,
      slug: slug || undefined,
    }),
  });

  const prepData = await prepRes.json();
  if (!prepRes.ok || !prepData.ok) {
    throw new Error(prepData.error || prepData.detail || '准备发布快照失败');
  }

  // Resolve assigned slug and ensure og:image is deterministically populated
  const finalSlug = (prepData.slug || slug || '').trim();
  const finalOgImageUrl = finalSlug
    ? `https://here.now/og/${encodeURIComponent(finalSlug)}.jpg`
    : `${resolveAppOrigin()}/icon-512.png`;
  const finalHtml = html.replaceAll('__ZENCHAT_OG_IMAGE_URL__', finalOgImageUrl);
  const finalBytes = encoder.encode(finalHtml);

  // Phase 2: Direct Binary Stream to Cloudflare R2 Storage (Presigned URL)
  const putHeaders = new Headers(prepData.uploadHeaders || {});
  if (!putHeaders.has('Content-Type')) {
    putHeaders.set('Content-Type', 'text/html; charset=utf-8');
  }

  const putRes = await fetch(prepData.uploadUrl, {
    method: 'PUT',
    headers: putHeaders,
    body: finalBytes,
  });

  if (!putRes.ok) {
    const putErr = await putRes.text();
    throw new Error(`上传快照至存储节点失败 (${putRes.status}): ${putErr || putRes.statusText}`);
  }

  // Phase 3: Finalize and Activate Deployment via EdgeOne Control Plane (< 1 KB JSON)
  const finRes = await fetch('/api/share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Access-Token': token,
    },
    body: JSON.stringify({
      action: 'finalize',
      slug: prepData.slug,
      versionId: prepData.versionId,
      ttlSeconds: prepData.ttlSeconds,
      ttlDays,
      isUpdate: prepData.isUpdate,
    }),
  });

  const finData = await finRes.json();
  if (!finRes.ok || !finData.ok) {
    throw new Error(finData.error || finData.detail || '确认快照生效失败');
  }

  return finData;
}

/**
 * Detects whether the current client environment supports Native OS Sharing (Android App / Mobile PWA / Mobile Browser).
 * Automatically returns false for desktop PC/Mac browsers where native OS share sheets are unavailable or awkward.
 */
export function canNativeShare() {
  if (typeof window === 'undefined') return false;

  // 1. Capacitor Native Android / iOS App
  if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
    return true;
  }

  // 2. Standalone PWA installed on device
  const isPwa = window.matchMedia('(display-mode: standalone)').matches || (window.navigator && window.navigator.standalone === true);
  if (isPwa && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    return true;
  }

  // 3. Mobile / Tablet device with Web Share API (Android Chrome, iOS Safari)
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (window.matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0);
  if (isMobile && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    return true;
  }

  return false;
}

/**
 * Invokes the Native OS Share Sheet across Android Capacitor App and Mobile PWA.
 */
export async function invokeNativeShare({ title, url }) {
  const shareTitle = title ? `${title} · ZenChat` : 'ZenChat Conversation';
  const shareDialogTitle = t('share.nativeShareDialogTitle') || '分享此对话至';

  // 1. Capacitor Native Android / iOS Plugin
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share) {
    try {
      // By omitting 'text', Capacitor assigns pure URL to Intent.EXTRA_TEXT and title to Intent.EXTRA_SUBJECT.
      // This enables WeChat and other messengers to parse the URL as a webpage and render the rich card!
      await window.Capacitor.Plugins.Share.share({
        title: shareTitle,
        url,
        dialogTitle: shareDialogTitle,
      });
      return true;
    } catch (err) {
      if (err && err.message && err.message.toLowerCase().includes('canceled')) {
        return false;
      }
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
      if (err && (err.name === 'AbortError' || (err.message && err.message.toLowerCase().includes('canceled')))) {
        return false;
      }
      console.warn('Web Share API failed, falling back to clipboard copy:', err);
    }
  }

  // 3. Graceful fallback: copy to clipboard
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(url);
    toast(t('share.copied') || '已复制分享链接到剪贴板', 'success');
    return true;
  }

  return false;
}

/**
 * Global active share state management
 */
let globalActiveDrawer = null;
let activeThreadShareState = null;

/**
 * Exits thread selection mode, removing all injected overlay mask elements and CSS markers.
 */
export function exitThreadShareMode() {
  if (activeThreadShareState) {
    if (Array.isArray(activeThreadShareState.cleanups)) {
      activeThreadShareState.cleanups.forEach((fn) => {
        try { fn(); } catch (_) {}
      });
    }
    activeThreadShareState = null;
  }

  if (el.threadInner) {
    el.threadInner.classList.remove('thread-share-mode');
    const overlays = el.threadInner.querySelectorAll('.msg-share-overlay');
    overlays.forEach((o) => o.remove());

    const messages = el.threadInner.querySelectorAll('.msg');
    messages.forEach((m) => {
      m.classList.remove('share-turn-selected', 'share-turn-unselected');
    });
  }
}

/**
 * Enters thread selection mode, injecting full-surface selection overlay masks over prompt/response pairs.
 * The overlay intercepts all clicks, protecting interactive buttons/code/audio and preventing text selection.
 */
export function enterThreadShareMode({ dyads, selectedDyadIds, onSelectionChange }) {
  exitThreadShareMode();

  if (!el.threadInner || !Array.isArray(dyads) || !dyads.length) return;

  el.threadInner.classList.add('thread-share-mode');
  const cleanups = [];

  function getMessageElement(role, index) {
    if (typeof index !== 'number' || index < 0) return null;
    // 1. Precise lookup via data-msg-index
    const elFound = el.threadInner.querySelector(`.msg.${role}[data-msg-index="${index}"]`);
    if (elFound) return elFound;

    // 2. Resilient fallback: index-based scan across all .msg elements in threadInner
    const allMsgs = el.threadInner.querySelectorAll('.msg');
    if (allMsgs && allMsgs[index] && allMsgs[index].classList.contains(role)) {
      allMsgs[index].setAttribute('data-msg-index', String(index));
      return allMsgs[index];
    }

    // 3. Fallback for the last assistant response:
    if (role === 'assistant') {
      const allAsstMsgs = el.threadInner.querySelectorAll('.msg.assistant');
      const lastDyad = dyads[dyads.length - 1];
      if (lastDyad && lastDyad.asstIndex === index && allAsstMsgs.length > 0) {
        const lastAsst = allAsstMsgs[allAsstMsgs.length - 1];
        lastAsst.setAttribute('data-msg-index', String(index));
        return lastAsst;
      }
    }

    return null;
  }

  function syncVisuals() {
    dyads.forEach((d) => {
      const isSelected = selectedDyadIds.has(d.id);
      const userEl = getMessageElement('user', d.userIndex);
      const asstEl = d.asstIndex >= 0 ? getMessageElement('assistant', d.asstIndex) : null;

      if (userEl) {
        userEl.classList.toggle('share-turn-selected', isSelected);
        userEl.classList.toggle('share-turn-unselected', !isSelected);
        const ov = userEl.querySelector(`.msg-share-overlay[data-dyad-id="${d.id}"]`);
        if (ov) ov.setAttribute('aria-pressed', String(isSelected));
      }
      if (asstEl) {
        asstEl.classList.toggle('share-turn-selected', isSelected);
        asstEl.classList.toggle('share-turn-unselected', !isSelected);
        const ov = asstEl.querySelector(`.msg-share-overlay[data-dyad-id="${d.id}"]`);
        if (ov) ov.setAttribute('aria-pressed', String(isSelected));
      }
    });
  }

  function toggleDyad(dyadId) {
    if (selectedDyadIds.has(dyadId)) {
      selectedDyadIds.delete(dyadId);
    } else {
      selectedDyadIds.add(dyadId);
    }
    syncVisuals();
    if (typeof onSelectionChange === 'function') {
      onSelectionChange(selectedDyadIds);
    }
  }

  function attachTurnOverlay(msgElem, dyadId) {
    if (!msgElem) return;
    if (msgElem.querySelector(`.msg-share-overlay[data-dyad-id="${dyadId}"]`)) return;

    const overlay = document.createElement('div');
    overlay.className = 'msg-share-overlay';
    overlay.setAttribute('data-dyad-id', dyadId);
    overlay.setAttribute('role', 'button');
    overlay.setAttribute('tabindex', '0');
    overlay.setAttribute('aria-pressed', String(selectedDyadIds.has(dyadId)));
    const toggleLabel = t('share.toggleDyad') || '点击切换此轮对话选择状态';
    overlay.title = toggleLabel;
    overlay.setAttribute('aria-label', toggleLabel);

    const handler = (e) => {
      e.stopPropagation();
      e.preventDefault();
      toggleDyad(dyadId);
    };
    const keyHandler = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.stopPropagation();
        e.preventDefault();
        toggleDyad(dyadId);
      }
    };
    overlay.addEventListener('click', handler);
    overlay.addEventListener('keydown', keyHandler);
    cleanups.push(() => {
      overlay.removeEventListener('click', handler);
      overlay.removeEventListener('keydown', keyHandler);
    });

    msgElem.appendChild(overlay);
  }

  dyads.forEach((d) => {
    const userEl = getMessageElement('user', d.userIndex);
    const asstEl = d.asstIndex >= 0 ? getMessageElement('assistant', d.asstIndex) : null;

    attachTurnOverlay(userEl, d.id);
    attachTurnOverlay(asstEl, d.id);
  });

  syncVisuals();

  activeThreadShareState = {
    dyads,
    selectedDyadIds,
    syncVisuals,
    cleanups,
  };
}

/**
 * Creates and mounts an in-situ expandable Share Drawer inside the message actions container.
 */
export function createShareDrawer(msg, msgIndex, onClose) {
  // Close any previously active drawer across the entire app
  if (globalActiveDrawer && typeof globalActiveDrawer._close === 'function') {
    globalActiveDrawer._close();
  }

  const conv = state.currentConv;
  if (!conv || !Array.isArray(conv.messages) || !conv.messages.length) {
    toast(t('share.emptySession') || '当前会话没有可分享的内容', 'info');
    return null;
  }

  const dyads = extractDyads(conv);
  if (!dyads.length) {
    toast(t('share.noDyads') || '当前会话暂无完整的问答交互', 'info');
    return null;
  }

  const targetMsg = (typeof msgIndex === 'number' && conv.messages && conv.messages[msgIndex]) || msg;
  const matchedDyad = dyads.find((d) => d.asstIndex === msgIndex) || dyads[dyads.length - 1];

  const hostMsgElem = (typeof msgIndex === 'number' && el.threadInner && el.threadInner.querySelector(`.msg.assistant[data-msg-index="${msgIndex}"]`)) ||
    (matchedDyad && el.threadInner && el.threadInner.querySelector(`.msg.assistant[data-msg-index="${matchedDyad.asstIndex}"]`));
  if (hostMsgElem) {
    hostMsgElem.classList.add('has-share-drawer');
  }

  const existingShare = targetMsg && targetMsg.share && targetMsg.share.siteUrl ? targetMsg.share : null;
  const effectiveExpiresAt = existingShare && (
    existingShare.ttlDays === 0
      ? null
      : (existingShare.expiresAt || (existingShare.ttlDays > 0 && existingShare.sharedAt ? new Date(existingShare.sharedAt + existingShare.ttlDays * 86400000).toISOString() : null))
  );
  const isExpired = effectiveExpiresAt && Date.now() > new Date(effectiveExpiresAt).getTime();
  const hasValidExistingShare = Boolean(existingShare && !isExpired);

  const drawer = document.createElement('div');
  drawer.className = 'msg-share-drawer';

  function closeDrawer() {
    exitThreadShareMode();
    if (hostMsgElem) {
      hostMsgElem.classList.remove('has-share-drawer');
    }
    if (globalActiveDrawer === drawer) {
      globalActiveDrawer = null;
    }
    if (drawer.parentElement) {
      drawer.parentElement.removeChild(drawer);
    }
    if (typeof onClose === 'function') {
      onClose();
    }
  }
  drawer._close = closeDrawer;
  globalActiveDrawer = drawer;

  // Render Header
  const header = document.createElement('div');
  header.className = 'share-drawer-header';
  header.innerHTML = `
    <div class="share-drawer-title">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle>
        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
      </svg>
      <span>${t('share.modalTitle') || '保存与分享'}</span>
    </div>
    <button type="button" class="share-drawer-close" title="${t('common.close') || '关闭'}">×</button>
  `;
  header.querySelector('.share-drawer-close').addEventListener('click', closeDrawer);
  drawer.appendChild(header);

  // Body container for switching between Config View and Result View
  const bodyWrap = document.createElement('div');
  drawer.appendChild(bodyWrap);

  let selectedDyadIds = new Set();
  if (matchedDyad) {
    selectedDyadIds.add(matchedDyad.id);
  } else if (dyads.length) {
    selectedDyadIds.add(dyads[dyads.length - 1].id);
  }

  function getShareStatusInfo(expiresAt) {
    if (!expiresAt) {
      return {
        text: t('share.statusPermanent') || (state.lang === 'en' ? 'Permanent' : '永久有效'),
        type: 'permanent',
      };
    }

    const expTime = new Date(expiresAt).getTime();
    if (isNaN(expTime)) {
      return {
        text: t('share.statusPermanent') || (state.lang === 'en' ? 'Permanent' : '永久有效'),
        type: 'permanent',
      };
    }

    const diffMs = expTime - Date.now();
    if (diffMs <= 0) {
      return {
        text: t('share.statusExpired') || (state.lang === 'en' ? 'Expired' : '已过期'),
        type: 'expired',
      };
    }

    const hoursRemain = Math.ceil(diffMs / (1000 * 60 * 60));
    if (hoursRemain < 24) {
      return {
        text: t('share.statusHoursRemain') || (state.lang === 'en' ? '< 24h remain' : '剩余不到 1 天'),
        type: 'expiring',
      };
    }

    const daysRemain = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    return {
      text: t('share.statusDaysRemain', { days: daysRemain }) || (state.lang === 'en' ? `${daysRemain} days remain` : `剩余 ${daysRemain} 天`),
      type: 'expiring',
    };
  }

  function renderResultView(siteUrl, expiresAt, isRetrieved = false) {
    exitThreadShareMode();
    bodyWrap.replaceChildren();

    const safeSiteUrl = isSafeUrl(siteUrl) ? siteUrl : '';
    const resCard = document.createElement('div');
    resCard.className = 'share-drawer-result-body';

    const statusInfo = getShareStatusInfo(expiresAt);

      const showNativeShare = canNativeShare();

      resCard.innerHTML = `
      <div class="share-drawer-ready-row">
        <div class="share-drawer-ready-badge">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline>
          </svg>
          <span>${t('share.publishSuccess') || '分享链接已就绪'}</span>
        </div>
        <span class="share-drawer-status-pill ${esc(statusInfo.type)}">${esc(statusInfo.text)}</span>
      </div>

      <div class="share-drawer-url-box">
        <a class="share-drawer-link-anchor" href="${esc(safeSiteUrl || '#')}" target="_blank" rel="noopener noreferrer">
          <span class="url-text">${esc(safeSiteUrl)}</span>
          <svg class="share-external-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line>
          </svg>
        </a>
      </div>

      <div class="share-drawer-actions${showNativeShare ? ' has-native-share' : ''}">
        <button type="button" class="share-drawer-copy-btn">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
          <span class="copy-btn-text">${t('share.copyLink') || '复制'}</span>
        </button>
        ${showNativeShare ? `
        <button type="button" class="share-drawer-native-btn">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
          </svg>
          <span>${t('share.nativeShare') || '分享'}</span>
        </button>` : ''}
        <button type="button" class="share-drawer-edit-btn">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
          <span>${t('share.updateSnapshot') || '重选'}</span>
        </button>
      </div>
    `;

    const copyBtn = resCard.querySelector('.share-drawer-copy-btn');
    const copyText = copyBtn.querySelector('.copy-btn-text');
    copyBtn.addEventListener('click', () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(siteUrl).then(() => {
          toast(t('share.copied') || '已复制分享链接到剪贴板', 'success');
          copyText.textContent = t('common.copied') || '已复制';
          setTimeout(() => { copyText.textContent = t('share.copyLink') || '复制'; }, 2000);
        }).catch(() => {
          toast(t('common.copyFailed') || '复制失败，请手动选取', 'error');
        });
      }
    });

    if (showNativeShare) {
      const nativeBtn = resCard.querySelector('.share-drawer-native-btn');
      if (nativeBtn) {
        nativeBtn.addEventListener('click', () => {
          invokeNativeShare({
            title: (conv && conv.title) || 'ZenChat Conversation',
            url: siteUrl,
          });
        });
      }
    }

    resCard.querySelector('.share-drawer-edit-btn').addEventListener('click', () => {
      renderConfigView(true);
    });

    bodyWrap.appendChild(resCard);
  }

  function renderConfigView(isUpdate = false) {
    bodyWrap.replaceChildren();

    const form = document.createElement('div');
    form.className = 'share-drawer-form-body';

    const existingSlug = targetMsg && targetMsg.share && targetMsg.share.slug ? targetMsg.share.slug : null;

    form.innerHTML = `
      <div class="share-drawer-selection-bar">
        <span class="share-drawer-count-badge"></span>
        <div class="share-drawer-pills">
          <button type="button" class="share-pill-btn share-pill-current">${t('share.selectCurrent') || '仅此单轮'}</button>
          <button type="button" class="share-pill-btn share-pill-all">${t('share.selectAll') || '全选会话'}</button>
        </div>
      </div>

      <div class="share-drawer-hint">
        ${t('share.drawerHint') || '点击上方任意对话即可自由选入或移出分享内容。'}
      </div>

      <div class="share-drawer-retention-row">
        <label class="share-retention-label">${t('share.retentionLabel') || '保留策略'}:</label>
        <select class="share-retention-select">
          <option value="7" selected>${t('share.ttl7d') || '7 天有效 (推荐)'}</option>
          <option value="14">${t('share.ttl14d') || '14 天有效'}</option>
          <option value="30">${t('share.ttl30d') || '30 天有效'}</option>
          <option value="0">${t('share.ttlPermanent') || '永久保留 (FIFO 自动轮转)'}</option>
        </select>
      </div>

      <div class="share-drawer-actions">
        <button type="button" class="share-drawer-publish-btn">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
          </svg>
          <span class="btn-text">${existingSlug || isUpdate ? (t('share.updateBtn') || '更新此分享链接内容') : (t('share.publishBtn') || '生成并发布分享链接')}</span>
        </button>
        <button type="button" class="share-drawer-cancel-btn">${t('common.cancel') || '取消'}</button>
      </div>
    `;

    const countBadge = form.querySelector('.share-drawer-count-badge');
    const publishBtn = form.querySelector('.share-drawer-publish-btn');
    const cancelBtn = form.querySelector('.share-drawer-cancel-btn');
    const ttlSelect = form.querySelector('.share-retention-select');
    if (targetMsg && targetMsg.share && typeof targetMsg.share.ttlDays !== 'undefined') {
      ttlSelect.value = String(targetMsg.share.ttlDays);
    }

    function updateBadge() {
      countBadge.textContent = t('share.selectedBadge', {
        selected: selectedDyadIds.size,
        total: dyads.length,
      }) || `已选 ${selectedDyadIds.size} / ${dyads.length} 轮交互`;
      publishBtn.disabled = selectedDyadIds.size === 0;
    }

    form.querySelector('.share-pill-current').addEventListener('click', () => {
      selectedDyadIds.clear();
      if (matchedDyad) selectedDyadIds.add(matchedDyad.id);
      else if (dyads.length) selectedDyadIds.add(dyads[dyads.length - 1].id);
      if (activeThreadShareState && activeThreadShareState.syncVisuals) {
        activeThreadShareState.syncVisuals();
      }
      updateBadge();
    });

    form.querySelector('.share-pill-all').addEventListener('click', () => {
      dyads.forEach((d) => selectedDyadIds.add(d.id));
      if (activeThreadShareState && activeThreadShareState.syncVisuals) {
        activeThreadShareState.syncVisuals();
      }
      updateBadge();
    });

    cancelBtn.addEventListener('click', closeDrawer);

    publishBtn.addEventListener('click', async () => {
      if (!selectedDyadIds.size) {
        toast(t('share.emptySelection') || '请至少选择一轮对话进行分享', 'info');
        return;
      }

      const targetDyads = dyads.filter((d) => selectedDyadIds.has(d.id));
      const parsedTtl = parseInt(ttlSelect.value, 10);
      const ttlDays = isNaN(parsedTtl) ? 7 : parsedTtl;
      const slugToUse = existingSlug || (targetMsg && targetMsg.share ? targetMsg.share.slug : null);

      publishBtn.disabled = true;
      const origHtml = publishBtn.innerHTML;
      publishBtn.innerHTML = `
        <span class="spinner-border" style="width:12px;height:12px;border:2px solid rgba(255,255,255,.4);border-top-color:#fff;border-radius:50%;animation:swUpdateSpin .6s linear infinite;display:inline-block"></span>
        <span>${slugToUse ? (t('share.updating') || '正在更新并同步快照…') : (t('share.publishing') || '正在生成并发布快照…')}</span>
      `;

      try {
        const html = await compileStandaloneHtml({
          title: (conv && conv.title) || 'ZenChat Conversation',
          dyads: targetDyads,
          conversation: conv,
          options: {
            includeReasoning: true,
            includeMetrics: true,
            theme: state.theme || 'dark',
            lang: state.lang || 'zh',
          },
          slug: slugToUse || undefined,
        });

        const result = await publishSessionShare({
          title: (conv && conv.title) || 'ZenChat Conversation',
          html,
          ttlDays,
          slug: slugToUse,
        });

        const resolvedExpiresAt = (ttlDays > 0)
          ? (result.expiresAt || new Date(Date.now() + ttlDays * 86400000).toISOString())
          : null;

        if (targetMsg) {
          targetMsg.share = {
            slug: result.slug,
            siteUrl: result.siteUrl,
            expiresAt: resolvedExpiresAt,
            sharedAt: Date.now(),
            ttlDays,
          };
          import('./db.js').then(({ ZenMuxDB }) => {
            ZenMuxDB.putConversation(conv).catch(() => {});
          });
        }

        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(result.siteUrl).catch(() => {});
        }

        try {
          const historyRaw = localStorage.getItem('zm.share.history') || '[]';
          const history = JSON.parse(historyRaw);
          history.unshift({
            slug: result.slug,
            url: result.siteUrl,
            title: (conv && conv.title) || 'ZenChat Conversation',
            createdAt: result.createdAt || new Date().toISOString(),
            expiresAt: resolvedExpiresAt,
            turnsCount: targetDyads.length,
          });
          localStorage.setItem('zm.share.history', JSON.stringify(history.slice(0, 50)));
        } catch (_) {}

        const successNotice = result.updated
          ? (t('share.updateSuccess') || '分享链接内容已更新并已复制到剪贴板')
          : (t('share.publishSuccess') || '分享链接已就绪并已自动复制到剪贴板');
        toast(successNotice, 'success');

        renderResultView(result.siteUrl, resolvedExpiresAt, false);

      } catch (err) {
        toast(t('share.shareFailed', { error: err.message || err }), 'error');
        publishBtn.disabled = false;
        publishBtn.innerHTML = origHtml;
      }
    });

    bodyWrap.appendChild(form);

    enterThreadShareMode({
      dyads,
      selectedDyadIds,
      onSelectionChange: () => updateBadge(),
    });

    updateBadge();
  }

  if (hasValidExistingShare) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(existingShare.siteUrl).catch(() => {});
    }
    renderResultView(existingShare.siteUrl, effectiveExpiresAt, true);
    toast(t('share.retrievedSuccess') || '链接已复制到剪贴板', 'info');
  } else {
    renderConfigView(false);
  }

  return drawer;
}

/**
 * Initializes global share listeners (Escape key, thread cleanup).
 */
export function initShareEngine() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && globalActiveDrawer) {
      if (typeof globalActiveDrawer._close === 'function') {
        globalActiveDrawer._close();
      }
    }
  });
}

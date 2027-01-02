// js/ui.js
// DOM component constructors: message bubbles, actions toolbar, web sources card, lightbox, toasts, and title sniffer.

import { el, state, isCurrentConvBusy, esc, formatSize, getHostname, calculateSessionTokens, hasImageGen, isFree, hasReasoning, isSafeUrl } from './state.js';
import { renderMd } from './markdown.js';
import { createAudioPlayerDrawer, stopGlobalAudio } from './tts.js';
import { ZenMuxDB } from './db.js';
import { findCompactionWatermarkIndex } from './compaction.js';
import { t } from './i18n.js';

let toastTimer = null;
let toastHoverPaused = false;
let toastBound = false;

function scheduleToastHide(delayMs = 4000) {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (toastHoverPaused) return;
    if (!el.toast) return;
    if (typeof el.toast.hidePopover === 'function' && el.toast.getAttribute('popover') === 'manual') {
      try {
        if (el.toast.matches(':popover-open')) el.toast.hidePopover();
      } catch (_) {}
    } else {
      el.toast.classList.remove('is-open');
      el.toast.style.display = 'none';
    }
  }, delayMs);
}

export function toast(msg, type) {
  if (!el.toast) return;
  if (!toastBound) {
    toastBound = true;
    const pause = () => { toastHoverPaused = true; clearTimeout(toastTimer); };
    const resume = () => { toastHoverPaused = false; scheduleToastHide(2000); };
    el.toast.addEventListener('pointerenter', pause);
    el.toast.addEventListener('pointerleave', resume);
    el.toast.addEventListener('focusin', pause);
    el.toast.addEventListener('focusout', resume);
  }
  const normalized = type === 'error' ? 'error' : (type === 'success' ? 'success' : 'info');
  el.toast.classList.remove('info', 'success', 'error');
  el.toast.classList.add(normalized);
  el.toast.setAttribute('role', normalized === 'error' ? 'alert' : 'status');
  el.toast.setAttribute('aria-live', normalized === 'error' ? 'assertive' : 'polite');
  el.toast.textContent = msg;

  if (typeof el.toast.showPopover === 'function' && el.toast.getAttribute('popover') === 'manual') {
    try {
      if (!el.toast.matches(':popover-open')) el.toast.showPopover();
    } catch (_) {
      el.toast.classList.add('is-open');
      el.toast.style.display = 'block';
    }
  } else {
    el.toast.classList.add('is-open');
    el.toast.style.display = 'block';
  }
  scheduleToastHide(normalized === 'error' ? 5000 : 4000);
}

const activeThreadObjectUrls = new Set();

export function registerThreadObjectUrl(url) {
  if (url && typeof url === 'string' && url.startsWith('blob:')) {
    activeThreadObjectUrls.add(url);
  }
  return url;
}

export function revokeThreadObjectUrls() {
  for (const url of activeThreadObjectUrls) {
    try { URL.revokeObjectURL(url); } catch (_) {}
  }
  activeThreadObjectUrls.clear();
}

export function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const ta = document.createElement('textarea');
  ta.value = String(text || '');
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;inset-block-start:0;opacity:0;pointer-events:none';
  document.body.appendChild(ta);
  ta.select();
  try {
    return typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
  } catch (_) {
    return false;
  } finally {
    ta.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      try { previousFocus.focus({ preventScroll: true }); } catch (_) {}
    }
  }
}

export async function copyText(text) {
  const value = String(text ?? '');
  if (!value) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (_) {
    // Fall through to legacyCopy when Clipboard API is unavailable or denied
  }
  return legacyCopy(value);
}

export function fallbackCopy(text) {
  if (legacyCopy(text)) {
    toast(t('common.copied') || '已复制到剪贴板', 'info');
  } else {
    toast(t('common.copyFailed') || '复制失败，请手动长按复制', 'error');
  }
}

export function bindDialogLightDismiss(dialog, onClose) {
  if (!dialog) return;
  if (!dialog._zmLightDismissBound) {
    dialog._zmLightDismissBound = true;
    const hasNativeClosedBy = typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
    if (!hasNativeClosedBy) {
      let pressedOutside = false;
      const isOutside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e); });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e) && dialog.open) {
          if (typeof dialog.close === 'function') dialog.close();
        }
        pressedOutside = false;
      });
    }
    if (typeof onClose === 'function') {
      dialog.addEventListener('close', onClose);
    }
  }
}

export function confirmDialog({ title, message, confirmText, cancelText, danger = false } = {}) {
  const dlg = el.confirmDialog;
  if (!dlg || typeof dlg.showModal !== 'function') {
    const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(message || title || '')
      : false;
    return Promise.resolve(Boolean(ok));
  }
  if (el.confirmDialogTitle) el.confirmDialogTitle.textContent = title || t('common.confirm');
  if (el.confirmDialogMessage) el.confirmDialogMessage.textContent = message || '';
  if (el.confirmDialogCancel) el.confirmDialogCancel.textContent = cancelText || t('common.cancel');
  if (el.confirmDialogConfirm) {
    el.confirmDialogConfirm.textContent = confirmText || t('common.confirm');
    el.confirmDialogConfirm.className = danger ? 'btn-danger' : 'btn-primary';
  }
  dlg.returnValue = '';
  bindDialogLightDismiss(dlg);

  return new Promise((resolve) => {
    const onClose = () => {
      dlg.removeEventListener('close', onClose);
      const accepted = dlg.returnValue === 'confirm';
      dlg.returnValue = '';
      resolve(accepted);
    };
    dlg.addEventListener('close', onClose);
    if (!dlg.open) dlg.showModal();
  });
}

export function openLightbox(src) {
  if (!src || !el.lightbox || !el.lightboxImg) return;
  el.lightboxImg.src = src;
  bindDialogLightDismiss(el.lightbox, () => {
    if (el.lightboxImg) el.lightboxImg.src = '';
    el.lightbox.classList.add('hide');
  });
  el.lightbox.classList.remove('hide');
  if (typeof el.lightbox.showModal === 'function' && !el.lightbox.open) {
    el.lightbox.showModal();
  }
}

export function closeLightbox() {
  if (!el.lightbox) return;
  if (typeof el.lightbox.close === 'function' && el.lightbox.open) {
    el.lightbox.close();
  }
  el.lightbox.classList.add('hide');
  if (el.lightboxImg) el.lightboxImg.src = '';
}

const activeTitleRequests = new Set();

export const TitleExtractor = {
  cleanUserPrompt(text, files, images) {
    if (files && files.length) {
      const moreStr = files.length > 1
        ? (state.lang === 'en' ? ` & ${files.length - 1} more` : ` 等${files.length}个文件`)
        : '';
      return (files[0].name + moreStr).slice(0, 24);
    }
    const raw = (text || '').trim();
    if (!raw) return t('sidebar.newChatTitle') || '新对话';

    let cleaned = raw.replace(/^(?:(?:please tell me|please help me|can you|could you|how to|what is|who is|hi|hello|hey|请问|请帮我|麻烦帮我|我想了解|帮我写一个|帮我写|帮我做|帮我分析|请分析|请解释|请教|你好|您好|如何|怎么|怎样|如何实现|怎么写|能否|可以帮我|想问下|我想问)[\s，,：:、]*)+/i, '').trim();
    cleaned = cleaned.replace(/^[？?！!，,。.\s]+/, '').trim();

    let result = cleaned || raw;
    if (images && images.length && (!text || !text.trim())) {
      result = (state.lang === 'en' ? '[Image] ' : '[图片] ') + result;
    }
    return result.slice(0, 24);
  },

  sniffAssistantTitle(content) {
    if (!content || typeof content !== 'string') return null;
    const text = content.trim();

    const headMatch = text.match(/(?:^|\n)#{1,3}\s+([^\n#`]{3,30})/);
    if (headMatch && headMatch[1]) {
      const h = headMatch[1].trim()
        .replace(/^[\d+.\s、]+/, '')
        .replace(/[：:。!！?？]+$/, '')
        .trim();
      if (h.length >= 2 && h.length <= 26 && !/^(引言|简介|概述|分析|总结|解答|步骤|方案|说明|Introduction|Overview|Summary|Analysis|Solution|Steps|Notes?|Warning)$/i.test(h)) {
        return h;
      }
    }

    const boldMatch = text.match(/(?:^|\n)\*\*([^*\n]{3,24})\*\*/);
    if (boldMatch && boldMatch[1]) {
      const b = boldMatch[1].trim()
        .replace(/^[\d+.\s、]+/, '')
        .replace(/[：:。!！?？]+$/, '')
        .trim();
      if (b.length >= 2 && b.length <= 24 && !/^(注意|提示|警告|总结|说明|步骤|方案|Introduction|Overview|Summary|Analysis|Solution|Steps|Notes?|Warning)$/i.test(b)) {
        return b;
      }
    }

    return null;
  },

  findFreeTextModels(list) {
    if (!Array.isArray(list) || !list.length) return [];
    const freeText = list.filter((m) => m && m.id && !hasImageGen(m) && isFree(m));
    if (!freeText.length) return [];

    const scoreModel = (m) => {
      const id = String(m.id || m.name || '');
      let score = 0;
      if (!hasReasoning(m)) score += 100;
      if (/\b(?:air|lite|flash|mini|tiny|chat|glm)\b|air|lite|flash|mini|tiny|glm/i.test(id)) score += 20;
      if (/-prev\b|preview|note/i.test(id)) score -= 30;
      return score;
    };

    return freeText
      .map((m, idx) => ({ m, score: scoreModel(m), idx }))
      .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
      .map((x) => x.m);
  },

  findFreeTextModel(list) {
    return this.findFreeTextModels(list)[0] || null;
  },

  async generateDynamicTitle({ conversation, promptText, responseText, modelsList, token, onUpdate }) {
    if (!conversation || conversation.customTitle || conversation.titleGenerated) return;
    if (activeTitleRequests.has(conversation.id)) return;

    const applyHeuristicFallback = async () => {
      if (conversation.customTitle || conversation.titleGenerated) return;
      const refined = this.sniffAssistantTitle(responseText);
      if (refined && refined !== conversation.title) {
        conversation.title = refined;
        conversation.titleGenerated = true;
        await ZenMuxDB.putConversation(conversation);
        if (typeof onUpdate === 'function') {
          onUpdate();
        }
      }
    };

    const candidates = this.findFreeTextModels(modelsList || state.rawModelList)
      .slice(0, 6)
      .map((m) => m.id)
      .filter(Boolean);
    if (!candidates.length) {
      await applyHeuristicFallback();
      return;
    }

    // Extract compact thematic nucleus (max 600 characters each)
    const cleanPrompt = (promptText || '').trim().slice(0, 600);
    const cleanResponse = (responseText || '').trim().slice(0, 600);
    if (!cleanPrompt) return;

    activeTitleRequests.add(conversation.id);

    try {
      const headers = {
        'Content-Type': 'application/json',
      };
      if (token) headers['X-Access-Token'] = token;

      const res = await fetch('/api/title', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: candidates[0],
          models: candidates,
          prompt: cleanPrompt,
          response: cleanResponse
        }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(22000) : undefined
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        await applyHeuristicFallback();
        return;
      }

      const newTitle = data && data.title && data.title.trim();

      if (newTitle && newTitle.length >= 2) {
        // Race Condition Guard: If user renamed or modified customTitle while in flight, discard
        if (conversation.customTitle) return;

        conversation.title = newTitle;
        conversation.titleGenerated = true;
        await ZenMuxDB.putConversation(conversation);

        if (typeof onUpdate === 'function') {
          onUpdate();
        }
      } else {
        await applyHeuristicFallback();
      }
    } catch (_) {
      await applyHeuristicFallback();
    } finally {
      activeTitleRequests.delete(conversation.id);
    }
  }
};

export function updateSidebarFooter() {
  if (!el.sidebarFooterText) return;
  const total = calculateSessionTokens(state.currentConv);
  if (total > 0) {
    el.sidebarFooterText.textContent = t('sidebar.localTokens', { total: total.toLocaleString() });
  } else {
    el.sidebarFooterText.textContent = t('sidebar.localOnly');
  }
}

export const TRACE_ICON_SVGS = {
  brain: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"></path><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"></path><path d="M12 5v13"></path></svg>',
  search: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>',
  magnifier: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"></circle><line x1="21" y1="21" x2="16.5" y2="16.5"></line></svg>',
  wsaFetch: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><circle cx="11.5" cy="14.5" r="2.5"></circle><line x1="13.5" y1="16.5" x2="15.5" y2="18.5"></line></svg>',
  doc: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>',
  scholar: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"></path><path d="M6 12v5c3 3 9 3 12 0v-5"></path></svg>',
  openalex: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.5"></circle><circle cx="6" cy="17" r="2.5"></circle><circle cx="18" cy="17" r="2.5"></circle><line x1="10.7" y1="7.2" x2="7.3" y2="14.8"></line><line x1="13.3" y1="7.2" x2="16.7" y2="14.8"></line><line x1="8.5" y1="17" x2="15.5" y2="17"></line></svg>',
  book: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>',
  news: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"></path><path d="M18 14h-8"></path><path d="M15 18h-5"></path><path d="M10 6h8v4h-8V6Z"></path></svg>',
  weather: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"></path></svg>',
  github: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"></line><circle cx="18" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><path d="M18 9a9 9 0 0 1-9 9"></path></svg>',
  chart: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>',
  code: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line></svg>',
  sandbox: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"></rect><polyline points="7 9 10 12 7 15"></polyline><line x1="12" y1="15" x2="17" y2="15"></line></svg>',
  memory: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>',
  compact: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>',
  tool: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>',
  chevron: '<svg class="activity-summary-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>',
  thoughtChevron: '<svg class="trace-thought-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>',
};

export function getMonogramHue(host) {
  let hash = 0;
  const s = String(host || 's');
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) - hash) + s.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % 360;
}

export function formatThinkingDuration(ms, lang = (state && state.lang) || 'zh') {
  const num = Number(ms) || 0;
  const totalSec = Math.max(1, Math.round(num / 1000));
  if (totalSec < 60) {
    return lang === 'en' ? `${totalSec}s` : `${totalSec} 秒`;
  }
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec % 60;
  if (lang === 'en') {
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  }
  return rem > 0 ? `${mins} 分 ${rem} 秒` : `${mins} 分钟`;
}

function buildThoughtRow(stepIdx, details) {
  const row = document.createElement('div');
  row.className = 'trace-step trace-thought';
  row.setAttribute('data-step-kind', 'thought');
  row._stepKind = 'thought';
  row._stepIdx = stepIdx;
  row._lastText = '';

  const gutter = document.createElement('span');
  gutter.className = 'trace-step-gutter';
  gutter.setAttribute('aria-hidden', 'true');
  gutter.innerHTML = TRACE_ICON_SVGS.brain;

  const thoughtDetails = document.createElement('details');
  thoughtDetails.className = 'trace-thought-details';
  thoughtDetails.open = Boolean(details._expandedThoughts && details._expandedThoughts.has(stepIdx));
  thoughtDetails.addEventListener('toggle', () => {
    const set = details._expandedThoughts;
    if (!set) return;
    if (thoughtDetails.open) set.add(stepIdx);
    else set.delete(stepIdx);
  });

  const thoughtSummary = document.createElement('summary');
  thoughtSummary.className = 'trace-thought-summary';
  const titleEl = document.createElement('span');
  titleEl.className = 'trace-thought-title';
  titleEl.textContent = t('chat.thoughtStepLabel');
  thoughtSummary.appendChild(titleEl);
  const chevronWrap = document.createElement('span');
  chevronWrap.setAttribute('aria-hidden', 'true');
  chevronWrap.innerHTML = TRACE_ICON_SVGS.thoughtChevron;
  thoughtSummary.appendChild(chevronWrap);

  const body = document.createElement('div');
  body.className = 'trace-thought-body';

  thoughtDetails.appendChild(thoughtSummary);
  thoughtDetails.appendChild(body);
  row.appendChild(gutter);
  row.appendChild(thoughtDetails);

  row._thoughtDetails = thoughtDetails;
  row._titleEl = titleEl;
  row._bodyEl = body;
  return row;
}

function buildToolRow(stepIdx) {
  const row = document.createElement('div');
  row.className = 'trace-step trace-tool';
  row.setAttribute('data-step-kind', 'tool');
  row._stepKind = 'tool';
  row._stepIdx = stepIdx;
  row._toolKey = '';

  const gutter = document.createElement('span');
  gutter.className = 'trace-step-gutter';
  gutter.setAttribute('aria-hidden', 'true');

  const main = document.createElement('div');
  main.className = 'trace-step-main trace-tool-row';

  const labelEl = document.createElement('span');
  labelEl.className = 'trace-tool-label';

  const queryEl = document.createElement('span');
  queryEl.className = 'trace-tool-query hide';

  const metaEl = document.createElement('span');
  metaEl.className = 'trace-tool-meta hide';

  main.appendChild(labelEl);
  main.appendChild(queryEl);
  main.appendChild(metaEl);
  row.appendChild(gutter);
  row.appendChild(main);

  row._gutterEl = gutter;
  row._labelEl = labelEl;
  row._queryEl = queryEl;
  row._metaEl = metaEl;
  return row;
}

export function updateActivityTraceElement(details, { trace, reasoning, thinkingMs = 0, isLive = false, expandedThoughts } = {}) {
  if (!details) return details;
  if (expandedThoughts !== undefined) {
    details._expandedThoughts = expandedThoughts;
  }

  const hasTrace = Array.isArray(trace) && trace.length > 0;
  const hasReasoning = typeof reasoning === 'string' && reasoning.trim().length > 0;
  const lang = (state && state.lang) || 'zh';

  details.classList.toggle('is-live', !!isLive);

  // 1. Update persistent <summary> children ONLY when content/state changes (zero flicker, instant clicks)
  const runningTool = isLive && hasTrace
    ? trace.findLast((s) => s && s.kind === 'tool' && s.status === 'running')
    : null;

  let labelText = '';
  let queryText = '';
  if (isLive && runningTool) {
    labelText = runningTool.activeLabel || t('chat.workingLive');
    queryText = runningTool.query || '';
  } else if (isLive) {
    labelText = (thinkingMs >= 2000)
      ? t('chat.workingLiveSec', { duration: formatThinkingDuration(thinkingMs, lang) })
      : t('chat.workingLive');
  } else if (thinkingMs > 0) {
    labelText = t('chat.workedDuration', { duration: formatThinkingDuration(thinkingMs, lang) });
  } else {
    labelText = t('chat.workedNoDuration');
  }

  const summaryKey = `${isLive ? 1 : 0}|${labelText}|${queryText}`;
  if (details._summaryKey !== summaryKey) {
    details._summaryKey = summaryKey;
    if (details._iconEl) {
      details._iconEl.classList.toggle('hide', !isLive);
    }
    if (details._labelEl && details._labelEl.textContent !== labelText) {
      details._labelEl.textContent = labelText;
    }
    if (details._queryEl) {
      details._queryEl.classList.toggle('hide', !queryText);
      if (queryText) {
        details._queryEl.textContent = queryText;
        details._queryEl.title = queryText;
      }
    }
  }

  // 2. Patch inner timeline steps in-place so nested <details class="trace-thought-details"> never resets
  const rail = details._railEl;
  if (!rail) return details;

  const steps = [];
  if (hasTrace) {
    trace.forEach((step) => {
      if (!step) return;
      if (step.kind === 'thought' && step.text && step.text.trim()) {
        steps.push({ kind: 'thought', text: step.text });
      } else if (step.kind === 'tool') {
        steps.push(step);
      }
    });
  } else if (hasReasoning) {
    steps.push({ kind: 'thought', text: reasoning });
  }

  const thoughtLabel = t('chat.thoughtStepLabel');

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    let row = rail.children[i];
    if (!row || row._stepKind !== step.kind) {
      const nextRow = step.kind === 'thought' ? buildThoughtRow(i, details) : buildToolRow(i);
      if (row && typeof rail.replaceChild === 'function') {
        rail.replaceChild(nextRow, row);
      } else if (row && typeof row.replaceWith === 'function') {
        row.replaceWith(nextRow);
      } else {
        rail.appendChild(nextRow);
      }
      row = nextRow;
    }

    if (step.kind === 'thought') {
      row._stepIdx = i;
      if (row._titleEl && row._titleEl.textContent !== thoughtLabel) {
        row._titleEl.textContent = thoughtLabel;
      }
      if (details._expandedThoughts && row._thoughtDetails) {
        const shouldOpen = details._expandedThoughts.has(i);
        if (row._thoughtDetails.open !== shouldOpen) {
          row._thoughtDetails.open = shouldOpen;
        }
      }
      if (row._lastText !== step.text) {
        row._lastText = step.text;
        row._bodyEl.innerHTML = renderMd(step.text);
      }
    } else {
      const isRunning = step.status === 'running';
      const isError = step.status === 'error';
      const stepLabel = isRunning ? (step.activeLabel || '') : (step.doneLabel || step.activeLabel || '');
      const queryVal = step.query || '';
      const metaVal = isRunning ? '' : (step.meta || '');
      const toolKey = `${step.iconKey || 'tool'}|${isRunning ? 1 : 0}|${isError ? 1 : 0}|${stepLabel}|${queryVal}|${metaVal}`;
      if (row._toolKey !== toolKey) {
        const prevRunning = row.classList.contains('is-running');
        const prevIcon = row._iconKey;
        row._toolKey = toolKey;
        row._iconKey = step.iconKey || 'tool';
        row.classList.toggle('is-running', isRunning);
        row.classList.toggle('is-error', isError);
        if (prevRunning !== isRunning || prevIcon !== row._iconKey) {
          const iconSvg = TRACE_ICON_SVGS[step.iconKey] || TRACE_ICON_SVGS.tool;
          row._gutterEl.innerHTML = isRunning ? '<span class="trace-mini-spinner"></span>' : iconSvg;
        }
        row._labelEl.textContent = stepLabel;
        row._queryEl.classList.toggle('hide', !queryVal);
        if (queryVal) {
          row._queryEl.textContent = queryVal;
          row._queryEl.title = queryVal;
        }
        row._metaEl.classList.toggle('hide', !metaVal);
        if (metaVal) {
          row._metaEl.textContent = metaVal;
        }
      }
    }
  }

  while (rail.children.length > steps.length) {
    const extra = rail.children[rail.children.length - 1];
    if (typeof rail.removeChild === 'function') {
      rail.removeChild(extra);
    } else {
      rail.children.pop();
    }
  }

  return details;
}

export function createActivityTraceElement({ trace, reasoning, thinkingMs, isLive = false, isOpen = false, expandedThoughts = null, onToggle } = {}) {
  const hasTrace = Array.isArray(trace) && trace.length > 0;
  const hasReasoning = typeof reasoning === 'string' && reasoning.trim().length > 0;
  if (!hasTrace && !hasReasoning) return null;

  const details = document.createElement('details');
  details.className = 'activity-trace' + (isLive ? ' is-live' : '');
  details.open = !!isOpen;
  details._expandedThoughts = expandedThoughts || new Set();
  details._summaryKey = '';

  if (typeof onToggle === 'function') {
    details.addEventListener('toggle', () => {
      onToggle(!!details.open);
    });
  }

  const summary = document.createElement('summary');
  summary.className = 'activity-summary';

  const iconEl = document.createElement('span');
  iconEl.className = 'activity-summary-icon is-spinning' + (isLive ? '' : ' hide');
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.innerHTML = '<span class="trace-mini-spinner"></span>';

  const labelEl = document.createElement('span');
  labelEl.className = 'activity-summary-label';

  const queryEl = document.createElement('span');
  queryEl.className = 'activity-summary-query hide';

  const chevronEl = document.createElement('span');
  chevronEl.className = 'activity-summary-chevron-wrap';
  chevronEl.setAttribute('aria-hidden', 'true');
  chevronEl.innerHTML = TRACE_ICON_SVGS.chevron;

  summary.appendChild(iconEl);
  summary.appendChild(labelEl);
  summary.appendChild(queryEl);
  summary.appendChild(chevronEl);

  const rail = document.createElement('div');
  rail.className = 'activity-rail';

  details.appendChild(summary);
  details.appendChild(rail);

  details._iconEl = iconEl;
  details._labelEl = labelEl;
  details._queryEl = queryEl;
  details._railEl = rail;

  updateActivityTraceElement(details, { trace, reasoning, thinkingMs, isLive, expandedThoughts: details._expandedThoughts });
  return details;
}

export function createSourcesListElement(sources) {
  const list = document.createElement('div');
  list.className = 'sources-list';
  (sources || []).forEach((s, idx) => {
    if (!s || !s.url) return;
    const safeHref = isSafeUrl(s.url) ? s.url : '#';
    const link = document.createElement('a');
    link.className = 'source-item';
    link.href = safeHref;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    const idxSpan = document.createElement('span');
    idxSpan.className = 'source-index';
    idxSpan.textContent = `[${idx + 1}]`;

    const titleSpan = document.createElement('span');
    titleSpan.className = 'source-title';
    titleSpan.textContent = s.title || s.url;
    titleSpan.title = s.title || s.url;

    const domSpan = document.createElement('span');
    domSpan.className = 'source-domain';
    domSpan.textContent = getHostname(s.url);

    link.appendChild(idxSpan);
    link.appendChild(titleSpan);
    link.appendChild(domSpan);
    list.appendChild(link);
  });
  return list;
}

export function createSourcesElement(sources) {
  if (!sources || !sources.length) return null;
  const srcBox = document.createElement('details');
  srcBox.className = 'msg-sources';
  const srcSummary = document.createElement('summary');
  const titleText = t('chat.sourcesTitle', { count: sources.length });
  srcSummary.innerHTML = `<span class="source-icon">✦</span> <strong>${titleText}</strong>`;
  srcBox.appendChild(srcSummary);
  srcBox.appendChild(createSourcesListElement(sources));
  return srcBox;
}

export function createActionsToolbar(msg, msgIndex, onRegenerate) {
  const container = document.createElement('div');
  container.className = 'msg-actions-container';

  const bar = document.createElement('div');
  bar.className = 'msg-actions';

  // 1. 复制按钮
  const copyBtn = document.createElement('button');
  copyBtn.className = 'msg-action-btn copy';
  copyBtn.title = t('chat.copyResponseTooltip');
  copyBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> ${t('chat.copyResponse')}`;
  copyBtn.addEventListener('click', () => {
    const textToCopy = msg.content || '';
    if (!textToCopy) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(textToCopy).then(() => {
        toast(t('common.copied') || '已复制到剪贴板', 'info');
      }).catch(() => fallbackCopy(textToCopy));
    } else {
      fallbackCopy(textToCopy);
    }
  });
  bar.appendChild(copyBtn);

  // 2. 重新生成按钮
  const regenBtn = document.createElement('button');
  regenBtn.className = 'msg-action-btn regen';
  regenBtn.title = t('chat.regenerateTooltip');
  regenBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg> ${t('chat.regenerate')}`;
  regenBtn.addEventListener('click', () => {
    if (isCurrentConvBusy()) {
      toast(t('chat.busyWaiting') || 'AI 正在回答中，请稍候…', 'info');
      return;
    }
    if (typeof onRegenerate === 'function') {
      onRegenerate(msgIndex);
    }
  });
  bar.appendChild(regenBtn);

  // 3. 分享/保存交互按钮 (紧随重新生成按钮)
  const shareBtn = document.createElement('button');
  shareBtn.className = 'msg-action-btn share-btn';
  shareBtn.title = t('chat.shareTooltip') || '分享或保存此交互';
  shareBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg> ${t('chat.share') || '分享'}`;

  let activeShareDrawer = null;
  shareBtn.addEventListener('click', () => {
    if (activeShareDrawer && container.contains(activeShareDrawer)) {
      if (typeof activeShareDrawer._close === 'function') {
        activeShareDrawer._close();
      } else {
        container.removeChild(activeShareDrawer);
      }
      activeShareDrawer = null;
      shareBtn.classList.remove('active');
    } else {
      if (activePlayerDrawer && container.contains(activePlayerDrawer)) {
        stopGlobalAudio();
        container.removeChild(activePlayerDrawer);
        activePlayerDrawer = null;
        ttsBtn.classList.remove('active');
      }
      import('./share.js').then(({ createShareDrawer }) => {
        if (activeShareDrawer && container.contains(activeShareDrawer)) return;
        activeShareDrawer = createShareDrawer(msg, msgIndex, () => {
          shareBtn.classList.remove('active');
          activeShareDrawer = null;
        });
        if (activeShareDrawer) {
          container.appendChild(activeShareDrawer);
          shareBtn.classList.add('active');
        }
      });
    }
  });
  bar.appendChild(shareBtn);

  // 4. Token 消耗详情展开按钮
  if (msg.usage && msg.usage.total_tokens) {
    const u = msg.usage;
    const infoBtn = document.createElement('button');
    infoBtn.className = 'msg-action-btn info-btn';
    infoBtn.title = t('chat.usageBtnTooltip');
    infoBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg> ${u.total_tokens.toLocaleString()} Tokens`;

    const usageCard = document.createElement('div');
    usageCard.className = 'msg-usage-card hide';

    infoBtn.addEventListener('click', () => {
      const isHidden = usageCard.classList.contains('hide');
      if (isHidden) {
        const sessTotal = calculateSessionTokens(state.currentConv);
        const modelName = msg.model || state.model || (state.lang === 'en' ? 'Model' : '大模型');
        const promptT = (u.prompt_tokens || 0).toLocaleString();
        const compT = (u.completion_tokens || 0).toLocaleString();
        const totalT = (u.total_tokens || 0).toLocaleString();
        const sessT = sessTotal.toLocaleString();

        usageCard.innerHTML = `
          <div class="usage-grid">
            <div class="usage-item"><span class="usage-lbl">${t('chat.usageInput')}</span><span class="usage-val">${promptT}</span></div>
            <div class="usage-item"><span class="usage-lbl">${t('chat.usageOutput')}</span><span class="usage-val">${compT}</span></div>
            <div class="usage-item highlight"><span class="usage-lbl">${t('chat.usageTurnTotal')}</span><span class="usage-val">${totalT}</span></div>
            <div class="usage-item"><span class="usage-lbl">${t('chat.usageSessionTotal')}</span><span class="usage-val">${sessT}</span></div>
          </div>
          <div class="usage-model-tag">${t('chat.usageModel', { model: esc(modelName) })}</div>
        `;
        usageCard.classList.remove('hide');
        infoBtn.classList.add('active');
      } else {
        usageCard.classList.add('hide');
        infoBtn.classList.remove('active');
      }
    });

    bar.appendChild(infoBtn);
    container.appendChild(usageCard);
  }

  // 5. 语音朗读按钮
  const ttsBtn = document.createElement('button');
  ttsBtn.className = 'msg-action-btn tts-btn';
  ttsBtn.title = t('chat.readAloudTooltip');
  ttsBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg> ${t('chat.readAloud')}`;

  let activePlayerDrawer = null;
  ttsBtn.addEventListener('click', () => {
    if (activeShareDrawer && container.contains(activeShareDrawer)) {
      if (typeof activeShareDrawer._close === 'function') {
        activeShareDrawer._close();
      } else {
        container.removeChild(activeShareDrawer);
      }
      activeShareDrawer = null;
      shareBtn.classList.remove('active');
    }
    if (activePlayerDrawer && container.contains(activePlayerDrawer)) {
      stopGlobalAudio();
      container.removeChild(activePlayerDrawer);
      activePlayerDrawer = null;
      ttsBtn.classList.remove('active');
    } else {
      activePlayerDrawer = createAudioPlayerDrawer(msg, () => {
        ttsBtn.classList.remove('active');
        activePlayerDrawer = null;
      }, toast);
      container.appendChild(activePlayerDrawer);
      ttsBtn.classList.add('active');
    }
  });

  bar.appendChild(ttsBtn);

  // 6. 紧凑型底部右侧参考来源胶囊 (overlapping domain monograms)
  if (msg && Array.isArray(msg.sources) && msg.sources.length) {
    const uniqueHosts = [];
    for (const s of msg.sources) {
      const host = s && s.url ? getHostname(s.url) : '';
      if (host && !uniqueHosts.includes(host)) {
        uniqueHosts.push(host);
        if (uniqueHosts.length >= 3) break;
      }
    }

    const sourcesPill = document.createElement('button');
    sourcesPill.type = 'button';
    sourcesPill.className = 'msg-sources-pill';
    sourcesPill.title = t('chat.sourcesTitle', { count: msg.sources.length });
    sourcesPill.setAttribute('aria-expanded', 'false');

    const stack = document.createElement('span');
    stack.className = 'sources-monogram-stack';
    stack.setAttribute('aria-hidden', 'true');
    uniqueHosts.forEach((host) => {
      const dot = document.createElement('span');
      dot.className = 'source-monogram-dot';
      const hue = getMonogramHue(host);
      dot.style.background = `hsl(${hue}, 42%, 44%)`;
      dot.textContent = host.charAt(0).toUpperCase() || '·';
      stack.appendChild(dot);
    });

    const pillLabel = document.createElement('span');
    pillLabel.textContent = msg.sources.length === 1
      ? t('chat.sourcesPillOne')
      : t('chat.sourcesPill', { count: msg.sources.length });

    sourcesPill.appendChild(stack);
    sourcesPill.appendChild(pillLabel);

    const sourcesDrawer = document.createElement('div');
    sourcesDrawer.className = 'msg-sources-drawer hide';
    sourcesDrawer.appendChild(createSourcesListElement(msg.sources));

    sourcesPill.addEventListener('click', () => {
      const isHidden = sourcesDrawer.classList.contains('hide');
      sourcesDrawer.classList.toggle('hide', !isHidden);
      sourcesPill.classList.toggle('active', isHidden);
      sourcesPill.setAttribute('aria-expanded', String(isHidden));
    });

    bar.appendChild(sourcesPill);
    container.appendChild(sourcesDrawer);
  }

  container.appendChild(bar);
  return container;
}

export function createImageCard(item, onRegenerate) {
  const card = document.createElement('div');
  card.className = 'img-card-wrap';

  const preview = document.createElement('div');
  preview.className = 'img-card-preview';

  if (item.loading) {
    preview.innerHTML = `
      <div class="img-card-skeleton">
        <div class="img-card-skeleton-spinner"></div>
        <div class="img-card-skeleton-text">${t('chat.imageRenderingProgress', { elapsed: 1 })}</div>
      </div>
    `;
  } else if (item.src) {
    const img = document.createElement('img');
    img.src = item.src;
    img.alt = item.prompt || t('chat.imageAlt');
    img.loading = 'lazy';
    img.addEventListener('click', () => openLightbox(item.src));
    preview.appendChild(img);
  }

  card.appendChild(preview);

  if (item.revisedPrompt && item.revisedPrompt !== item.prompt) {
    const rev = document.createElement('div');
    rev.className = 'img-card-revised';
    rev.innerHTML = `<strong>${state.lang === 'en' ? 'Revised Prompt:' : '精修提示词:'}</strong> ${esc(item.revisedPrompt)}`;
    card.appendChild(rev);
  }

  if (!item.loading && item.src) {
    const footer = document.createElement('div');
    footer.className = 'img-card-footer';

    const meta = document.createElement('div');
    meta.className = 'img-card-meta';
    meta.textContent = `${item.size || '1024x1024'} · ${item.model ? item.model.split('/').pop() : (state.lang === 'en' ? 'Image' : '生图')}`;
    footer.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'img-card-actions';

    // 1. 下载按钮 (优先利用本地二进制 Blob，若为远程链接则借助边缘代理下载以防浏览器跨域拦截)
    const dlBtn = document.createElement('button');
    dlBtn.className = 'img-card-btn';
    dlBtn.title = state.lang === 'en' ? 'Download HD image (PNG)' : '下载高清图片 (PNG)';
    dlBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg> ${state.lang === 'en' ? 'Download' : '下载'}`;
    dlBtn.addEventListener('click', async () => {
      try {
        let downloadUrl = item.src;
        let objectUrlToRevoke = null;
        if (item.blob) {
          downloadUrl = URL.createObjectURL(item.blob);
          objectUrlToRevoke = downloadUrl;
        } else if (item.src && item.src.startsWith('http')) {
          try {
            const tokenHeader = (state && state.token) ? { 'X-Access-Token': state.token } : {};
            const res = await fetch(`/api/image-stream?url=${encodeURIComponent(item.src)}`, { headers: tokenHeader });
            if (res.ok) {
              const b = await res.blob();
              item.blob = b;
              downloadUrl = URL.createObjectURL(b);
              objectUrlToRevoke = downloadUrl;
            }
          } catch (_) {}
        }
        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = `zenmux-${Date.now()}.png`;
        a.click();
        if (objectUrlToRevoke) {
          setTimeout(() => URL.revokeObjectURL(objectUrlToRevoke), 10000);
        }
      } catch (e) {
        window.open(item.src, '_blank');
      }
    });
    actions.appendChild(dlBtn);

    // 2. 复制图片到剪贴板
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof window !== 'undefined' && window.ClipboardItem && item.blob) {
      const copyBtn = document.createElement('button');
      copyBtn.className = 'img-card-btn';
      copyBtn.title = state.lang === 'en' ? 'Copy image to clipboard' : '复制图片到剪贴板';
      copyBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> ${t('common.copy')}`;
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ [item.blob.type || 'image/png']: item.blob })
          ]);
          toast(state.lang === 'en' ? 'Image copied to clipboard' : '图片已复制到剪贴板', 'info');
        } catch (e) {
          toast(state.lang === 'en' ? 'Copy failed, click Download instead' : '复制失败，可直接点击下载', 'error');
        }
      });
      actions.appendChild(copyBtn);
    }

    footer.appendChild(actions);
    card.appendChild(footer);
  }

  return card;
}

const ARTIFACT_DL_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';

function getArtifactExtClass(ext) {
  if (ext === 'pdf') return 'ext-pdf';
  if (ext === 'docx' || ext === 'doc') return 'ext-docx';
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return 'ext-xlsx';
  if (ext === 'pptx' || ext === 'ppt') return 'ext-pptx';
  if (['py', 'js', 'ts', 'json', 'html', 'htm', 'md', 'sh', 'sql', 'xml', 'yaml', 'yml'].includes(ext)) return 'ext-code';
  return '';
}

async function downloadArtifact(artifactMeta) {
  if (!artifactMeta || !artifactMeta.id) return;
  try {
    const rec = await ZenMuxDB.getArtifact(artifactMeta.id);
    if (!rec || !rec.blob) {
      toast(t('chat.artifactExpired'), 'info');
      return;
    }
    const url = URL.createObjectURL(rec.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = artifactMeta.name || rec.name || 'download';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  } catch (_) {
    toast(t('chat.artifactExpired'), 'error');
  }
}

export function createArtifactsElement(artifacts) {
  if (!Array.isArray(artifacts) || !artifacts.length) return null;
  const wrap = document.createElement('div');
  wrap.className = 'msg-artifacts';

  artifacts.forEach((art) => {
    if (!art || !art.id) return;
    const name = art.name || 'file';
    const mime = art.mime || 'application/octet-stream';
    const ext = (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
    const isImage = mime.startsWith('image/');

    if (isImage) {
      const card = document.createElement('div');
      card.className = 'artifact-image-card';

      const preview = document.createElement('div');
      preview.className = 'artifact-image-preview';

      const imgEl = document.createElement('img');
      imgEl.alt = t('chat.artifactPreviewAlt', { name });
      imgEl.loading = 'lazy';
      preview.appendChild(imgEl);

      ZenMuxDB.getArtifact(art.id).then((rec) => {
        if (!rec || !rec.blob) {
          preview.innerHTML = `<div class="artifact-image-expired">${esc(t('chat.artifactExpired'))}</div>`;
          return;
        }
        const url = registerThreadObjectUrl(URL.createObjectURL(rec.blob));
        imgEl.src = url;
        imgEl.addEventListener('click', () => openLightbox(url));
      }).catch(() => {
        preview.innerHTML = `<div class="artifact-image-expired">${esc(t('chat.artifactExpired'))}</div>`;
      });

      const footer = document.createElement('div');
      footer.className = 'artifact-image-footer';

      const meta = document.createElement('div');
      meta.className = 'artifact-meta';
      const nameEl = document.createElement('span');
      nameEl.className = 'artifact-name';
      nameEl.textContent = name;
      nameEl.title = name;
      const sizeEl = document.createElement('span');
      sizeEl.className = 'artifact-size';
      sizeEl.textContent = formatSize(art.size || 0);
      meta.appendChild(nameEl);
      meta.appendChild(sizeEl);

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'artifact-dl-btn';
      dlBtn.title = t('chat.artifactDownload');
      dlBtn.innerHTML = `${ARTIFACT_DL_SVG}<span>${esc(t('chat.artifactDownload'))}</span>`;
      dlBtn.addEventListener('click', () => downloadArtifact(art));

      footer.appendChild(meta);
      footer.appendChild(dlBtn);
      card.appendChild(preview);
      card.appendChild(footer);
      wrap.appendChild(card);
    } else {
      const card = document.createElement('div');
      card.className = 'artifact-file-card';

      const badge = document.createElement('span');
      const extCls = getArtifactExtClass(ext);
      badge.className = 'artifact-badge' + (extCls ? ` ${extCls}` : '');
      badge.textContent = (ext || 'FILE').slice(0, 4).toUpperCase();

      const meta = document.createElement('div');
      meta.className = 'artifact-meta';
      const nameEl = document.createElement('span');
      nameEl.className = 'artifact-name';
      nameEl.textContent = name;
      nameEl.title = name;
      const sizeEl = document.createElement('span');
      sizeEl.className = 'artifact-size';
      sizeEl.textContent = formatSize(art.size || 0);
      meta.appendChild(nameEl);
      meta.appendChild(sizeEl);

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'artifact-dl-btn';
      dlBtn.title = t('chat.artifactDownload');
      dlBtn.innerHTML = `${ARTIFACT_DL_SVG}<span>${esc(t('chat.artifactDownload'))}</span>`;
      dlBtn.addEventListener('click', () => downloadArtifact(art));

      card.appendChild(badge);
      card.appendChild(meta);
      card.appendChild(dlBtn);
      wrap.appendChild(card);
    }
  });

  return wrap.childNodes.length ? wrap : null;
}

export function createCompactionDivider(compaction) {
  const details = document.createElement('details');
  details.className = 'compaction-divider';

  const count = (compaction && compaction.summarizedCount) || 0;
  const tokens = ((compaction && compaction.promptTokensBefore) || 0).toLocaleString();
  const limit = ((compaction && compaction.contextLength) || 0).toLocaleString();
  const round = (compaction && compaction.compactionCount) || 1;

  const summary = document.createElement('summary');
  summary.className = 'compaction-divider-bar';
  summary.innerHTML =
    `<span class="compaction-divider-line" aria-hidden="true"></span>` +
    `<span class="compaction-divider-pill">` +
      `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
        `<polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>` +
        `<polyline points="2 17 12 22 22 17"></polyline>` +
        `<polyline points="2 12 12 17 22 12"></polyline>` +
      `</svg>` +
      `<span>${esc(t('chat.compactionBanner', { count }))}</span>` +
      `<svg class="compaction-divider-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
        `<polyline points="6 9 12 15 18 9"></polyline>` +
      `</svg>` +
    `</span>` +
    `<span class="compaction-divider-line" aria-hidden="true"></span>`;

  const card = document.createElement('div');
  card.className = 'compaction-summary-card';

  const meta = document.createElement('div');
  meta.className = 'compaction-summary-meta';
  meta.textContent = t('chat.compactionMeta', { count, tokens, limit, round });

  const body = document.createElement('div');
  body.className = 'compaction-summary-body';
  body.innerHTML = renderMd((compaction && compaction.summaryText) || '');

  card.appendChild(meta);
  card.appendChild(body);
  details.appendChild(summary);
  details.appendChild(card);
  return details;
}

export function applyCompactionToThreadDom(threadInner, conv) {
  if (!threadInner) return;
  threadInner.querySelectorAll('.compaction-divider').forEach((n) => n.remove());
  const msgNodes = threadInner.querySelectorAll('.msg[data-msg-index]');
  msgNodes.forEach((n) => n.classList.remove('is-compacted'));

  if (!conv || !conv.compaction || !conv.compaction.summaryText) return;
  const wIdx = findCompactionWatermarkIndex(conv);
  if (wIdx < 0) return;

  let targetNode = null;
  msgNodes.forEach((n) => {
    const idx = Number(n.getAttribute('data-msg-index'));
    if (Number.isFinite(idx) && idx <= wIdx) {
      n.classList.add('is-compacted');
    }
    if (idx === wIdx) targetNode = n;
  });

  if (targetNode && typeof targetNode.after === 'function') {
    targetNode.after(createCompactionDivider(conv.compaction));
  }
}

export function bubble(role, content, images, reasoning, files, displayContent, sources, usage, model, msgIndex, onRegenerate, imageMeta, traceMeta = null) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  if (typeof msgIndex === 'number') {
    wrap.setAttribute('data-msg-index', String(msgIndex));
  }

  const col = document.createElement('div');
  col.className = 'body';

  // 1. 若为图像生成消息 (imageMeta 存在)
  if (role === 'assistant' && imageMeta) {
    const cardWrap = document.createElement('div');
    cardWrap.className = 'img-card-container';
    cardWrap.innerHTML = `
      <div class="img-card-wrap">
        <div class="img-card-preview">
          <div class="img-card-skeleton">
            <div class="img-card-skeleton-spinner"></div>
            <div class="img-card-skeleton-text">${state.lang === 'en' ? 'Loading local image…' : '正在读取本地图像…'}</div>
          </div>
        </div>
      </div>
    `;
    col.appendChild(cardWrap);

    if (imageMeta.imageId || imageMeta.url) {
      import('./db.js').then(({ ZenMuxDB }) => {
        const fetchRecord = imageMeta.imageId ? ZenMuxDB.getImage(imageMeta.imageId) : Promise.resolve(null);
        fetchRecord.then((rec) => {
          if (rec && rec.blob) {
            const src = registerThreadObjectUrl(URL.createObjectURL(rec.blob));
            const card = createImageCard({
              src,
              blob: rec.blob,
              prompt: rec.prompt || content,
              revisedPrompt: rec.revisedPrompt || imageMeta.revisedPrompt,
              model: rec.model || model,
              size: rec.size || imageMeta.size,
              quality: rec.quality || imageMeta.quality
            }, onRegenerate);
            cardWrap.replaceWith(card);
          } else if (imageMeta.url || (rec && rec.url)) {
            const fallbackSrc = imageMeta.url || (rec && rec.url);
            const card = createImageCard({
              src: fallbackSrc,
              prompt: (rec && rec.prompt) || content,
              revisedPrompt: (rec && rec.revisedPrompt) || imageMeta.revisedPrompt,
              model: (rec && rec.model) || model,
              size: (rec && rec.size) || imageMeta.size,
              quality: (rec && rec.quality) || imageMeta.quality
            }, onRegenerate);
            cardWrap.replaceWith(card);

            // Self-healing: if historical record has remote URL but missing blob, cache via image-stream
            if (imageMeta.imageId && fallbackSrc && fallbackSrc.startsWith('http')) {
              const tokenHeader = (state && state.token) ? { 'X-Access-Token': state.token } : {};
              fetch(`/api/image-stream?url=${encodeURIComponent(fallbackSrc)}`, { headers: tokenHeader })
                .then((r) => (r.ok ? r.blob() : null))
                .catch(() => fetch(fallbackSrc).then((r) => (r.ok ? r.blob() : null)).catch(() => null))
                .then((fetchedBlob) => {
                  if (fetchedBlob) {
                    ZenMuxDB.putImage(imageMeta.imageId, fetchedBlob, {
                      prompt: (rec && rec.prompt) || content,
                      revisedPrompt: (rec && rec.revisedPrompt) || imageMeta.revisedPrompt,
                      model: (rec && rec.model) || model,
                      size: (rec && rec.size) || imageMeta.size,
                      quality: (rec && rec.quality) || imageMeta.quality,
                      url: fallbackSrc,
                      createdAt: (rec && rec.createdAt) || Date.now()
                    }).catch(() => {});
                  }
                })
                .catch(() => {});
            }
          } else {
            const promptText = (rec && rec.prompt) || content || '';
            const modelText = (rec && rec.model) || (imageMeta && imageMeta.model) || model || '';
            const sizeText = (rec && rec.size) || (imageMeta && imageMeta.size) || '';

            cardWrap.innerHTML = `
              <div class="img-card-wrap" style="padding:14px 16px;border:1px dashed var(--line);background:rgba(255,255,255,.015);box-shadow:none">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;gap:8px">
                  <div style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--fg-dim)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="opacity:.8"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>
                    <span>${t('chat.imageExpired')}</span>
                  </div>
                  ${modelText ? `<div style="font-size:11px;color:var(--fg-dim);opacity:.7">${esc(modelText.split('/').pop())}${sizeText ? ' · ' + esc(sizeText) : ''}</div>` : ''}
                </div>
                <div style="font-size:12px;color:var(--fg-dim);line-height:1.6;margin-bottom:12px">
                  <div>${t('chat.imageExpiredDesc1')}</div>
                  <div>${t('chat.imageExpiredDesc2')}</div>
                </div>
                ${promptText ? `
                <div style="display:flex;align-items:center;justify-content:space-between;padding-top:10px;border-top:1px solid var(--line);gap:8px">
                  <div style="font-size:11.5px;color:var(--fg-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px" title="${esc(promptText)}">${esc(promptText)}</div>
                  <button class="img-card-btn copy-prompt-btn" style="white-space:nowrap">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                    ${t('chat.copyPrompt')}
                  </button>
                </div>` : ''}
              </div>
            `;

            const copyBtn = cardWrap.querySelector('.copy-prompt-btn');
            if (copyBtn && promptText) {
              copyBtn.addEventListener('click', async () => {
                try {
                  await navigator.clipboard.writeText(promptText);
                  toast(t('chat.promptCopied'), 'success');
                } catch (_) {
                  toast(state.lang === 'en' ? 'Copy failed, please select manually' : '复制失败，请手动选取', 'error');
                }
              });
            }
          }
        }).catch(() => {
          if (imageMeta.url) {
            const card = createImageCard({
              src: imageMeta.url,
              prompt: content,
              revisedPrompt: imageMeta.revisedPrompt,
              model: model,
              size: imageMeta.size,
              quality: imageMeta.quality
            }, onRegenerate);
            cardWrap.replaceWith(card);
          } else {
            cardWrap.innerHTML = `<div class="msg-text" style="color:var(--danger);font-size:12px;padding:8px">${state.lang === 'en' ? 'Failed to read local image' : '读取本地图片异常'}</div>`;
          }
        });
      });
    }

    wrap.appendChild(col);
    return wrap;
  }

  // 2. 若附带图片，渲染图片网格
  if (images && images.length) {
    const grid = document.createElement('div');
    grid.className = 'msg-images';
    images.forEach((img) => {
      const thumb = document.createElement('div');
      thumb.className = 'msg-img-thumb';
      const imgTag = document.createElement('img');
      imgTag.src = img.dataUrl;
      imgTag.alt = img.name || (state.lang === 'en' ? 'Image' : '图片');
      imgTag.loading = 'lazy';
      thumb.addEventListener('click', () => openLightbox(img.dataUrl));
      thumb.appendChild(imgTag);
      grid.appendChild(thumb);
    });
    col.appendChild(grid);
  }

  // 3. 若附带源码/文档附件，渲染可折叠卡片
  if (files && files.length) {
    const fileBox = document.createElement('div');
    fileBox.className = 'msg-files';
    files.forEach((f) => {
      const card = document.createElement('details');
      card.className = 'msg-file-card';
      const summary = document.createElement('summary');
      const linesStr = f.lines ? ` · ${t('chat.linesCount', { count: f.lines })}` : '';
      summary.innerHTML = `<strong>${esc(f.name)}</strong> <span style="font-size:11px;color:var(--fg-dim);margin-left:auto">${formatSize(f.size)}${linesStr}</span>`;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = f.text || '';
      pre.appendChild(code);
      card.appendChild(summary);
      card.appendChild(pre);
      fileBox.appendChild(card);
    });
    col.appendChild(fileBox);
  }

  // 4. AI Assistant 结构: 折叠式思考与工具时间线 (Activity Trace) -> 正文 (Text) -> 底部工具栏与来源胶囊 (Toolbar + Sources Pill)
  if (role === 'assistant') {
    const storedMsg = (state.currentConv && Array.isArray(state.currentConv.messages) && typeof msgIndex === 'number')
      ? state.currentConv.messages[msgIndex]
      : null;
    const effectiveTrace = (traceMeta && traceMeta.trace) || (storedMsg && storedMsg.trace) || undefined;
    const effectiveThinkingMs = (traceMeta && traceMeta.thinkingMs) || (storedMsg && storedMsg.thinkingMs) || 0;
    const effectiveSources = sources || (storedMsg && storedMsg.sources) || undefined;
    const effectiveArtifacts = (storedMsg && Array.isArray(storedMsg.artifacts) && storedMsg.artifacts.length)
      ? storedMsg.artifacts
      : undefined;

    // (a) 折叠式活动时间线 (默认收起为单行摘要，点击展开无边框竖线轨迹)
    const traceEl = createActivityTraceElement({
      trace: effectiveTrace,
      reasoning,
      thinkingMs: effectiveThinkingMs,
      isLive: false,
      isOpen: false,
    });
    if (traceEl) col.appendChild(traceEl);

    // (b) 正文回复 (Markdown Text)
    if (content || (!reasoning && !(effectiveTrace && effectiveTrace.length) && !effectiveArtifacts)) {
      const textNode = document.createElement('div');
      textNode.className = 'msg-text';
      textNode.innerHTML = renderMd(content || '');
      col.appendChild(textNode);
    }

    // (b.5) 生成的文件与图表产物卡片 (Sandbox Artifacts)
    if (effectiveArtifacts) {
      const artifactsEl = createArtifactsElement(effectiveArtifacts);
      if (artifactsEl) col.appendChild(artifactsEl);
    }

    // (c) 操作工具栏 + 底部右侧参考来源胶囊（仅对已生成完毕的 Assistant 消息）
    if (content || reasoning || (effectiveTrace && effectiveTrace.length) || effectiveArtifacts) {
      const fullMsg = storedMsg
        ? (effectiveSources && !storedMsg.sources ? { ...storedMsg, sources: effectiveSources } : storedMsg)
        : { content, reasoning, sources: effectiveSources, artifacts: effectiveArtifacts, usage, model, trace: effectiveTrace, thinkingMs: effectiveThinkingMs };
      if (fullMsg && fullMsg.partial) {
        const notice = document.createElement('div');
        notice.className = 'partial-notice';
        notice.textContent = t('chat.partialSavedNotice');
        col.appendChild(notice);
      }
      const actionsBar = createActionsToolbar(fullMsg, msgIndex, onRegenerate);
      col.appendChild(actionsBar);
    }
  } else {
    // 5. 用户消息正文
    const textNode = document.createElement('div');
    textNode.className = 'msg-text';
    textNode.textContent = displayContent || content || '';
    col.appendChild(textNode);
  }

  wrap.appendChild(col);
  return wrap;
}

export function appendBubble(role, sources, msgIndex) {
  const wrap = bubble(role, '', null, '', null, '', sources, null, null, typeof msgIndex === 'number' ? msgIndex : null, null);
  if (el.threadInner) el.threadInner.appendChild(wrap);
  return wrap.querySelector('.body');
}

/* ---------- Custom Parameter Pickers (Visual Parity with Model Picker) ---------- */

export function closeAllParamPickers() {
  document.querySelectorAll('.param-picker-wrap.open').forEach((w) => {
    w.classList.remove('open');
    const b = w.querySelector('.param-picker-btn');
    if (b) b.setAttribute('aria-expanded', 'false');
  });
}

export function syncParamPicker(selectEl) {
  if (selectEl && typeof selectEl._syncParamPicker === 'function') {
    selectEl._syncParamPicker();
  }
}

export function initParamPickers() {
  const selects = [
    el.effort,
    el.imageSize,
    el.imageQuality,
    el.imageBackground
  ].filter(Boolean);

  selects.forEach((sel) => {
    if (sel.dataset.hasParamPicker) return;
    sel.dataset.hasParamPicker = 'true';

    // Visually conceal native select while maintaining complete accessibility and form value state
    sel.classList.add('param-select-hidden');
    sel.setAttribute('tabindex', '-1');
    sel.setAttribute('aria-hidden', 'true');

    const wrap = document.createElement('div');
    wrap.className = 'param-picker-wrap' + (sel.id === 'effort' ? ' align-right' : '');
    wrap.id = `param-picker-${sel.id}`;

    const btn = document.createElement('button');
    btn.className = 'param-picker-btn';
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', sel.id === 'effort' ? 'dialog' : 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', `param-picker-panel-${sel.id}`);
    btn.title = sel.title || '';

    if (sel.id === 'effort') {
      const iconWrap = document.createElement('span');
      iconWrap.className = 'param-picker-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.innerHTML =
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"></path>' +
        '<path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"></path>' +
        '<path d="M12 5v13"></path>' +
        '<path d="M9.5 9.5a2 2 0 0 0 2.5 1.9"></path>' +
        '<path d="M14.5 9.5a2 2 0 0 1-2.5 1.9"></path>' +
        '</svg>';
      btn.appendChild(iconWrap);
    }

    const label = document.createElement('span');
    label.className = 'param-picker-label';

    const arrowSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrowSvg.setAttribute('class', 'param-picker-arrow');
    arrowSvg.setAttribute('width', '11');
    arrowSvg.setAttribute('height', '11');
    arrowSvg.setAttribute('viewBox', '0 0 24 24');
    arrowSvg.setAttribute('fill', 'none');
    arrowSvg.setAttribute('stroke', 'currentColor');
    arrowSvg.setAttribute('stroke-width', '2');
    arrowSvg.setAttribute('stroke-linecap', 'round');
    arrowSvg.setAttribute('stroke-linejoin', 'round');
    const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    polyline.setAttribute('points', '6 9 12 15 18 9');
    arrowSvg.appendChild(polyline);

    btn.appendChild(label);
    if (sel.id !== 'effort') {
      btn.appendChild(arrowSvg);
    }

    const panel = document.createElement('div');
    panel.id = `param-picker-panel-${sel.id}`;
    panel.className = 'param-picker-panel' + (sel.id === 'effort' ? ' effort-slider-panel' : '');
    panel.setAttribute('role', sel.id === 'effort' ? 'dialog' : 'listbox');
    if (sel.id === 'effort') {
      panel.addEventListener('click', (e) => e.stopPropagation());
    }

    wrap.appendChild(btn);
    wrap.appendChild(panel);

    if (sel.parentNode) {
      sel.parentNode.insertBefore(wrap, sel.nextSibling);
    }

    const EFFORT_STEPS = sel.id === 'effort' ? [
      { value: 'off', titleKey: 'params.effortLevelOff', descKey: 'params.effortDescOff' },
      { value: 'minimal', titleKey: 'params.effortLevelMinimal', descKey: 'params.effortDescMinimal' },
      { value: 'low', titleKey: 'params.effortLevelLow', descKey: 'params.effortDescLow' },
      { value: '', titleKey: 'params.effortLevelDefault', descKey: 'params.effortDescDefault' },
      { value: 'high', titleKey: 'params.effortLevelHigh', descKey: 'params.effortDescHigh' },
      { value: 'xhigh', titleKey: 'params.effortLevelXhigh', descKey: 'params.effortDescXhigh' },
    ] : null;
    const EFFORT_MAX_IDX = EFFORT_STEPS ? EFFORT_STEPS.length - 1 : 0;

    let sliderTitleEl = null;
    let sliderSubEl = null;
    let sliderTrackEl = null;
    let sliderDotEls = [];
    let sliderScaleLeftEl = null;
    let sliderScaleRightEl = null;

    function resolveEffortIndex() {
      const val = sel.value === 'medium' ? '' : (sel.value || '');
      const idx = EFFORT_STEPS.findIndex((s) => s.value === val);
      return idx >= 0 ? idx : 3;
    }

    function applyEffortStep(idx) {
      const clamped = Math.max(0, Math.min(EFFORT_MAX_IDX, idx));
      const nextVal = EFFORT_STEPS[clamped].value;
      if (sel.value !== nextVal) {
        sel.value = nextVal;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      syncUI();
    }

    function syncUI() {
      btn.disabled = !!sel.disabled;
      btn.title = sel.title || '';
      const activeOpt = Array.from(sel.options).find((o) => o.value === sel.value) || sel.options[0];
      label.textContent = activeOpt ? activeOpt.textContent : '';

      if (sel.id === 'effort' && EFFORT_STEPS) {
        const idx = resolveEffortIndex();
        const step = EFFORT_STEPS[idx];
        const isOff = step.value === 'off';
        const ratio = EFFORT_MAX_IDX > 0 ? idx / EFFORT_MAX_IDX : 0;
        btn.classList.toggle('is-off', isOff);
        btn.classList.toggle('is-active', !isOff && !sel.disabled);
        panel.classList.toggle('is-off', isOff);
        panel.style.setProperty('--effort-ratio', String(ratio));
        panel.style.setProperty('--effort-fill-width', idx === 0 ? '0px' : `calc(28px + (100% - 28px) * ${ratio})`);

        const titleText = t(step.titleKey);
        const descText = t(step.descKey);
        if (!sel.disabled && !(sel.dataset && sel.dataset.capability === 'loading')) {
          if (btn.title !== descText) btn.title = descText;
        }
        if (sliderTitleEl) sliderTitleEl.textContent = titleText;
        if (sliderSubEl) sliderSubEl.textContent = descText;
        if (sliderScaleLeftEl) sliderScaleLeftEl.textContent = t('params.effortLevelOff');
        if (sliderScaleRightEl) sliderScaleRightEl.textContent = t('params.effortLevelXhigh');
        if (sliderTrackEl) {
          sliderTrackEl.setAttribute('aria-valuenow', String(idx));
          sliderTrackEl.setAttribute('aria-valuetext', titleText);
        }
        sliderDotEls.forEach((dot, dotIdx) => {
          dot.classList.toggle('in-fill', idx > 0 && dotIdx < idx);
          dot.classList.toggle('is-current', dotIdx === idx);
        });
        return;
      }

      panel.querySelectorAll('.param-picker-item').forEach((item) => {
        const isMatch = item.getAttribute('data-value') === sel.value;
        item.classList.toggle('active', isMatch);
        item.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      });
    }

    function renderEffortSlider() {
      panel.replaceChildren();

      const header = document.createElement('div');
      header.className = 'effort-slider-header';
      sliderTitleEl = document.createElement('div');
      sliderTitleEl.className = 'effort-slider-title';
      sliderSubEl = document.createElement('div');
      sliderSubEl.className = 'effort-slider-sub';
      header.appendChild(sliderTitleEl);
      header.appendChild(sliderSubEl);

      sliderTrackEl = document.createElement('div');
      sliderTrackEl.className = 'effort-slider-track';
      sliderTrackEl.setAttribute('role', 'slider');
      sliderTrackEl.setAttribute('tabindex', '0');
      sliderTrackEl.setAttribute('aria-valuemin', '0');
      sliderTrackEl.setAttribute('aria-valuemax', String(EFFORT_MAX_IDX));
      sliderTrackEl.setAttribute('aria-label', t('params.effortTitle'));

      const fill = document.createElement('div');
      fill.className = 'effort-slider-fill';
      sliderTrackEl.appendChild(fill);

      const dotsWrap = document.createElement('div');
      dotsWrap.className = 'effort-slider-dots';
      sliderDotEls = EFFORT_STEPS.map((_, idx) => {
        const dot = document.createElement('span');
        dot.className = 'effort-slider-dot';
        const frac = EFFORT_MAX_IDX > 0 ? idx / EFFORT_MAX_IDX : 0;
        dot.style.left = `calc(14px + (100% - 28px) * ${frac})`;
        dotsWrap.appendChild(dot);
        return dot;
      });
      sliderTrackEl.appendChild(dotsWrap);

      const thumb = document.createElement('div');
      thumb.className = 'effort-slider-thumb';
      sliderTrackEl.appendChild(thumb);

      const scale = document.createElement('div');
      scale.className = 'effort-slider-scale';
      sliderScaleLeftEl = document.createElement('span');
      sliderScaleRightEl = document.createElement('span');
      scale.appendChild(sliderScaleLeftEl);
      scale.appendChild(sliderScaleRightEl);

      let dragging = false;
      function stepFromClientX(clientX) {
        const rect = sliderTrackEl.getBoundingClientRect();
        const usable = Math.max(1, rect.width - 28);
        const frac = Math.min(1, Math.max(0, (clientX - rect.left - 14) / usable));
        return Math.round(frac * EFFORT_MAX_IDX);
      }

      sliderTrackEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragging = true;
        sliderTrackEl.classList.add('dragging');
        if (typeof sliderTrackEl.setPointerCapture === 'function') {
          try { sliderTrackEl.setPointerCapture(e.pointerId); } catch (_) {}
        }
        applyEffortStep(stepFromClientX(e.clientX));
      });

      sliderTrackEl.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        applyEffortStep(stepFromClientX(e.clientX));
      });

      function endDrag(e) {
        if (!dragging) return;
        dragging = false;
        sliderTrackEl.classList.remove('dragging');
        if (typeof sliderTrackEl.releasePointerCapture === 'function' && e && e.pointerId !== undefined) {
          try { sliderTrackEl.releasePointerCapture(e.pointerId); } catch (_) {}
        }
      }

      sliderTrackEl.addEventListener('pointerup', endDrag);
      sliderTrackEl.addEventListener('pointercancel', endDrag);

      sliderTrackEl.addEventListener('keydown', (e) => {
        const cur = resolveEffortIndex();
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          applyEffortStep(cur - 1);
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          applyEffortStep(cur + 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          applyEffortStep(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          applyEffortStep(EFFORT_MAX_IDX);
        } else if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          wrap.classList.remove('open');
          btn.setAttribute('aria-expanded', 'false');
          btn.focus();
        }
      });

      panel.appendChild(header);
      panel.appendChild(sliderTrackEl);
      panel.appendChild(scale);
      syncUI();
    }

    function renderOptions() {
      if (sel.id === 'effort' && EFFORT_STEPS) {
        renderEffortSlider();
        return;
      }
      panel.replaceChildren();
      Array.from(sel.options).forEach((opt) => {
        const item = document.createElement('div');
        item.className = 'param-picker-item';
        item.setAttribute('role', 'option');
        item.setAttribute('data-value', opt.value);
        item.setAttribute('tabindex', '0');

        const text = document.createElement('span');
        text.className = 'param-item-text';
        text.textContent = opt.textContent;

        const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        checkSvg.setAttribute('class', 'param-item-check');
        checkSvg.setAttribute('width', '12');
        checkSvg.setAttribute('height', '12');
        checkSvg.setAttribute('viewBox', '0 0 24 24');
        checkSvg.setAttribute('fill', 'none');
        checkSvg.setAttribute('stroke', 'currentColor');
        checkSvg.setAttribute('stroke-width', '2.5');
        checkSvg.setAttribute('stroke-linecap', 'round');
        checkSvg.setAttribute('stroke-linejoin', 'round');
        const checkPoly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        checkPoly.setAttribute('points', '20 6 9 17 4 12');
        checkSvg.appendChild(checkPoly);

        item.appendChild(text);
        item.appendChild(checkSvg);

        item.addEventListener('click', (e) => {
          e.stopPropagation();
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          syncUI();
          wrap.classList.remove('open');
          btn.setAttribute('aria-expanded', 'false');
        });

        item.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            item.click();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            const items = Array.from(panel.querySelectorAll('.param-picker-item'));
            const cur = items.indexOf(item);
            if (!items.length || cur < 0) return;
            const nextIdx = e.key === 'Home' ? 0
              : e.key === 'End' ? items.length - 1
                : e.key === 'ArrowDown' ? (cur + 1) % items.length
                  : (cur - 1 + items.length) % items.length;
            items[nextIdx].focus();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            wrap.classList.remove('open');
            btn.setAttribute('aria-expanded', 'false');
            btn.focus();
          }
        });

        panel.appendChild(item);
      });
      syncUI();
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const isOpen = wrap.classList.contains('open');

      closeAllParamPickers();
      if (el.modelPickerWrap) {
        el.modelPickerWrap.classList.remove('open');
        if (el.modelPickerBtn) el.modelPickerBtn.setAttribute('aria-expanded', 'false');
      }

      if (!isOpen) {
        wrap.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');

        // Dynamic edge collision detection: anchor effort right on desktop; detect collision dynamically on mobile
        const rect = wrap.getBoundingClientRect();
        const panelW = sel.id === 'effort' ? 244 : 140;
        if ((sel.id === 'effort' && window.innerWidth > 768) || rect.left + panelW > window.innerWidth || (window.innerWidth <= 768 && rect.left + rect.width / 2 > window.innerWidth / 2)) {
          wrap.classList.add('align-right');
        } else {
          wrap.classList.remove('align-right');
        }
      }
    });

    sel.addEventListener('change', syncUI);

    if (typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(() => syncUI());
      observer.observe(sel, { attributes: true, attributeFilter: ['disabled', 'title'] });
    }

    renderOptions();
    sel._syncParamPicker = syncUI;
    sel._renderParamOptions = renderOptions;
  });

  if (!document._paramPickerLanguageListener) {
    document._paramPickerLanguageListener = true;
    window.addEventListener('languagechange', () => {
      selects.forEach((sel) => {
        if (typeof sel._renderParamOptions === 'function') {
          sel._renderParamOptions();
        }
      });
    });
  }

  // Global dismissal listeners (delegated once)
  if (!document._paramPickerGlobalListeners) {
    document._paramPickerGlobalListeners = true;
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.param-picker-wrap')) {
        closeAllParamPickers();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllParamPickers();
      }
    });
  }
}

/* ---------- Custom Settings Pickers (Anthropic Parity & Mobile Bottom Sheets) ---------- */

export function closeAllSettingsPickers() {
  document.querySelectorAll('.settings-picker-wrap.open').forEach((w) => {
    w.classList.remove('open');
    const b = w.querySelector('.settings-picker-btn');
    if (b) b.setAttribute('aria-expanded', 'false');
  });
  document.querySelectorAll('.settings-picker-panel').forEach((p) => {
    if (typeof p.hidePopover === 'function' && p.hasAttribute('popover')) {
      try {
        if (p.matches(':popover-open')) p.hidePopover();
      } catch (_) {}
    }
    if (p.classList.contains('open')) {
      p.classList.remove('open');
      p.classList.remove('dropup');
      if (window.innerWidth > 768) {
        p.style.display = '';
        p.style.visibility = '';
        p.style.opacity = '';
      }
    }
  });
  document.querySelectorAll('.settings-picker-backdrop.open').forEach((bd) => {
    bd.classList.remove('open');
  });
}

export function syncSettingsPicker(selectEl) {
  if (selectEl && typeof selectEl._syncSettingsPicker === 'function') {
    selectEl._syncSettingsPicker();
  }
}

let lastModalScrollTop = 0;

export function initSettingsPickers() {
  const selects = document.querySelectorAll('.settings-select');
  if (!selects.length) return;

  const modalBody = document.querySelector('.settings-view') || document.querySelector('.settings-modal-body');

  selects.forEach((sel) => {
    if (sel.dataset.hasSettingsPicker) return;
    sel.dataset.hasSettingsPicker = 'true';

    // Visually conceal native select while maintaining complete accessibility and form value state
    sel.classList.add('param-select-hidden');
    sel.setAttribute('tabindex', '-1');
    sel.setAttribute('aria-hidden', 'true');

    const isSubselect = sel.classList.contains('settings-subselect');
    const wrap = document.createElement('div');
    wrap.className = `settings-picker-wrap${isSubselect ? ' subselect-wrap' : ''}`;
    wrap.id = `settings-picker-${sel.id}`;

    const btn = document.createElement('button');
    btn.className = 'settings-picker-btn';
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.title = sel.title || '';

    const label = document.createElement('span');
    label.className = 'settings-picker-label';

    const arrowSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrowSvg.setAttribute('class', 'settings-picker-arrow');
    arrowSvg.setAttribute('width', '12');
    arrowSvg.setAttribute('height', '12');
    arrowSvg.setAttribute('viewBox', '0 0 24 24');
    arrowSvg.setAttribute('fill', 'none');
    arrowSvg.setAttribute('stroke', 'currentColor');
    arrowSvg.setAttribute('stroke-width', '2');
    arrowSvg.setAttribute('stroke-linecap', 'round');
    arrowSvg.setAttribute('stroke-linejoin', 'round');
    const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    polyline.setAttribute('points', '6 9 12 15 18 9');
    arrowSvg.appendChild(polyline);

    btn.appendChild(label);
    btn.appendChild(arrowSvg);

    // Mobile sheet backdrop
    const backdrop = document.createElement('div');
    backdrop.className = 'settings-picker-backdrop';
    backdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllSettingsPickers();
    });

    // Popover / sheet panel
    const panel = document.createElement('div');
    panel.className = 'settings-picker-panel';
    panel.setAttribute('role', 'listbox');

    // Mobile drag handle
    const dragHandle = document.createElement('div');
    dragHandle.className = 'settings-picker-drag-handle';

    // Mobile sheet header with title & close button
    const sheetHeader = document.createElement('div');
    sheetHeader.className = 'settings-picker-sheet-header';

    const sheetTitle = document.createElement('span');
    sheetTitle.className = 'settings-picker-sheet-title';
    let derivedTitle = '';
    if (isSubselect) {
      const sublabel = sel.closest('.settings-subrow')?.querySelector('.settings-sublabel');
      derivedTitle = sublabel ? sublabel.textContent.replace(/[:：]/g, '').trim() : '';
    }
    if (!derivedTitle) {
      const secTitle = sel.closest('.settings-section')?.querySelector('.settings-section-title');
      derivedTitle = secTitle ? secTitle.textContent.trim() : '';
    }
    sheetTitle.textContent = derivedTitle || t('settings.selectOption');

    const sheetClose = document.createElement('button');
    sheetClose.className = 'settings-picker-sheet-close';
    sheetClose.type = 'button';
    sheetClose.setAttribute('aria-label', t('common.close'));
    sheetClose.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
    sheetClose.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllSettingsPickers();
    });

    sheetHeader.appendChild(sheetTitle);
    sheetHeader.appendChild(sheetClose);

    const listContainer = document.createElement('div');
    listContainer.className = 'settings-picker-list';

    panel.appendChild(dragHandle);
    panel.appendChild(sheetHeader);
    panel.appendChild(listContainer);

    const supportsPopover = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;
    if (supportsPopover) {
      panel.setAttribute('popover', 'auto');
      btn.style.setProperty('anchor-name', `--sp-${sel.id}`);
      panel.style.setProperty('position-anchor', `--sp-${sel.id}`);
      panel.addEventListener('toggle', (ev) => {
        const opened = ev.newState === 'open';
        wrap.classList.toggle('open', opened);
        panel.classList.toggle('open', opened);
        btn.setAttribute('aria-expanded', String(opened));
      });
    }

    wrap.appendChild(btn);

    if (supportsPopover) {
      // Keep popover inside its modal <dialog> subtree so showModal() never marks it inert;
      // Top Layer escapes modal overflow clipping and lets Esc close only the picker.
      wrap.appendChild(panel);
    } else {
      // Legacy fallback: teleport panel & backdrop to body to escape modal overflow clipping
      document.body.appendChild(backdrop);
      document.body.appendChild(panel);
    }

    if (sel.parentNode) {
      sel.parentNode.insertBefore(wrap, sel.nextSibling);
    }

    function syncUI() {
      btn.disabled = !!sel.disabled;
      const activeOpt = Array.from(sel.options).find((o) => o.value === sel.value) || sel.options[0];
      let activeText = activeOpt ? activeOpt.textContent : '';
      if (activeText.includes('· 推荐') || activeText.includes('· Recommended')) {
        const badgeWord = state.lang === 'en' ? 'Recommended' : '推荐';
        activeText = activeText.replace(/\s*·\s*(?:推荐|Recommended)(?=\)?)/i, '') + ' · ' + badgeWord;
      } else if (activeText.includes('· 默认') || activeText.includes('· Default')) {
        const badgeWord = state.lang === 'en' ? 'Default' : '默认';
        activeText = activeText.replace(/\s*·\s*(?:默认|Default)(?=\)?)/i, '') + ' · ' + badgeWord;
      }
      label.textContent = activeText;

      panel.querySelectorAll('.settings-picker-item').forEach((item) => {
        const isMatch = item.getAttribute('data-value') === sel.value;
        item.classList.toggle('active', isMatch);
        item.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      });
    }

    function createItem(opt) {
      const item = document.createElement('div');
      item.className = 'settings-picker-item';
      item.setAttribute('role', 'option');
      item.setAttribute('data-value', opt.value);
      item.setAttribute('tabindex', '0');

      const contentWrap = document.createElement('div');
      contentWrap.className = 'settings-picker-item-content';

      const textSpan = document.createElement('span');
      textSpan.className = 'settings-picker-item-text';

      let rawText = (opt.textContent || '').trim();
      let badgeText = '';
      if (rawText.includes('· 推荐') || rawText.includes('· Recommended')) {
        badgeText = state.lang === 'en' ? 'Recommended' : '推荐';
        rawText = rawText.replace(/\s*·\s*(?:推荐|Recommended)(?=\)?)/i, '');
      } else if (rawText.includes('· 默认') || rawText.includes('· Default')) {
        badgeText = state.lang === 'en' ? 'Default' : '默认';
        rawText = rawText.replace(/\s*·\s*(?:默认|Default)(?=\)?)/i, '');
      }

      textSpan.textContent = rawText;
      contentWrap.appendChild(textSpan);

      if (badgeText) {
        const badge = document.createElement('span');
        badge.className = 'settings-picker-item-badge';
        badge.textContent = badgeText;
        contentWrap.appendChild(badge);
      }

      const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      checkSvg.setAttribute('class', 'settings-picker-item-check');
      checkSvg.setAttribute('width', '13');
      checkSvg.setAttribute('height', '13');
      checkSvg.setAttribute('viewBox', '0 0 24 24');
      checkSvg.setAttribute('fill', 'none');
      checkSvg.setAttribute('stroke', 'currentColor');
      checkSvg.setAttribute('stroke-width', '2.5');
      checkSvg.setAttribute('stroke-linecap', 'round');
      checkSvg.setAttribute('stroke-linejoin', 'round');
      const checkPoly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      checkPoly.setAttribute('points', '20 6 9 17 4 12');
      checkSvg.appendChild(checkPoly);

      item.appendChild(contentWrap);
      item.appendChild(checkSvg);

      item.addEventListener('click', (e) => {
        e.stopPropagation();
        if (sel.value !== opt.value) {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncUI();
        closeAllSettingsPickers();
      });

      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          item.click();
        }
      });

      return item;
    }

    function renderOptions() {
      let currentTitle = '';
      if (isSubselect) {
        const sublabel = sel.closest('.settings-subrow')?.querySelector('.settings-sublabel');
        currentTitle = sublabel ? sublabel.textContent.replace(/[:：]/g, '').trim() : '';
      }
      if (!currentTitle) {
        const secTitle = sel.closest('.settings-section')?.querySelector('.settings-section-title');
        currentTitle = secTitle ? secTitle.textContent.trim() : '';
      }
      sheetTitle.textContent = currentTitle || t('settings.selectOption');
      sheetClose.setAttribute('aria-label', t('common.close'));

      listContainer.replaceChildren();
      const children = Array.from(sel.children);
      const hasOptgroups = children.some((c) => c.tagName === 'OPTGROUP');

      if (hasOptgroups) {
        children.forEach((child) => {
          if (child.tagName === 'OPTGROUP') {
            const groupWrap = document.createElement('div');
            groupWrap.className = 'settings-picker-group';

            const groupTitle = document.createElement('div');
            groupTitle.className = 'settings-picker-group-title';
            groupTitle.textContent = child.label || '';
            groupWrap.appendChild(groupTitle);

            Array.from(child.children).forEach((opt) => {
              if (opt.tagName === 'OPTION') {
                groupWrap.appendChild(createItem(opt));
              }
            });

            listContainer.appendChild(groupWrap);
          } else if (child.tagName === 'OPTION') {
            listContainer.appendChild(createItem(child));
          }
        });
      } else {
        Array.from(sel.options).forEach((opt) => {
          listContainer.appendChild(createItem(opt));
        });
      }
      syncUI();
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const isOpen = supportsPopover ? panel.matches(':popover-open') : panel.classList.contains('open');

      closeAllSettingsPickers();
      closeAllParamPickers();

      if (!isOpen) {
        if (supportsPopover && typeof panel.showPopover === 'function') {
          try {
            panel.showPopover();
          } catch (_) {
            panel.classList.add('open');
          }
          const hasAnchorPos = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area', 'block-end');
          if (window.innerWidth > 768 && !hasAnchorPos) {
            lastModalScrollTop = modalBody ? modalBody.scrollTop : 0;
            const rect = btn.getBoundingClientRect();
            const targetWidth = Math.round(Math.max(rect.width, 260));
            const maxLeft = Math.max(12, window.innerWidth - targetWidth - 16);
            const leftPos = Math.max(12, Math.min(Math.round(rect.left), maxLeft));
            panel.style.position = 'fixed';
            panel.style.left = `${leftPos}px`;
            panel.style.right = 'auto';
            panel.style.width = `${targetWidth}px`;
            const spaceBelow = window.innerHeight - rect.bottom;
            if (spaceBelow < 260 && rect.top > 260) {
              panel.style.top = 'auto';
              panel.style.bottom = `${Math.round(window.innerHeight - rect.top + 4)}px`;
              panel.classList.add('dropup');
            } else {
              panel.style.bottom = 'auto';
              panel.style.top = `${Math.round(rect.bottom + 4)}px`;
              panel.classList.remove('dropup');
            }
          }
          return;
        }

        wrap.classList.add('open');
        panel.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');

        if (window.innerWidth > 768) {
          lastModalScrollTop = modalBody ? modalBody.scrollTop : 0;
          const rect = btn.getBoundingClientRect();
          const targetWidth = Math.round(Math.max(rect.width, 260));
          const maxLeft = Math.max(12, window.innerWidth - targetWidth - 16);
          const leftPos = Math.max(12, Math.min(Math.round(rect.left), maxLeft));

          panel.style.position = 'fixed';
          panel.style.zIndex = '2500';
          panel.style.left = `${leftPos}px`;
          panel.style.width = `${targetWidth}px`;
          panel.style.display = 'flex';
          panel.style.visibility = 'visible';
          panel.style.opacity = '1';

          const spaceBelow = window.innerHeight - rect.bottom;
          if (spaceBelow < 260 && rect.top > 260) {
            panel.style.top = 'auto';
            panel.style.bottom = `${Math.round(window.innerHeight - rect.top + 4)}px`;
            panel.classList.add('dropup');
          } else {
            panel.style.bottom = 'auto';
            panel.style.top = `${Math.round(rect.bottom + 4)}px`;
            panel.classList.remove('dropup');
          }
        } else {
          // Mobile bottom sheet mode
          backdrop.classList.add('open');
          panel.style.position = '';
          panel.style.left = '';
          panel.style.right = '';
          panel.style.top = '';
          panel.style.bottom = '';
          panel.style.width = '';
          panel.style.display = '';
          panel.style.visibility = '';
          panel.style.opacity = '';
          panel.classList.remove('dropup');
        }
      }
    });

    sel.addEventListener('change', syncUI);

    if (typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(() => {
        // renderOptions() already invokes syncUI() at the end; strictly one-way (never mutate sel)
        renderOptions();
      });
      observer.observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    }

    renderOptions();
    sel._syncSettingsPicker = () => {
      renderOptions();
    };
  });

  if (!document._settingsPickerGlobalListeners) {
    document._settingsPickerGlobalListeners = true;
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.settings-picker-wrap') && !e.target.closest('.settings-picker-panel')) {
        closeAllSettingsPickers();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.querySelector('.settings-picker-panel.open:not([popover])')) {
        e.preventDefault();
        e.stopPropagation();
        closeAllSettingsPickers();
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 768 && document.querySelector('.settings-picker-panel.open')) {
        closeAllSettingsPickers();
      }
    });
    if (modalBody) {
      modalBody.addEventListener('scroll', () => {
        if (window.innerWidth > 768 && document.querySelector('.settings-picker-panel.open')) {
          if (Math.abs(modalBody.scrollTop - lastModalScrollTop) > 20) {
            closeAllSettingsPickers();
          }
        }
      }, { passive: true });
    }
    window.addEventListener('languagechange', () => {
      selects.forEach((sel) => {
        if (typeof sel._syncSettingsPicker === 'function') {
          sel._syncSettingsPicker();
        }
      });
    });
  }
}




// js/app.js
// Main entrypoint and orchestrator for ZenMux Chat.

import { el, state, LS, uid, formatSize, getHostname, APP_VERSION, DEFAULT_ASR_MODEL, esc, hasImageGen, isFree, hasReasoning, getActiveSession, isConvBusy, isCurrentConvBusy, hasAnyActiveSession, isImeComposing } from './state.js';
import { ZenMuxDB } from './db.js';
import { initTheme, applyTheme, syncThemePillsUI } from './theme.js';
import { MemoryStore, MAX_MEMORY_ITEMS } from './memory.js';
import { toast, bubble, applyCompactionToThreadDom, openLightbox, closeLightbox, bindDialogLightDismiss, confirmDialog, TitleExtractor, updateSidebarFooter, initParamPickers, syncParamPicker, closeAllParamPickers, initSettingsPickers, syncSettingsPicker, closeAllSettingsPickers, copyText, revokeThreadObjectUrls } from './ui.js';
import { renderAttachmentsTray, processIncomingFiles } from './attachments.js';
import { executeAssistantStream, executeImageGeneration, detachSessionDom, mountActiveSession, abortSession, abortAllSessions, flushActiveSessionsToDB } from './chat.js';
import { reconcileCompactionAfterTruncation } from './compaction.js';
import { PluginRegistry } from './plugins.js';
import { ConversationSearchIndex, getRecentGrouped, highlightSearchText } from './search.js';
import { initVersionChecker, flushPendingUpdate } from './updater.js';
import { initVoiceDictation } from './audio.js';
import { getVoicesForModel, getVoiceDisplayName } from './tts.js';
import { sileroVAD } from './vad-onnx.js';
import { initI18n, setLanguage, t } from './i18n.js';

/* ---------- Responsive Sidebar State Persistence & Resizing ---------- */
const LS_SIDEBAR_COLLAPSED = 'zenmux_sidebar_collapsed';
const isMobileScreen = () => window.innerWidth <= 768;

const DEFAULT_SIDEBAR_WIDTH = 248;
const MIN_SIDEBAR_WIDTH = 180;
const getMaxSidebarWidth = () => Math.min(520, Math.floor(window.innerWidth * 0.45));

// Restore sidebar width immediately before first render to prevent layout jump
const initialSavedWidth = localStorage.getItem(LS.sidebarWidth);
if (initialSavedWidth) {
  const num = parseInt(initialSavedWidth, 10);
  if (!isNaN(num) && num >= MIN_SIDEBAR_WIDTH && num <= 600) {
    document.documentElement.style.setProperty('--sidebar-width', `${num}px`);
  }
}

export function initSidebarResizer() {
  const resizer = el.sidebarResizer || document.getElementById('sidebar-resizer');
  if (!resizer) return;

  let isDragging = false;
  let startX = 0;
  let startWidth = DEFAULT_SIDEBAR_WIDTH;

  resizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || isMobileScreen()) return;
    e.preventDefault();
    isDragging = true;
    startX = e.clientX;
    startWidth = el.sidebar ? el.sidebar.getBoundingClientRect().width : DEFAULT_SIDEBAR_WIDTH;
    resizer.setPointerCapture(e.pointerId);
    document.body.classList.add('is-resizing');
  });

  resizer.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const delta = e.clientX - startX;
    const maxW = getMaxSidebarWidth();
    const newWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxW, Math.round(startWidth + delta)));
    document.documentElement.style.setProperty('--sidebar-width', `${newWidth}px`);
  });

  const stopDragging = (e) => {
    if (!isDragging) return;
    isDragging = false;
    try { resizer.releasePointerCapture(e.pointerId); } catch (err) {}
    document.body.classList.remove('is-resizing');
    if (el.sidebar) {
      const currentWidth = Math.round(el.sidebar.getBoundingClientRect().width);
      if (currentWidth >= MIN_SIDEBAR_WIDTH) {
        localStorage.setItem(LS.sidebarWidth, String(currentWidth));
      }
    }
  };

  resizer.addEventListener('pointerup', stopDragging);
  resizer.addEventListener('pointercancel', stopDragging);

  // Double-click to reset to default width
  resizer.addEventListener('dblclick', () => {
    if (isMobileScreen()) return;
    document.documentElement.style.setProperty('--sidebar-width', `${DEFAULT_SIDEBAR_WIDTH}px`);
    localStorage.setItem(LS.sidebarWidth, String(DEFAULT_SIDEBAR_WIDTH));
  });
}

if (!isMobileScreen() && localStorage.getItem(LS_SIDEBAR_COLLAPSED) === 'true') {
  document.body.classList.add('sidebar-collapsed');
}

export function openSidebar() {
  if (isMobileScreen()) {
    if (el.sidebar) el.sidebar.classList.add('open');
    if (el.sidebarBackdrop) el.sidebarBackdrop.classList.add('active');
    if (el.main) el.main.inert = true;
    if (el.burger) el.burger.setAttribute('aria-expanded', 'true');
  } else {
    document.body.classList.remove('sidebar-collapsed');
    localStorage.setItem(LS_SIDEBAR_COLLAPSED, 'false');
    if (el.sidebarToggle) el.sidebarToggle.setAttribute('aria-expanded', 'true');
  }
}

function closeOpenConvActions(exceptRow = null) {
  if (!el.convList || typeof el.convList.querySelectorAll !== 'function') return;
  el.convList.querySelectorAll('.conv.actions-open').forEach((openRow) => {
    if (exceptRow && openRow === exceptRow) return;
    openRow.classList.remove('actions-open');
    const trigger = typeof openRow.querySelector === 'function' ? openRow.querySelector('.conv-more-btn') : null;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  });
}

export function closeSidebar({ restoreFocus = false } = {}) {
  closeOpenConvActions();
  if (el.main) el.main.inert = false;
  if (isMobileScreen()) {
    if (el.sidebar) el.sidebar.classList.remove('open');
    if (el.sidebarBackdrop) el.sidebarBackdrop.classList.remove('active');
    if (el.burger) {
      el.burger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) el.burger.focus();
    }
  } else {
    document.body.classList.add('sidebar-collapsed');
    localStorage.setItem(LS_SIDEBAR_COLLAPSED, 'true');
    if (el.sidebarToggle) el.sidebarToggle.setAttribute('aria-expanded', 'false');
  }
}

export function toggleSidebar() {
  if (isMobileScreen()) {
    if (el.sidebar && el.sidebar.classList.contains('open')) {
      closeSidebar();
    } else {
      openSidebar();
    }
  } else {
    const isCollapsed = document.body.classList.toggle('sidebar-collapsed');
    localStorage.setItem(LS_SIDEBAR_COLLAPSED, isCollapsed ? 'true' : 'false');
    if (el.sidebarToggle) el.sidebarToggle.setAttribute('aria-expanded', String(!isCollapsed));
  }
}

export function autoGrow() {
  if (!el.input) return;
  if (el.input.style.display === 'none') return;
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')) {
    el.input.style.removeProperty('height');
    return;
  }
  el.input.style.height = 'auto';
  const sh = el.input.scrollHeight;
  if (sh > 0) {
    el.input.style.height = Math.min(Math.max(sh, 34), 200) + 'px';
  } else {
    el.input.style.removeProperty('height');
  }
}

export function syncSend() {
  const active = getActiveSession(state.currentId);
  const hasContent = !!(el.input && el.input.value.trim()) || state.pendingAttachments.length > 0;
  if (active) {
    if (el.send) {
      el.send.style.display = 'none';
      el.send.disabled = true;
    }
    if (el.stop) el.stop.style.display = 'flex';
  } else {
    if (el.stop) el.stop.style.display = 'none';
    if (el.send) {
      el.send.style.display = 'flex';
      el.send.disabled = !hasContent || !state.model;
    }
  }
  if (!hasAnyActiveSession()) {
    flushPendingUpdate();
  }
}

const NEW_CHAT_DRAFT_KEY = '__new_chat__';

function saveCurrentDraft() {
  if (!el.input) return;
  const draftKey = state.currentId || NEW_CHAT_DRAFT_KEY;
  const val = el.input.value;
  if (val && val.length > 0) {
    state.drafts.set(draftKey, val);
  } else {
    state.drafts.delete(draftKey);
  }
}

function resetPluginsViewDom() {
  if (state.activeView === 'chat') return;
  state.activeView = 'chat';
  closeAllSettingsPickers();
  const mainEl = el.main || (typeof document !== 'undefined' ? document.getElementById('main') : null);
  if (mainEl) {
    mainEl.classList.remove('view-plugins', 'view-settings');
  }
  if (el.pluginsView) el.pluginsView.classList.add('hide');
  if (el.settingsModal) el.settingsModal.classList.add('hide');
  if (el.pluginsBackBtn) el.pluginsBackBtn.classList.add('hide');
  if (el.modelPickerWrap) el.modelPickerWrap.classList.remove('hide');
  if (el.pluginsBtn) el.pluginsBtn.classList.remove('is-current');
  if (el.settingsBtn) el.settingsBtn.classList.remove('is-current');
}

export function switchConversation(targetConv) {
  if (!targetConv) return;
  if (state.currentId !== targetConv.id) {
    saveCurrentDraft();
    if (state.currentId) detachSessionDom(state.currentId);
  }
  resetPluginsViewDom();
  state.currentId = targetConv.id;
  state.currentConv = targetConv;
  state.unreadDoneIds.delete(targetConv.id);
  localStorage.setItem(LS.cur, targetConv.id);
  if (el.input) {
    el.input.value = state.drafts.get(targetConv.id) || '';
    autoGrow();
  }
  renderConvList();
  renderThread();
  syncSend();
}

export function hasVision(m) {
  if (!m) return false;
  if (Array.isArray(m.input_modalities)) {
    return m.input_modalities.indexOf('image') !== -1;
  }
  if (m.capabilities && m.capabilities.vision) return true;
  const id = (m.id || '').toLowerCase();
  return /gpt-4o|claude-3|gemini|vl|vision|qwen.*vl|yi-vl|pixtral|llava|glm-4v/i.test(id);
}

export { hasImageGen, isFree, hasReasoning };

export function fillModels(list) {
  if (!el.model) return;
  state.rawModelList = list;
  el.model.replaceChildren();
  state.modelMeta = {};
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = list.length ? t('models.selectModelPlaceholder') : t('models.noModelsAvailable');
  el.model.appendChild(ph);

  const imageModels = [];
  const textGroups = {};
  const seen = new Set();

  list.forEach((m) => {
    const id = m.id || m.name;
    if (!id || seen.has(id)) return;
    seen.add(id);
    state.modelMeta[id] = m;

    if (hasImageGen(m)) {
      imageModels.push(m);
    } else {
      const g = m.owned_by || t('models.otherGroup');
      (textGroups[g] = textGroups[g] || []).push(m);
    }
  });

  // 1. 独立专区：图像生成专区（置顶呈现，不与文本模型混杂）
  if (imageModels.length > 0) {
    const imgGroup = document.createElement('optgroup');
    imgGroup.label = t('models.imageGenGroup');

    // 依展示名称或 ID 进行自然排序
    imageModels.sort((a, b) => (a.display_name || a.id).localeCompare(b.display_name || b.id));

    imageModels.forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id;
      // 呈现精炼、高可读性的标签，统一附带 ·生图 标牌与免费状态
      let label = m.display_name || m.id;
      label += ' ·' + t('models.imageGen');
      if (isFree(m)) label += ' ·' + t('models.free');
      o.textContent = label;
      imgGroup.appendChild(o);
    });
    el.model.appendChild(imgGroup);
  }

  // 2. 文本对话模型专区（按厂商分别归集）
  Object.keys(textGroups).sort().forEach((g) => {
    const og = document.createElement('optgroup');
    og.label = g;
    textGroups[g].forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id;
      let label = m.display_name || m.id;
      if (hasVision(m)) label += ' ·' + t('models.vision');
      if (hasReasoning(m)) label += ' ·' + t('models.reasoning');
      if (isFree(m)) label += ' ·' + t('models.free');
      o.textContent = label;
      og.appendChild(o);
    });
    el.model.appendChild(og);
  });

  // 3. 构建高可读性、全定制的 ModelPicker 自定义弹出面板
  renderCustomModelPicker(imageModels, textGroups);
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

const COPY_ID_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
const COPIED_CHECK_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

function createModelPickerItem(m, isImage = false) {
  const item = document.createElement('div');
  item.className = 'model-picker-item';
  item.setAttribute('role', 'option');
  item.setAttribute('data-id', m.id);
  item.setAttribute('tabindex', '0');

  const left = document.createElement('div');
  left.className = 'model-item-left';

  const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  checkSvg.setAttribute('class', 'model-item-check');
  checkSvg.setAttribute('viewBox', '0 0 24 24');
  checkSvg.setAttribute('fill', 'none');
  checkSvg.setAttribute('stroke', 'currentColor');
  checkSvg.setAttribute('stroke-width', '2.5');
  checkSvg.setAttribute('stroke-linecap', 'round');
  checkSvg.setAttribute('stroke-linejoin', 'round');
  const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  polyline.setAttribute('points', '20 6 9 17 4 12');
  checkSvg.appendChild(polyline);

  const main = document.createElement('div');
  main.className = 'model-item-main';

  const name = document.createElement('span');
  name.className = 'model-item-name';
  name.textContent = m.display_name || m.id;
  name.title = m.id;

  const sub = document.createElement('div');
  sub.className = 'model-item-sub';

  const idSpan = document.createElement('span');
  idSpan.className = 'model-item-id';
  idSpan.textContent = m.id;
  idSpan.title = m.id;
  sub.appendChild(idSpan);

  const badges = document.createElement('div');
  badges.className = 'model-item-badges';

  if (isImage || hasImageGen(m)) {
    const pill = document.createElement('span');
    pill.className = 'model-pill model-pill-image';
    pill.textContent = t('models.imageGen');
    badges.appendChild(pill);
  } else {
    if (hasVision(m)) {
      const pill = document.createElement('span');
      pill.className = 'model-pill model-pill-vision';
      pill.textContent = t('models.vision');
      badges.appendChild(pill);
    }
    if (hasReasoning(m)) {
      const pill = document.createElement('span');
      pill.className = 'model-pill model-pill-reasoning';
      pill.textContent = t('models.reasoning');
      badges.appendChild(pill);
    }
  }

  if (isFree(m)) {
    const pill = document.createElement('span');
    pill.className = 'model-pill model-pill-free';
    pill.textContent = t('models.free');
    badges.appendChild(pill);
  }

  if (badges.childElementCount > 0) {
    sub.appendChild(badges);
  }

  main.appendChild(name);
  main.appendChild(sub);
  left.appendChild(checkSvg);
  left.appendChild(main);

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'model-item-copy';
  const copyLabel = t('models.copyIdTitle');
  copyBtn.title = copyLabel;
  copyBtn.setAttribute('aria-label', copyLabel);
  copyBtn.innerHTML = COPY_ID_ICON_SVG;

  let copyResetTimer = null;
  copyBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    const ok = await copyTextToClipboard(m.id);
    if (!ok) {
      toast(t('models.copyIdFailed'), 'error');
      return;
    }
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyBtn.classList.add('copied');
    copyBtn.innerHTML = COPIED_CHECK_ICON_SVG;
    toast(t('models.copiedId', { id: m.id }), 'success');
    copyResetTimer = setTimeout(() => {
      copyBtn.classList.remove('copied');
      copyBtn.innerHTML = COPY_ID_ICON_SVG;
      copyResetTimer = null;
    }, 1500);
  });

  item.appendChild(left);
  item.appendChild(copyBtn);

  item.addEventListener('click', () => {
    selectModel(m.id);
  });
  item.addEventListener('keydown', (e) => {
    if (e.target && e.target.closest && e.target.closest('.model-item-copy')) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectModel(m.id);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      if (!el.modelPickerList) return;
      const visibleItems = Array.from(el.modelPickerList.querySelectorAll('.model-picker-item'))
        .filter((node) => node.style.display !== 'none' && (!node.closest('.model-group-section') || node.closest('.model-group-section').style.display !== 'none'));
      const cur = visibleItems.indexOf(item);
      if (!visibleItems.length || cur < 0) return;
      const nextIdx = e.key === 'Home' ? 0
        : e.key === 'End' ? visibleItems.length - 1
          : e.key === 'ArrowDown' ? (cur + 1) % visibleItems.length
            : (cur - 1 + visibleItems.length) % visibleItems.length;
      visibleItems[nextIdx].focus();
    }
  });

  return item;
}

function createModelGroupSection(title, models, isImage = false) {
  const section = document.createElement('div');
  section.className = 'model-group-section';
  section.setAttribute('data-group', title.toLowerCase());

  const header = document.createElement('div');
  header.className = 'model-group-header';

  const titleSpan = document.createElement('span');
  titleSpan.className = 'model-group-title';
  titleSpan.textContent = title;

  const countSpan = document.createElement('span');
  countSpan.className = 'model-group-count';
  countSpan.textContent = String(models.length);

  header.appendChild(titleSpan);
  header.appendChild(countSpan);
  section.appendChild(header);

  const optionsContainer = document.createElement('div');
  optionsContainer.className = 'model-group-options';

  models.forEach((m) => {
    optionsContainer.appendChild(createModelPickerItem(m, isImage));
  });

  section.appendChild(optionsContainer);
  return section;
}

export function renderCustomModelPicker(imageModels, textGroups) {
  if (!el.modelPickerList) return;
  el.modelPickerList.replaceChildren();

  if (imageModels.length > 0) {
    const sec = createModelGroupSection(t('models.imageGenGroup'), imageModels, true);
    el.modelPickerList.appendChild(sec);
  }

  Object.keys(textGroups).sort().forEach((g) => {
    const groupModels = textGroups[g];
    const sec = createModelGroupSection(g, groupModels, false);
    el.modelPickerList.appendChild(sec);
  });

  syncModelPickerUI();
}

export function selectModel(id) {
  if (!id) return;
  state.model = id.trim();
  if (el.model) {
    el.model.value = state.model;
    el.model.dispatchEvent(new Event('change'));
  }
  syncModelPickerUI();
  closeModelPicker();
}

export function syncModelPickerUI() {
  const currentId = state.model;
  const meta = state.modelMeta[currentId];
  let labelText = currentId;
  if (meta && meta.display_name) {
    labelText = meta.display_name;
  } else if (!currentId) {
    labelText = t('models.selectModelPlaceholder');
  }

  if (el.modelPickerLabel) {
    el.modelPickerLabel.textContent = labelText;
    el.modelPickerLabel.title = currentId || '';
  }

  if (el.modelPickerList) {
    const items = el.modelPickerList.querySelectorAll('.model-picker-item');
    items.forEach((item) => {
      const match = item.getAttribute('data-id') === currentId;
      item.classList.toggle('active', match);
      item.setAttribute('aria-selected', match ? 'true' : 'false');
    });
  }
}

export function openModelPicker() {
  if (!el.modelPickerWrap) return;
  closeAllParamPickers();
  el.modelPickerWrap.classList.add('open');
  if (el.modelPickerBtn) el.modelPickerBtn.setAttribute('aria-expanded', 'true');
  if (el.modelSearchInput) {
    el.modelSearchInput.value = '';
    filterModelPicker('');
    // Focus search input exclusively on desktop to prevent mobile virtual keyboard surge
    if (window.innerWidth > 768) {
      setTimeout(() => {
        if (el.modelSearchInput) el.modelSearchInput.focus();
      }, 60);
    }
  }
  const activeItem = el.modelPickerList ? el.modelPickerList.querySelector('.model-picker-item.active') : null;
  if (activeItem && el.modelPickerList) {
    // Scroll active item into view strictly inside the picker container without shifting window viewport
    const listRect = el.modelPickerList.getBoundingClientRect();
    const itemRect = activeItem.getBoundingClientRect();
    const offsetDiff = itemRect.top - listRect.top;
    el.modelPickerList.scrollTop += (offsetDiff - (listRect.height / 2) + (itemRect.height / 2));
  }
}

export function closeModelPicker() {
  if (!el.modelPickerWrap) return;
  el.modelPickerWrap.classList.remove('open');
  if (el.modelPickerBtn) el.modelPickerBtn.setAttribute('aria-expanded', 'false');
}

export function toggleModelPicker() {
  if (!el.modelPickerWrap) return;
  if (el.modelPickerWrap.classList.contains('open')) {
    closeModelPicker();
  } else {
    openModelPicker();
  }
}

export function filterModelPicker(query) {
  if (!el.modelPickerList) return;
  const q = (query || '').trim().toLowerCase();

  if (el.modelSearchClear) {
    el.modelSearchClear.classList.toggle('hide', !q);
  }

  const sections = el.modelPickerList.querySelectorAll('.model-group-section');
  let totalVisible = 0;

  sections.forEach((sec) => {
    const items = sec.querySelectorAll('.model-picker-item');
    let sectionVisibleCount = 0;
    const groupName = sec.getAttribute('data-group') || '';

    items.forEach((item) => {
      const id = (item.getAttribute('data-id') || '').toLowerCase();
      const name = (item.querySelector('.model-item-name')?.textContent || '').toLowerCase();
      const match = !q || id.includes(q) || name.includes(q) || groupName.includes(q);
      item.style.display = match ? 'flex' : 'none';
      if (match) {
        sectionVisibleCount++;
        totalVisible++;
      }
    });

    sec.style.display = sectionVisibleCount > 0 ? 'flex' : 'none';
  });

  let emptyEl = el.modelPickerList.querySelector('.model-picker-empty');
  if (totalVisible === 0) {
    if (!emptyEl) {
      emptyEl = document.createElement('div');
      emptyEl.className = 'model-picker-empty';
      emptyEl.textContent = state.lang === 'en' ? 'No matching models found' : '未找到匹配的模型';
      el.modelPickerList.appendChild(emptyEl);
    }
    emptyEl.style.display = 'block';
  } else if (emptyEl) {
    emptyEl.style.display = 'none';
  }
}

export function syncEffort() {
  if (!el.effort) return;
  const m = state.modelMeta[state.model];
  const can = hasReasoning(m || { id: state.model });
  const unknown = !m;
  const show = can || unknown;
  el.effort.disabled = !show;
  if (el.effort.dataset) {
    el.effort.dataset.capability = can ? 'supported' : (unknown ? 'loading' : 'unsupported');
  }
  el.effort.title = can
    ? t('params.effortTitleSupported')
    : (unknown ? t('params.effortTitleLoading') : t('params.effortTitleUnsupported'));
  if (el.chatParamsGroup) {
    el.chatParamsGroup.classList.toggle('hide-reasoning', !show);
  }
  syncParamPicker(el.effort);
}

export function syncWorkstationMode(isImgGen, meta) {
  state.isImageMode = !!isImgGen;
  closeAllParamPickers();

  if (el.chatParamsGroup) {
    if (isImgGen) el.chatParamsGroup.classList.add('hide');
    else el.chatParamsGroup.classList.remove('hide');
  }

  if (el.imageParamsGroup) {
    if (isImgGen) el.imageParamsGroup.classList.remove('hide');
    else el.imageParamsGroup.classList.add('hide');
  }

  if (el.pluginsBtn) {
    el.pluginsBtn.classList.toggle('is-muted', !!isImgGen);
  }
  if (el.pluginsImgNotice) {
    el.pluginsImgNotice.classList.toggle('hide', !isImgGen);
  }

  if (el.attachBtn) {
    el.attachBtn.style.display = isImgGen ? 'none' : '';
  }

  if (el.input) {
    el.input.placeholder = isImgGen
      ? t('composer.imageInputPlaceholder')
      : t('composer.inputPlaceholder');
  }

  if (el.send) {
    el.send.title = isImgGen ? t('composer.startImageGen') : t('composer.sendTitle');
  }
}

export function syncModelCapabilities() {
  const meta = state.modelMeta[state.model];
  const isImgGen = hasImageGen(meta);
  syncEffort();
  syncWorkstationMode(isImgGen, meta);
  syncModelPickerUI();
}

export function loadModels() {
  return fetch('/api/models', { headers: { 'X-Access-Token': state.token } })
    .then((r) => {
      if (r.status === 401) {
        showGate(state.lang === 'en' ? 'Access token has expired or been revoked. Please re-enter.' : '访问口令已失效或已被停用，请重新输入');
        throw new Error(state.lang === 'en' ? 'Invalid token' : '口令不正确');
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((j) => {
      const list = (j && j.data) || [];
      if (!list.length) throw new Error(state.lang === 'en' ? 'Model list is empty' : '模型列表为空');
      fillModels(list);
      const ids = list.map((m) => m.id);
      if (!state.model || ids.indexOf(state.model) === -1) {
        state.model = list[0].id;
      }
      el.model.value = state.model;
      localStorage.setItem(LS.model, state.model);
      syncModelCapabilities();
      renderThread();
    })
    .catch((e) => {
      if (e.message !== '口令不正确' && e.message !== 'Invalid token') {
        toast(state.lang === 'en' ? `Failed to load models: ${e.message} (You can enter or select manually)` : `模型列表拉取失败：${e.message}（可手动输入/选择）`, 'error');
      }
    });
}

export function syncPluginsUI() {
  const count = PluginRegistry.getActiveCount();
  if (el.pluginsBadge) el.pluginsBadge.textContent = String(count);
  if (el.pluginsBtn) {
    if (count > 0) {
      el.pluginsBtn.classList.add('active');
      el.pluginsBtn.title = state.lang === 'en' ? `Plugins & Tools (${count} active, click to configure)` : `扩展插件与工具（已激活 ${count} 个插件，点击配置）`;
    } else {
      el.pluginsBtn.classList.remove('active');
      el.pluginsBtn.title = state.lang === 'en' ? 'Plugins & Tools (none active, click to configure)' : '扩展插件与工具（当前未开启任何插件，点击配置）';
    }
  }
  const summaryEl = document.getElementById('plugins-active-summary');
  if (summaryEl) {
    summaryEl.textContent = count > 0 ? t('pluginsModal.activeSummary', { count }) : (state.lang === 'en' ? 'No plugins currently active' : '当前未启用任何插件');
  }
}

export function renderPluginsModalList(filterQuery) {
  if (!el.pluginsList) return;
  const query = typeof filterQuery === 'string'
    ? filterQuery
    : ((el.pluginsSearchInput && el.pluginsSearchInput.value) || '');
  const q = query.trim().toLowerCase();

  if (el.pluginsSearchClear) {
    el.pluginsSearchClear.classList.toggle('hide', !q);
  }

  const all = PluginRegistry.getAll();
  const filtered = all.filter((plugin) => {
    if (!q) return true;
    const name = PluginRegistry.getPluginName(plugin).toLowerCase();
    const desc = PluginRegistry.getPluginDescription(plugin).toLowerCase();
    const provider = String(plugin.provider || '').toLowerCase();
    const id = String(plugin.id || '').toLowerCase();
    return name.includes(q) || desc.includes(q) || provider.includes(q) || id.includes(q);
  });

  el.pluginsList.replaceChildren();

  if (filtered.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'plugins-empty';
    emptyEl.textContent = t('pluginsPage.emptySearch');
    el.pluginsList.appendChild(emptyEl);
    syncPluginsUI();
    return;
  }

  filtered.forEach((plugin) => {
    const isDisabled = Boolean(plugin.disabled);
    const isChecked = !isDisabled && PluginRegistry.isEnabled(plugin.id);
    const card = document.createElement('div');
    card.className = `plugin-card ${isChecked ? 'active' : ''}${isDisabled ? ' is-disabled' : ''}`;
    const name = PluginRegistry.getPluginName(plugin);
    const desc = PluginRegistry.getPluginDescription(plugin);
    const statusBadge = isDisabled ? `<span class="plugin-status-badge">${esc(t('pluginsPage.disabledBadge'))}</span>` : '';
    const switchTitle = isDisabled ? t('pluginsPage.disabledTooltip') : (state.lang === 'en' ? 'Toggle this plugin' : '开启/关闭此插件');
    card.innerHTML = `
      <div class="plugin-card-left">
        <div class="plugin-icon-box">${plugin.icon}</div>
        <div class="plugin-info">
          <div class="plugin-title-row">
            <span class="plugin-name">${esc(name)}</span>
            <span class="plugin-provider">${esc(plugin.provider || '')}</span>
            ${statusBadge}
          </div>
          <div class="plugin-desc">${esc(desc)}</div>
        </div>
      </div>
      <label class="plugin-switch" title="${esc(switchTitle)}">
        <input type="checkbox" role="switch" aria-label="${esc(name)}" data-plugin-id="${plugin.id}" ${isChecked ? 'checked' : ''} ${isDisabled ? 'disabled' : ''}>
        <span class="plugin-switch-slider"></span>
      </label>
    `;

    const checkbox = card.querySelector('input[type="checkbox"]');
    if (checkbox) {
      checkbox.addEventListener('change', (e) => {
        if (isDisabled) return;
        PluginRegistry.toggle(plugin.id, e.target.checked);
        card.classList.toggle('active', e.target.checked);
        syncPluginsUI();
      });
    }
    card.addEventListener('click', (e) => {
      if (isDisabled) return;
      if (e.target && e.target.closest && e.target.closest('.plugin-switch')) return;
      if (checkbox) {
        checkbox.checked = !checkbox.checked;
        PluginRegistry.toggle(plugin.id, checkbox.checked);
        card.classList.toggle('active', checkbox.checked);
        syncPluginsUI();
      }
    });

    el.pluginsList.appendChild(card);
  });

  syncPluginsUI();
}

/* ---------- Fast Bilingual Conversation Search Palette ---------- */
const convSearchIndex = new ConversationSearchIndex();
let searchDebounceTimer = null;
let searchIsComposing = false;
let searchActiveIndex = 0;
let searchRenderedItems = [];
let searchHighlightTimer = null;
const SEARCH_PIN_SVG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"></line><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"></path></svg>';
const SEARCH_CHAT_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';

function formatSearchDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  if (sameYear) {
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function updateSearchActiveRow(shouldScroll = false) {
  if (!el.searchModalResults) return;
  const rows = el.searchModalResults.querySelectorAll('.search-result-item');
  rows.forEach((row, idx) => {
    const isActive = idx === searchActiveIndex;
    row.classList.toggle('is-active', isActive);
    row.setAttribute('aria-selected', isActive ? 'true' : 'false');
    if (isActive && shouldScroll && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest' });
    }
  });
}

function activateSearchResult(convId, msgIndex) {
  const conv = (state.conversations || []).find((c) => c && c.id === convId);
  if (!conv) return;
  closeSearchModal();
  if (isMobileScreen()) closeSidebar();
  switchConversation(conv);

  if (typeof msgIndex === 'number' && msgIndex >= 0) {
    requestAnimationFrame(() => {
      if (!el.threadInner) return;
      const target = el.threadInner.querySelector(`.msg[data-msg-index="${msgIndex}"]`);
      if (!target) return;
      el.threadInner.querySelectorAll('.msg.is-search-target').forEach((n) => n.classList.remove('is-search-target'));
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      target.classList.add('is-search-target');
      clearTimeout(searchHighlightTimer);
      searchHighlightTimer = setTimeout(() => {
        target.classList.remove('is-search-target');
      }, 1800);
    });
  }
}

function createSearchResultRow(item, globalIndex, terms) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'search-result-item' + (globalIndex === searchActiveIndex ? ' is-active' : '');
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', globalIndex === searchActiveIndex ? 'true' : 'false');

  const rawTitle = item.title || t('sidebar.newChatTitle');
  const titleHtml = terms.length ? highlightSearchText(rawTitle, terms, esc) : esc(rawTitle);
  const pinHtml = item.pinned ? `<span class="search-result-pin">${SEARCH_PIN_SVG}</span>` : '';
  const dateStr = formatSearchDate(item.updatedAt);

  let snippetHtml = '';
  if (item.snippet) {
    const roleLabel = item.matchedRole === 'user' ? t('searchModal.roleUser') : t('searchModal.roleAssistant');
    snippetHtml = `<div class="search-result-snippet"><span class="search-result-role">${esc(roleLabel)}</span>${highlightSearchText(item.snippet, terms, esc)}</div>`;
  }

  row.innerHTML = `
    <span class="search-result-icon">${SEARCH_CHAT_SVG}</span>
    <span class="search-result-body">
      <span class="search-result-title-row">
        <span class="search-result-title">${titleHtml}</span>
        ${pinHtml}
      </span>
      ${snippetHtml}
    </span>
    <span class="search-result-meta">${esc(dateStr)}</span>
  `;

  row.addEventListener('mouseenter', () => {
    if (searchActiveIndex !== globalIndex) {
      searchActiveIndex = globalIndex;
      updateSearchActiveRow(false);
    }
  });
  row.addEventListener('click', () => {
    activateSearchResult(item.convId, item.matchedMsgIndex);
  });

  return row;
}

export function renderSearchResults(rawQuery = '') {
  if (!el.searchModalResults) return;
  const query = String(rawQuery || '').trim();
  if (el.searchModalClear) {
    el.searchModalClear.classList.toggle('hide', !query);
  }

  el.searchModalResults.replaceChildren();
  searchRenderedItems = [];
  searchActiveIndex = 0;

  if (!query) {
    const grouped = getRecentGrouped(state.conversations, { limit: 30 });
    const sections = [
      { key: 'today', label: t('searchModal.groupToday'), items: grouped.today },
      { key: 'yesterday', label: t('searchModal.groupYesterday'), items: grouped.yesterday },
      { key: 'prev7Days', label: t('searchModal.groupPrev7Days'), items: grouped.prev7Days },
      { key: 'earlier', label: t('searchModal.groupEarlier'), items: grouped.earlier },
    ];

    let totalRendered = 0;
    sections.forEach((sec) => {
      if (!sec.items.length) return;
      const label = document.createElement('div');
      label.className = 'search-group-label';
      label.textContent = sec.label;
      el.searchModalResults.appendChild(label);

      sec.items.forEach((c) => {
        const entry = {
          convId: c.id,
          title: c.title || '',
          updatedAt: c.updatedAt || c.createdAt || 0,
          pinned: Boolean(c.pinned),
          matchedMsgIndex: -1,
          snippet: '',
        };
        const idx = searchRenderedItems.length;
        searchRenderedItems.push(entry);
        el.searchModalResults.appendChild(createSearchResultRow(entry, idx, []));
        totalRendered++;
      });
    });

    if (totalRendered === 0) {
      const empty = document.createElement('div');
      empty.className = 'search-modal-empty';
      empty.textContent = t('searchModal.noChats');
      el.searchModalResults.appendChild(empty);
    }

    if (el.searchModalFooter) {
      el.searchModalFooter.innerHTML = `<span class="search-summary"></span><span class="search-kbd-hint">${esc(t('searchModal.kbdHint'))}</span>`;
      el.searchModalFooter.classList.add('is-empty-mobile');
    }
    return;
  }

  convSearchIndex.sync(state.conversations);
  const { results, totalMatches, terms } = convSearchIndex.search(query, { limit: 30 });

  if (!results.length) {
    const empty = document.createElement('div');
    empty.className = 'search-modal-empty';
    empty.textContent = t('searchModal.noResults');
    el.searchModalResults.appendChild(empty);
  } else {
    results.forEach((item, idx) => {
      searchRenderedItems.push(item);
      el.searchModalResults.appendChild(createSearchResultRow(item, idx, terms));
    });
  }

  if (el.searchModalFooter) {
    const summary = totalMatches > results.length
      ? t('searchModal.matchSummaryCapped', { shown: results.length, total: totalMatches })
      : (totalMatches > 0 ? t('searchModal.matchSummary', { total: totalMatches }) : '');
    el.searchModalFooter.innerHTML = `<span class="search-summary">${esc(summary)}</span><span class="search-kbd-hint">${esc(t('searchModal.kbdHint'))}</span>`;
    el.searchModalFooter.classList.toggle('is-empty-mobile', !summary);
  }
}

function syncSearchViewportHeight() {
  if (!el.searchModal) return;
  const vv = (typeof window !== 'undefined' && window.visualViewport) ? window.visualViewport : null;
  const vh = vv ? vv.height : (typeof window !== 'undefined' ? window.innerHeight : 0);
  if (vh > 0) {
    el.searchModal.style.setProperty('--search-vv-height', `${Math.round(vh)}px`);
  }
}

export function openSearchModal() {
  if (!el.searchModal) return;
  if (document.body.classList.contains('is-gated')) return;
  if (isMobileScreen()) {
    closeSidebar();
  }
  convSearchIndex.sync(state.conversations);
  if (el.searchModalInput) el.searchModalInput.value = '';
  bindDialogLightDismiss(el.searchModal, () => {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
    if (typeof window !== 'undefined' && window.visualViewport) {
      window.visualViewport.removeEventListener('resize', syncSearchViewportHeight);
    }
    el.searchModal.style.removeProperty('--search-vv-height');
    syncModalOpenState();
  });
  if (typeof el.searchModal.showModal === 'function') {
    if (!el.searchModal.open) el.searchModal.showModal();
  } else {
    el.searchModal.setAttribute('open', '');
  }
  syncModalOpenState();
  syncSearchViewportHeight();
  if (typeof window !== 'undefined' && window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncSearchViewportHeight);
  }
  renderSearchResults('');
  if (el.searchModalInput) {
    try {
      el.searchModalInput.focus({ preventScroll: true });
    } catch (_) {
      el.searchModalInput.focus();
    }
  }
}

export function closeSearchModal() {
  if (!el.searchModal) return;
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = null;
  if (typeof window !== 'undefined' && window.visualViewport) {
    window.visualViewport.removeEventListener('resize', syncSearchViewportHeight);
  }
  el.searchModal.style.removeProperty('--search-vv-height');
  if (typeof el.searchModal.close === 'function' && el.searchModal.open) {
    el.searchModal.close();
  } else {
    el.searchModal.removeAttribute('open');
  }
  syncModalOpenState();
}

function scheduleSearchIndexWarmup() {
  const run = () => {
    if (!document.body.classList.contains('is-gated')) {
      convSearchIndex.sync(state.conversations);
    }
  };
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    setTimeout(run, 600);
  }
}

export function syncModalOpenState() {
  const isOpen = typeof document !== 'undefined' && Boolean(document.querySelector('dialog[open]'));
  document.body.classList.toggle('has-modal-open', isOpen);
}

export function syncLangPillsUI(lang = state.lang) {
  if (el.langPillZh) el.langPillZh.classList.toggle('active', lang === 'zh');
  if (el.langPillEn) el.langPillEn.classList.toggle('active', lang === 'en');
  if (el.gateLangZh) el.gateLangZh.classList.toggle('active', lang === 'zh');
  if (el.gateLangEn) el.gateLangEn.classList.toggle('active', lang === 'en');
}

export function setActiveView(view = 'chat') {
  const next = view === 'plugins' ? 'plugins' : (view === 'settings' ? 'settings' : 'chat');
  const changed = state.activeView !== next;
  const prevView = state.activeView;
  state.activeView = next;
  const isPlugins = next === 'plugins';
  const isSettings = next === 'settings';
  const isSubpage = isPlugins || isSettings;

  const applyViewDom = () => {
    const mainEl = el.main || (typeof document !== 'undefined' ? document.getElementById('main') : null);
    if (mainEl) {
      mainEl.classList.toggle('view-plugins', isPlugins);
      mainEl.classList.toggle('view-settings', isSettings);
    }
    if (el.pluginsView) el.pluginsView.classList.toggle('hide', !isPlugins);
    if (el.settingsModal) el.settingsModal.classList.toggle('hide', !isSettings);
    if (el.pluginsBackBtn) el.pluginsBackBtn.classList.toggle('hide', !isSubpage);
    if (el.modelPickerWrap) el.modelPickerWrap.classList.toggle('hide', isSubpage);
    if (el.pluginsBtn) el.pluginsBtn.classList.toggle('is-current', isPlugins);
    if (el.settingsBtn) el.settingsBtn.classList.toggle('is-current', isSettings);

    if (prevView === 'settings' && !isSettings) {
      closeAllSettingsPickers();
    }

    if (isPlugins) {
      closeModelPicker();
      closeAllParamPickers();
      if (el.pluginsImgNotice) el.pluginsImgNotice.classList.toggle('hide', !state.isImageMode);
      renderPluginsModalList();
      renderConvList();
    } else if (isSettings) {
      closeModelPicker();
      closeAllParamPickers();
      renderSettingsState();
      if (el.settingsModal) el.settingsModal.scrollTop = 0;
      renderConvList();
    } else {
      renderConvList();
      syncSend();
      autoGrow();
    }
  };

  const focusViewTarget = () => {
    if (isPlugins) {
      const heading = el.pluginsView && typeof el.pluginsView.querySelector === 'function'
        ? el.pluginsView.querySelector('.plugins-page-title')
        : null;
      if (heading && typeof heading.focus === 'function') heading.focus({ preventScroll: true });
    } else if (isSettings) {
      const heading = typeof document !== 'undefined' ? document.getElementById('settings-modal-title') : null;
      if (heading && typeof heading.focus === 'function') heading.focus({ preventScroll: true });
    } else if (!isMobileScreen() && el.input && typeof el.input.focus === 'function') {
      el.input.focus({ preventScroll: true });
    }
  };

  const prefersReduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (changed && !prefersReduced && typeof document !== 'undefined' && typeof document.startViewTransition === 'function') {
    const vt = document.startViewTransition(applyViewDom);
    if (vt && vt.finished && typeof vt.finished.then === 'function') {
      vt.finished.then(focusViewTarget).catch(() => {});
    } else {
      focusViewTarget();
    }
  } else {
    applyViewDom();
    if (changed) focusViewTarget();
  }
}

export function openPluginsPage() {
  setActiveView('plugins');
}

export function closePluginsPage() {
  setActiveView('chat');
}

export const openPluginsModal = openPluginsPage;
export const closePluginsModal = closePluginsPage;

export function updateSettingsCharCount() {
  if (el.settingsInstructions && el.settingsCharCount) {
    el.settingsCharCount.textContent = t('settings.charCount', { count: el.settingsInstructions.value.length });
  }
}

export function renderMemoryManagerUI() {
  if (!el.settingsMemoryList) return;
  if (el.settingsMemoryToggle) {
    el.settingsMemoryToggle.checked = state.memoryEnabled !== false;
  }

  const list = MemoryStore.getAll();
  state.memories = list;

  if (el.settingsMemoryCount) {
    el.settingsMemoryCount.textContent = `${t('settings.memoryCount', { count: list.length })}${state.lang === 'en' ? ` (Max ${MAX_MEMORY_ITEMS})` : ` (上限 ${MAX_MEMORY_ITEMS} 条)`}`;
  }

  el.settingsMemoryList.replaceChildren();
  if (list.length === 0) {
    el.settingsMemoryList.innerHTML = `<div class="memory-empty-state">${t('settings.memoryEmpty')}</div>`;
    return;
  }

  list.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'memory-item';

    function renderViewMode() {
      row.innerHTML = `
        <span class="memory-item-content" role="button" tabindex="0" title="${state.lang === 'en' ? 'Click to edit directly' : '点击直接修改'}">${esc(item.content)}</span>
        <div class="memory-actions">
          <button type="button" class="memory-edit-btn" title="${t('common.edit')}" aria-label="${t('common.edit')}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
            </svg>
          </button>
          <button type="button" class="memory-del-btn" title="${t('common.delete')}" aria-label="${t('common.delete')}">×</button>
        </div>
      `;

      const contentSpan = row.querySelector('.memory-item-content');
      const editBtn = row.querySelector('.memory-edit-btn');
      const delBtn = row.querySelector('.memory-del-btn');

      if (contentSpan) {
        contentSpan.addEventListener('click', renderEditMode);
        contentSpan.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            renderEditMode();
          }
        });
      }
      if (editBtn) editBtn.addEventListener('click', renderEditMode);
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          MemoryStore.delete(item.id);
          renderMemoryManagerUI();
          toast(t('settings.memoryDeleted'), 'info');
        });
      }
    }

    function renderEditMode() {
      row.innerHTML = `
        <form class="memory-edit-form">
          <input type="text" class="memory-edit-input" value="${esc(item.content)}" />
          <button type="submit" class="memory-edit-save-btn">${t('common.save')}</button>
          <button type="button" class="memory-edit-cancel-btn">${t('common.cancel')}</button>
        </form>
      `;

      const form = row.querySelector('.memory-edit-form');
      const input = row.querySelector('.memory-edit-input');
      const cancelBtn = row.querySelector('.memory-edit-cancel-btn');

      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const newVal = input ? input.value.trim() : '';
          if (!newVal) {
            toast(t('settings.memoryEmptyWarning'), 'info');
            renderViewMode();
            return;
          }
          if (newVal !== item.content) {
            MemoryStore.update(item.id, newVal);
            toast(t('settings.memoryUpdated'), 'info');
            renderMemoryManagerUI();
          } else {
            renderViewMode();
          }
        });
      }

      if (cancelBtn) {
        cancelBtn.addEventListener('click', renderViewMode);
      }
      if (input) {
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && !isImeComposing(e)) {
            e.preventDefault();
            e.stopPropagation();
            renderViewMode();
          }
        });
      }
    }

    renderViewMode();
    el.settingsMemoryList.appendChild(row);
  });
}

export function syncSettingsTtsVoiceOptions(modelId, targetVoiceId = null) {
  if (!el.settingsTtsVoice) return;
  const voices = getVoicesForModel(modelId);
  el.settingsTtsVoice.replaceChildren();
  voices.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.id;
    if (v.i18nKey) {
      opt.setAttribute('data-i18n', v.i18nKey);
    }
    opt.textContent = getVoiceDisplayName(v);
    el.settingsTtsVoice.appendChild(opt);
  });
  const desired = targetVoiceId || state.ttsVoice || '';
  const match = voices.find((v) => v.id.toLowerCase() === desired.toLowerCase());
  if (match) {
    el.settingsTtsVoice.value = match.id;
    state.ttsVoice = match.id;
  } else {
    const fallback = voices[0] ? voices[0].id : '';
    el.settingsTtsVoice.value = fallback;
    state.ttsVoice = fallback;
  }
  syncSettingsPicker(el.settingsTtsVoice);
}

export function syncVadSettingsUI(vadEngine) {
  if (!el.settingsVadBadge || !el.settingsVadStatusText) return;

  el.settingsVadBadge.classList.remove('vad-onnx-badge', 'vad-loading-badge', 'vad-error-badge');

  if (vadEngine === 'silero-onnx') {
    if (sileroVAD.isReady()) {
      el.settingsVadBadge.classList.add('vad-onnx-badge');
      el.settingsVadStatusText.textContent = state.lang === 'en'
        ? 'Silero neural VAD ready (ONNX WebAssembly · extreme noise suppression · offline)'
        : 'Silero 深度神经网络已就绪（ONNX WebAssembly · 极致抗噪 · 离线可用）';
    } else if (sileroVAD.status === 'loading') {
      el.settingsVadBadge.classList.add('vad-loading-badge');
      el.settingsVadStatusText.textContent = state.lang === 'en'
        ? 'Downloading & compiling Silero ONNX model (~2.2MB)...'
        : '正在下载并编译 Silero ONNX 模型权重 (约 2.2MB)...';
    } else if (sileroVAD.status === 'error') {
      el.settingsVadBadge.classList.add('vad-error-badge');
      el.settingsVadStatusText.textContent = state.lang === 'en'
        ? `ONNX load error: ${sileroVAD.errorMessage || 'network error'}, downgraded to Energy VAD`
        : `ONNX 模型加载异常: ${sileroVAD.errorMessage || '网络受限'}，已自动降级为能量 VAD`;
    } else {
      el.settingsVadBadge.classList.add('vad-onnx-badge');
      el.settingsVadStatusText.textContent = state.lang === 'en'
        ? 'Silero neural VAD (downloads 2.2MB model once and permanently caches offline)'
        : 'Silero 深度神经网络引擎（选择后将自动下载 2.2MB 模型并永久离线缓存）';
    }
  } else {
    // energy
    el.settingsVadStatusText.textContent = state.lang === 'en'
      ? 'Client-side energy adaptive VAD active (zero network overhead · 0ms startup · silence cutting)'
      : '端侧能量自适应 VAD 已启用（零网络消耗 · 0ms 启动 · 智能静音切除）';
  }
}

export function renderSettingsState() {
  syncLangPillsUI(state.lang);
  if (el.settingsInstructions) {
    el.settingsInstructions.value = state.instructions || '';
  }
  if (el.settingsInstructionsToggle) {
    el.settingsInstructionsToggle.checked = !!state.instructionsEnabled;
  }
  if (el.settingsAsrModel) {
    el.settingsAsrModel.value = state.asrModel || DEFAULT_ASR_MODEL;
    syncSettingsPicker(el.settingsAsrModel);
  }
  if (el.settingsVadEngine) {
    el.settingsVadEngine.value = state.vadEngine || 'energy';
    syncSettingsPicker(el.settingsVadEngine);
  }
  syncVadSettingsUI(state.vadEngine || 'energy');
  if (el.settingsTtsModel) {
    el.settingsTtsModel.value = state.ttsModel || 'browser';
    syncSettingsPicker(el.settingsTtsModel);
  }
  syncSettingsTtsVoiceOptions(state.ttsModel || 'browser', state.ttsVoice);
  if (el.settingsTtsVoiceRow) {
    el.settingsTtsVoiceRow.style.display = (state.ttsModel === 'browser') ? 'none' : 'flex';
  }
  updateSettingsCharCount();
  if (el.settingsShareTtl) {
    el.settingsShareTtl.value = String(state.shareTtlDays || 7);
  }
  if (el.searchDepth) {
    el.searchDepth.value = state.searchDepth || 'standard';
    syncSettingsPicker(el.searchDepth);
  }
  syncThemePillsUI(state.themeMode);
  renderMemoryManagerUI();
}

export function openSettingsModal() {
  setActiveView('settings');
}

export function closeSettingsModal() {
  closeAllSettingsPickers();
  if (state.activeView === 'settings') {
    setActiveView('chat');
  }
}

export function saveSettings() {
  const text = (el.settingsInstructions ? el.settingsInstructions.value : '').trim();
  const enabled = el.settingsInstructionsToggle ? el.settingsInstructionsToggle.checked : true;
  const memoryEnabled = el.settingsMemoryToggle ? el.settingsMemoryToggle.checked : true;
  const asrModel = (el.settingsAsrModel ? el.settingsAsrModel.value : '') || DEFAULT_ASR_MODEL;
  const vadEngine = (el.settingsVadEngine ? el.settingsVadEngine.value : '') || 'energy';
  const ttsModel = (el.settingsTtsModel ? el.settingsTtsModel.value : '') || 'browser';
  const ttsVoice = (el.settingsTtsVoice ? el.settingsTtsVoice.value : '') || 'Kore';
  const shareTtl = parseInt(el.settingsShareTtl ? el.settingsShareTtl.value : 7, 10) || 7;

  state.instructions = text;
  state.instructionsEnabled = enabled;
  state.memoryEnabled = memoryEnabled;
  state.asrModel = asrModel;
  state.vadEngine = vadEngine;
  state.ttsModel = ttsModel;
  state.ttsVoice = ttsVoice;
  state.shareTtlDays = shareTtl;

  localStorage.setItem(LS.instructions, text);
  localStorage.setItem(LS.instructionsEnabled, String(enabled));
  localStorage.setItem(LS.memoryEnabled, String(memoryEnabled));
  localStorage.setItem(LS.asrModel, asrModel);
  localStorage.setItem(LS.vadEngine, vadEngine);
  localStorage.setItem(LS.ttsModel, ttsModel);
  localStorage.setItem(LS.ttsVoice, ttsVoice);
  localStorage.setItem(LS.shareTtl, String(shareTtl));

  closeSettingsModal();
  toast(t('settings.settingsSaved') || '偏好设置已保存并应用', 'info');
}

export function renderAttachments() {
  if (!el.attachmentsTray) return;
  renderAttachmentsTray(
    state.pendingAttachments,
    el.attachmentsTray,
    (idx) => {
      state.pendingAttachments.splice(idx, 1);
      renderAttachments();
      syncSend();
    },
    (src) => openLightbox(src)
  );
}

export function handleIncomingFiles(fileList) {
  const m = state.modelMeta[state.model];
  const canVision = hasVision(m);
  processIncomingFiles(fileList, state.pendingAttachments, canVision, toast).then((newItems) => {
    if (newItems && newItems.length) {
      state.pendingAttachments.push(...newItems);
      renderAttachments();
      syncSend();
      if (el.input) el.input.focus();
    }
  });
}

export function togglePinConversation(c) {
  if (!c) return;
  c.pinned = !c.pinned;
  c.pinnedAt = c.pinned ? Date.now() : 0;
  if (c.pinned && state.sidebarSections && state.sidebarSections.pinnedCollapsed) {
    state.sidebarSections.pinnedCollapsed = false;
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS.sidebarPinnedCollapsed, '0');
  }
  ZenMuxDB.putConversation(c);
  renderConvList({ force: true });
}

export function renderConvList(opts = {}) {
  if (!el.convList) return;
  if (!opts.force && el.convList.querySelector('.conv-edit-input')) return;
  el.convList.replaceChildren();

  if (!state.sidebarSections) {
    state.sidebarSections = {
      pinnedCollapsed: false,
      recentsCollapsed: false,
    };
  }

  function buildConvRow(c) {
    const row = document.createElement('div');
    const streaming = isConvBusy(c.id);
    const unread = !streaming && state.unreadDoneIds.has(c.id);
    const isActive = state.activeView === 'chat' && c.id === state.currentId;
    row.className = 'conv'
      + (isActive ? ' active' : '')
      + (streaming ? ' is-streaming' : '')
      + (unread ? ' has-unread' : '')
      + (c.pinned ? ' is-pinned' : '');
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    if (isActive) row.setAttribute('aria-current', 'page');

    let isEditing = false;

    let statusDot = null;
    if (streaming) {
      statusDot = document.createElement('span');
      statusDot.className = 'conv-status-dot streaming';
      statusDot.title = t('sidebar.streamingTooltip');
    } else if (unread) {
      statusDot = document.createElement('span');
      statusDot.className = 'conv-status-dot unread';
      statusDot.title = t('sidebar.unreadDoneTooltip');
    }

    const txt = document.createElement('span');
    txt.className = 'txt';
    txt.textContent = c.title || t('sidebar.newChatTitle');
    txt.title = t('sidebar.doubleClickToRename');

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'conv-btn conv-more-btn';
    const moreLabel = t('sidebar.moreActions');
    moreBtn.title = moreLabel;
    moreBtn.setAttribute('aria-label', moreLabel);
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"></circle><circle cx="12" cy="12" r="1.7"></circle><circle cx="19" cy="12" r="1.7"></circle></svg>';
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !row.classList.contains('actions-open');
      closeOpenConvActions(row);
      row.classList.toggle('actions-open', willOpen);
      moreBtn.setAttribute('aria-expanded', String(willOpen));
    });

    const actions = document.createElement('span');
    actions.className = 'actions';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'conv-btn pin' + (c.pinned ? ' is-pinned' : '');
    const pinLabel = c.pinned ? t('sidebar.unpin') : t('sidebar.pin');
    pinBtn.title = pinLabel;
    pinBtn.setAttribute('aria-label', pinLabel);
    pinBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="' + (c.pinned ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"></path><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"></path></svg>';
    pinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeOpenConvActions();
      togglePinConversation(c);
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'conv-btn edit';
    editBtn.title = t('sidebar.rename');
    editBtn.setAttribute('aria-label', t('sidebar.rename'));
    editBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'conv-btn del';
    delBtn.title = t('sidebar.deleteTooltip');
    delBtn.setAttribute('aria-label', t('sidebar.deleteTooltip'));
    delBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';

    function startEdit() {
      if (isEditing) return;
      isEditing = true;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'conv-edit-input';
      input.value = c.title || '';

      const editActions = document.createElement('span');
      editActions.className = 'conv-edit-actions';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'conv-edit-btn save';
      saveBtn.title = t('common.save');
      saveBtn.setAttribute('aria-label', t('common.save'));
      saveBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'conv-edit-btn cancel';
      cancelBtn.title = t('common.cancel');
      cancelBtn.setAttribute('aria-label', t('common.cancel'));
      cancelBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

      function commitEdit() {
        if (!isEditing) return;
        isEditing = false;
        input.removeEventListener('blur', commitEdit);
        const val = input.value.trim();
        row.replaceChildren();
        if (val && val !== c.title) {
          c.title = val;
          c.customTitle = true;
          ZenMuxDB.putConversation(c);
        }
        renderConvList({ force: true });
      }

      function cancelEdit() {
        if (!isEditing) return;
        isEditing = false;
        input.removeEventListener('blur', commitEdit);
        row.replaceChildren();
        renderConvList({ force: true });
      }

      input.addEventListener('keydown', (e) => {
        if (isImeComposing(e)) return;
        if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
      });
      input.addEventListener('blur', commitEdit);
      input.addEventListener('click', (e) => e.stopPropagation());

      saveBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      saveBtn.addEventListener('click', (e) => { e.stopPropagation(); commitEdit(); });

      cancelBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      cancelBtn.addEventListener('click', (e) => { e.stopPropagation(); cancelEdit(); });

      editActions.appendChild(saveBtn);
      editActions.appendChild(cancelBtn);

      row.replaceChildren();
      row.appendChild(input);
      row.appendChild(editActions);
      setTimeout(() => { input.focus(); input.select(); }, 20);
    }

    editBtn.addEventListener('click', (e) => { e.stopPropagation(); closeOpenConvActions(); startEdit(); });
    txt.addEventListener('dblclick', (e) => { e.stopPropagation(); startEdit(); });

    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      closeOpenConvActions();
      const titleToDel = c.title || t('sidebar.newChatTitle') || '此对话';
      const streaming = isConvBusy(c.id);
      const confirmKey = streaming ? 'sidebar.deleteStreamingConfirm' : 'sidebar.deleteConfirm';
      const accepted = await confirmDialog({
        title: t('sidebar.deleteTooltip'),
        message: t(confirmKey, { title: titleToDel }),
        danger: true,
      });
      if (!accepted) return;
      if (streaming) {
        abortSession(c.id, { markDeleted: true });
      }
      state.drafts.delete(c.id);
      state.unreadDoneIds.delete(c.id);
      ZenMuxDB.deleteConversation(c.id).then(() => {
        state.conversations = state.conversations.filter((x) => x.id !== c.id);
        if (state.currentId === c.id) {
          state.currentId = state.conversations.length ? state.conversations[0].id : null;
          state.currentConv = state.conversations.length ? state.conversations[0] : null;
          if (state.currentId) {
            localStorage.setItem(LS.cur, state.currentId);
            if (el.input) {
              el.input.value = state.drafts.get(state.currentId) || '';
              autoGrow();
            }
          } else {
            localStorage.removeItem(LS.cur);
            if (el.input) {
              el.input.value = '';
              autoGrow();
            }
          }
        }
        if (!state.conversations.length) {
          createNewConversation();
        } else {
          renderConvList();
          renderThread();
        }
        syncSend();
      }).catch((err) => {
        toast(t('sidebar.deleteFailed', { error: err.message }), 'error');
      });
    });

    actions.appendChild(pinBtn);
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    if (statusDot) row.appendChild(statusDot);
    row.appendChild(txt);
    row.appendChild(moreBtn);
    row.appendChild(actions);

    const activateConv = () => {
      if (isEditing) return;
      if (row.classList.contains('actions-open')) {
        closeOpenConvActions();
        return;
      }
      closeOpenConvActions();
      if (state.activeView !== 'chat') {
        if (state.currentId !== c.id) switchConversation(c);
        setActiveView('chat');
      } else if (state.currentId !== c.id) {
        switchConversation(c);
      }
      if (isMobileScreen()) closeSidebar();
    };
    row.addEventListener('click', activateConv);
    row.addEventListener('keydown', (e) => {
      if (isEditing) return;
      if (e.target !== row) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateConv();
      }
    });
    return row;
  }

  function renderSection(sectionKey, labelText, convs, isCollapsed) {
    const sec = document.createElement('div');
    sec.className = 'conv-section' + (isCollapsed ? ' is-collapsed' : '');
    sec.setAttribute('data-section', sectionKey);

    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'conv-section-header';
    header.setAttribute('aria-expanded', String(!isCollapsed));

    const title = document.createElement('span');
    title.className = 'conv-section-title';
    title.textContent = labelText;

    const count = document.createElement('span');
    count.className = 'conv-section-count';
    count.textContent = String(convs.length);

    const chevron = document.createElement('span');
    chevron.className = 'conv-section-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>';

    header.appendChild(title);
    header.appendChild(count);
    header.appendChild(chevron);

    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'conv-section-items';
    const itemsFrag = document.createDocumentFragment();
    convs.forEach((c) => itemsFrag.appendChild(buildConvRow(c)));
    itemsWrap.appendChild(itemsFrag);

    header.addEventListener('click', () => {
      const stateKey = sectionKey === 'pinned' ? 'pinnedCollapsed' : 'recentsCollapsed';
      const lsKey = sectionKey === 'pinned' ? LS.sidebarPinnedCollapsed : LS.sidebarRecentsCollapsed;
      const nextCollapsed = !state.sidebarSections[stateKey];
      state.sidebarSections[stateKey] = nextCollapsed;
      if (typeof localStorage !== 'undefined') localStorage.setItem(lsKey, nextCollapsed ? '1' : '0');
      sec.classList.toggle('is-collapsed', nextCollapsed);
      header.setAttribute('aria-expanded', String(!nextCollapsed));
    });

    sec.appendChild(header);
    sec.appendChild(itemsWrap);
    sectionFrag.appendChild(sec);
  }

  const sectionFrag = document.createDocumentFragment();
  const pinnedConvs = state.conversations
    .filter((c) => Boolean(c.pinned))
    .sort((a, b) => (b.pinnedAt || b.updatedAt || 0) - (a.pinnedAt || a.updatedAt || 0));
  const recentConvs = state.conversations.filter((c) => !c.pinned);

  if (pinnedConvs.length > 0) {
    renderSection('pinned', t('sidebar.pinnedSection'), pinnedConvs, Boolean(state.sidebarSections.pinnedCollapsed));
  }
  if (recentConvs.length > 0) {
    renderSection('recents', t('sidebar.recentsSection'), recentConvs, Boolean(state.sidebarSections.recentsCollapsed));
  }
  el.convList.appendChild(sectionFrag);
}

export function createNewConversation() {
  if (!state.currentId && !state.currentConv) {
    resetPluginsViewDom();
    if (el.input && !isMobileScreen() && typeof el.input.focus === 'function') {
      el.input.focus();
    }
    return Promise.resolve(null);
  }
  saveCurrentDraft();
  if (state.currentId) detachSessionDom(state.currentId);
  state.currentId = null;
  state.currentConv = null;
  resetPluginsViewDom();
  localStorage.removeItem(LS.cur);
  if (el.input) {
    el.input.value = state.drafts.get(NEW_CHAT_DRAFT_KEY) || '';
    autoGrow();
    if (!isMobileScreen() && typeof el.input.focus === 'function') {
      el.input.focus();
    }
  }
  renderConvList();
  renderThread();
  syncSend();
  return Promise.resolve(null);
}

export function loadAllConversations() {
  return ZenMuxDB.getAllConversations().then((list) => {
    state.conversations = list;
    if (!list.length) {
      return createNewConversation();
    }
    if (state.currentId) {
      const found = list.find((c) => c.id === state.currentId);
      if (!found) {
        state.currentId = list[0].id;
        state.currentConv = list[0];
      } else {
        state.currentConv = found;
      }
      localStorage.setItem(LS.cur, state.currentId);
    } else {
      state.currentId = null;
      state.currentConv = null;
    }
    renderConvList();
    renderThread();
    syncSend();
  }).catch((err) => {
    toast(state.lang === 'en' ? `Failed to read session from IndexedDB: ${err.message}` : `读取 IndexedDB 会话失败: ${err.message}`, 'error');
  });
}

export function regenerateFrom(asstIndex) {
  const c = state.currentConv;
  if (!c || !c.messages || isConvBusy(c.id)) return;

  let userIndex = asstIndex - 1;
  while (userIndex >= 0 && c.messages[userIndex].role !== 'user') {
    userIndex--;
  }
  if (userIndex < 0) {
    toast(t('chat.noPreviousUserMsg') || '未找到上一轮提问', 'info');
    return;
  }

  const userMsg = c.messages[userIndex];
  c.messages = c.messages.slice(0, userIndex + 1);
  reconcileCompactionAfterTruncation(c);
  ZenMuxDB.putConversation(c).then(() => {
    if (state.currentId === c.id) renderThread();
    executeAssistantStream(userMsg, {
      conversation: c,
      onUpdateConvList: renderConvList,
      onRegenerate: regenerateFrom,
      onSyncSend: syncSend,
      onCompactionUpdated: (conv) => {
        if (state.currentId === conv.id && el.threadInner) {
          applyCompactionToThreadDom(el.threadInner, conv);
        }
      },
    });
  });
}

export function renderThread() {
  const c = state.currentConv;
  if (!el.threadInner) return;
  if (state.currentId) detachSessionDom(state.currentId);
  revokeThreadObjectUrls();
  import('./share.js').then(({ exitThreadShareMode }) => exitThreadShareMode()).catch(() => {});
  el.threadInner.replaceChildren();

  const hasActive = Boolean(c && isConvBusy(c.id));
  if ((!c || !c.messages || !c.messages.length) && !hasActive) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    const emptyHint = state.model ? t('chat.emptyWithModel') : t('chat.emptyNoModel');
    empty.innerHTML = `
      <div class="empty-icon">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
        </svg>
      </div>
      <span>${emptyHint}</span>
    `;
    el.threadInner.appendChild(empty);
    updateSidebarFooter();
    return;
  }

  if (c && Array.isArray(c.messages)) {
    const frag = document.createDocumentFragment();
    c.messages.forEach((m, idx) => {
      const imgMeta = m.type === 'image' ? {
        imageId: m.imageId,
        revisedPrompt: m.revisedPrompt,
        size: m.size,
        quality: m.quality,
        url: m.url,
      } : null;

      frag.appendChild(
        bubble(m.role, m.content, m.images, m.reasoning, m.files, m.displayContent, m.sources, m.usage, m.model, idx, regenerateFrom, imgMeta)
      );
    });
    el.threadInner.appendChild(frag);
    applyCompactionToThreadDom(el.threadInner, c);
  }
  if (hasActive) {
    mountActiveSession(c.id);
  }
  updateSidebarFooter();
  state.userScrolledUp = false;
  if (el.scrollToBottomBtn) {
    el.scrollToBottomBtn.classList.remove('is-visible', 'has-new');
  }
  if (el.thread) el.thread.scrollTop = el.thread.scrollHeight;
}

export function send() {
  const text = (el.input ? el.input.value : '').trim();
  const atts = state.pendingAttachments.slice();
  if ((!text && !atts.length) || isCurrentConvBusy()) return;
  if (!state.model) {
    toast(t('chat.selectModelFirst') || '请先选择模型', 'info');
    if (el.modelPickerBtn) {
      el.modelPickerBtn.focus();
      openModelPicker();
    } else if (el.model) {
      el.model.focus();
    }
    return;
  }

  const directImages = atts.filter((a) => a.type === 'image');
  const rawFiles = atts.filter((a) => a.type === 'file');

  const meta = state.modelMeta[state.model];
  if (directImages.length && meta && !hasVision(meta)) {
    toast(t('chat.noVisionSupport') || '当前模型不支持图片输入，请切换至支持视觉的模型', 'info');
    return;
  }

  const MAX_TURN_IMAGES = 16;
  const MAX_TURN_IMAGES_BYTES = 6 * 1024 * 1024;
  const MAX_SANDBOX_FILES = 8;
  const MAX_SANDBOX_TOTAL_BYTES = 6 * 1024 * 1024;

  const rawSandboxFiles = [];
  let sandboxBytes = 0;
  for (const a of atts) {
    if (!a || !a._rawFile || rawSandboxFiles.length >= MAX_SANDBOX_FILES) continue;
    const fSize = typeof a._rawFile.size === 'number' ? a._rawFile.size : 0;
    if (sandboxBytes + fSize > MAX_SANDBOX_TOTAL_BYTES) continue;
    rawSandboxFiles.push({ name: a.name || a._rawFile.name || 'input', file: a._rawFile });
    sandboxBytes += fSize;
  }

  const canSendVision = !meta || hasVision(meta);
  const docImages = canSendVision
    ? rawFiles.flatMap((f) => (Array.isArray(f.extractedImages) ? f.extractedImages : []))
    : [];
  const images = [];
  let imageBytes = 0;
  for (const img of directImages) {
    if (images.length >= MAX_TURN_IMAGES) break;
    const { _rawFile, ...cleanImg } = img;
    images.push(cleanImg);
    imageBytes += (cleanImg && cleanImg.dataUrl ? cleanImg.dataUrl.length : 0);
  }
  for (const img of docImages) {
    if (images.length >= MAX_TURN_IMAGES) break;
    const len = img && img.dataUrl ? img.dataUrl.length : 0;
    if (imageBytes + len > MAX_TURN_IMAGES_BYTES) continue;
    const { _rawFile, ...cleanImg } = img;
    images.push(cleanImg);
    imageBytes += len;
  }
  const files = rawFiles.map(({ extractedImages, _rawFile, ...rest }) => {
    const imageCount = Array.isArray(extractedImages) ? extractedImages.length : 0;
    return imageCount > 0 ? { ...rest, imageCount } : rest;
  });

  let c = state.currentConv;
  if (!c) {
    c = {
      id: uid(),
      title: t('sidebar.newChatTitle') || '新对话',
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    state.conversations.unshift(c);
    state.currentId = c.id;
    state.currentConv = c;
    localStorage.setItem(LS.cur, c.id);
  }

  const first = c.messages.length === 0;

  if (el.input) el.input.value = '';
  state.drafts.delete(c.id);
  state.drafts.delete(NEW_CHAT_DRAFT_KEY);
  state.pendingAttachments = [];
  renderAttachments();
  autoGrow();
  syncSend();

  const emptyNode = el.threadInner ? el.threadInner.querySelector('.empty') : null;
  if (emptyNode && emptyNode.parentNode) {
    emptyNode.parentNode.removeChild(emptyNode);
  }

  let fullPrompt = text;
  if (files.length) {
    const fileContextBlocks = files.map((f) => {
      const lang = f.ext || 'text';
      const linesInfo = f.lines ? (state.lang === 'en' ? `, ${f.lines} lines` : `, ${f.lines}行`) : '';
      const imgInfo = f.imageCount ? (state.lang === 'en' ? `, ${f.imageCount} extracted images attached` : `, 已附带 ${f.imageCount} 张提取图片`) : '';
      const header = state.lang === 'en' ? `--- Attached File: ${f.name} (${formatSize(f.size)}${linesInfo}${imgInfo}) ---` : `--- 附件文件: ${f.name} (${formatSize(f.size)}${linesInfo}${imgInfo}) ---`;
      const footer = state.lang === 'en' ? '--- End of Attachment ---' : '--- 附件结束 ---';
      return `${header}\n\`\`\`${lang}\n${f.text}\n\`\`\`\n${footer}`;
    }).join('\n\n');

    fullPrompt = fileContextBlocks + (text ? '\n\n' + text : (state.lang === 'en' ? '\n\nPlease analyze the uploaded file contents above.' : '\n\n请分析以上文件内容。'));
  }

  if (PluginRegistry.isEnabled('code_sandbox') && rawSandboxFiles.length > 0) {
    const mountedList = rawSandboxFiles.map((f) => `/home/user/in/${f.name}`).join(', ');
    const sandboxNote = state.lang === 'en'
      ? `[Cloud Code Sandbox note: the raw uploaded files will be mounted at ${mountedList} when you call code_sandbox.]`
      : `[云端代码沙箱提示：调用 code_sandbox 时，原始上传文件将自动挂载至 ${mountedList}。]`;
    fullPrompt = fullPrompt ? `${fullPrompt}\n\n${sandboxNote}` : sandboxNote;
  }

  if (first && !c.customTitle) {
    c.title = TitleExtractor.cleanUserPrompt(text, files, images);
    c.autoTitled = true;
  }

  const userMsg = {
    id: uid(),
    role: 'user',
    content: fullPrompt,
    displayContent: text,
    images: images.length ? images : undefined,
    files: files.length ? files : undefined,
    createdAt: Date.now()
  };
  c.messages.push(userMsg);
  c.updatedAt = Date.now();

  renderConvList();
  ZenMuxDB.putConversation(c).then(() => {
    renderConvList();
  });

  if (el.threadInner) {
    el.threadInner.appendChild(bubble('user', fullPrompt, images, '', files, text, null, null, null, c.messages.length - 1, regenerateFrom));
  }

  if (hasImageGen(meta)) {
    executeImageGeneration(userMsg, {
      conversation: c,
      onUpdateConvList: renderConvList,
      onRegenerate: regenerateFrom,
      onSyncSend: syncSend,
    });
  } else {
    executeAssistantStream(userMsg, {
      conversation: c,
      sandboxInputFiles: rawSandboxFiles,
      onUpdateConvList: renderConvList,
      onRegenerate: regenerateFrom,
      onSyncSend: syncSend,
      onCompactionUpdated: (conv) => {
        if (state.currentId === conv.id && el.threadInner) {
          applyCompactionToThreadDom(el.threadInner, conv);
        }
      },
    });
  }
}

export function showGate(err = '', isLoading = false) {
  document.body.classList.add('is-gated');
  if (el.gate) {
    el.gate.classList.remove('hide', 'dissolve');
  }
  if (el.gateErr) {
    el.gateErr.textContent = isLoading ? '' : (err || '');
    el.gateErr.className = '';
  }
  if (el.gateGo) {
    el.gateGo.disabled = isLoading;
    el.gateGo.textContent = isLoading ? (state.lang === 'en' ? 'Verifying...' : '正在验证…') : (t('gate.btn') || '验证并进入');
  }
  if (!isLoading && el.gateInput) {
    setTimeout(() => { if (el.gateInput) el.gateInput.focus(); }, 40);
  }
}

export function hideGate() {
  document.body.classList.remove('is-gated');
  if (el.gate) {
    el.gate.classList.add('hide');
    el.gate.classList.remove('dissolve');
  }
  requestAnimationFrame(() => {
    autoGrow();
  });
}

export function dissipateGate() {
  document.body.classList.remove('is-gated');
  if (el.gate) {
    el.gate.classList.add('dissolve');
    setTimeout(() => {
      el.gate.classList.add('hide');
      el.gate.classList.remove('dissolve');
    }, 400);
  }
  requestAnimationFrame(() => {
    autoGrow();
  });
}

let pendingImportRawJson = null;
let lastImportedFingerprint = null;
let lastImportedTime = 0;

export async function importConversationFromJson(rawJson) {
  if (!rawJson) return;

  // If workspace is still gated or conversations not yet loaded, queue payload for hydration
  if (!state.token || !state.conversations) {
    pendingImportRawJson = rawJson;
    return;
  }

  try {
    const rawData = typeof rawJson === 'string' ? JSON.parse(rawJson.trim()) : rawJson;
    if (!rawData || !Array.isArray(rawData.messages)) {
      throw new Error(state.lang === 'en' ? 'Invalid conversation payload' : '无效的会话快照载荷');
    }

    // Deduplicate rapid retries (e.g. 300ms interval from opener before ACK)
    const fingerprint = `${rawData.id || ''}_${rawData.updatedAt || ''}_${rawData.messages.length}`;
    if (fingerprint === lastImportedFingerprint && Date.now() - lastImportedTime < 4000) {
      return;
    }
    lastImportedFingerprint = fingerprint;
    lastImportedTime = Date.now();

    const newId = uid();
    const baseTitle = rawData.title ? rawData.title.replace(/\s*\(Fork\)$/i, '') : (t('sidebar.newChatTitle') || '新对话');
    const newConv = {
      ...rawData,
      id: newId,
      title: `${baseTitle} (Fork)`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await ZenMuxDB.putConversation(newConv);
    if (!Array.isArray(state.conversations)) {
      state.conversations = [];
    }
    if (!state.conversations.some((c) => c.id === newConv.id)) {
      state.conversations.unshift(newConv);
    }
    switchConversation(newConv);

    toast(t('share.importSuccess') || '会话已成功导入', 'success');
  } catch (err) {
    console.error('[ZenChat] Import shared conversation failed:', err);
    toast(`${t('share.importFailed') || '导入会话失败'}: ${err.message}`, 'error');
  }
}

async function unlockAndHydrateWorkspace(modelsList) {
  dissipateGate();
  await loadAllConversations();
  if (modelsList && modelsList.length) {
    fillModels(modelsList);
    const ids = modelsList.map((m) => m.id);
    if (!state.model || ids.indexOf(state.model) === -1) {
      state.model = modelsList[0].id;
    }
    if (el.model) el.model.value = state.model;
    localStorage.setItem(LS.model, state.model);
    syncModelCapabilities();
  }
  syncPluginsUI();

  // Process any pending import queued while gate was active
  if (pendingImportRawJson) {
    const raw = pendingImportRawJson;
    pendingImportRawJson = null;
    await importConversationFromJson(raw);
  }

  // Direct P2P handshake: notify opener snapshot that ZenChat receiver workspace is ready
  try {
    if (window.opener && typeof window.opener.postMessage === 'function') {
      window.opener.postMessage({ type: 'ZENCHAT_RECEIVER_READY' }, '*');
    }
  } catch (_) {}

  renderThread();
  syncSend();
  scheduleSearchIndexWarmup();
  requestAnimationFrame(() => {
    autoGrow();
    if (el.input && !isMobileScreen()) {
      el.input.focus();
    }
  });
}

export async function submitGate() {
  if (!el.gateInput) return;
  const v = el.gateInput.value.trim();
  if (!v) {
    showGate(t('gate.emptyToken') || '请输入访问口令');
    return;
  }
  showGate('', true);

  try {
    const res = await fetch('/api/models', { headers: { 'X-Access-Token': v } });
    if (res.status === 401) throw new Error(t('errors.unauthorized') || '访问口令无效或已被管理员停用');
    if (!res.ok) throw new Error(state.lang === 'en' ? `Server error (HTTP ${res.status})` : `服务端异常 (HTTP ${res.status})`);
    const data = await res.json();
    const modelsList = (data && data.data) || [];

    state.token = v;
    localStorage.setItem(LS.token, v);
    localStorage.setItem(LS.gated, '1');

    await unlockAndHydrateWorkspace(modelsList);
  } catch (err) {
    showGate(err.message || String(err));
  }
}



/* ---------- Global Event Listeners Registration ---------- */
function initEventListeners() {
  if (el.input) {
    el.input.addEventListener('input', () => { saveCurrentDraft(); autoGrow(); syncSend(); });
    el.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (isImeComposing(e)) return;
        e.preventDefault();
        send();
      }
    });
  }

  if (el.send) el.send.addEventListener('click', send);
  if (el.stop) el.stop.addEventListener('click', () => {
    abortSession(state.currentId);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushActiveSessionsToDB();
    }
  });
  window.addEventListener('pagehide', () => {
    flushActiveSessionsToDB();
  });

  if (el.thread) {
    el.thread.addEventListener('click', async (e) => {
      const copyBtn = e.target.closest('.md-code-copy-btn');
      if (copyBtn) {
        e.stopPropagation();
        const block = copyBtn.closest('.md-code-block');
        const codeEl = block ? block.querySelector('pre code') : null;
        if (!codeEl) return;
        const text = typeof codeEl.innerText === 'string' && codeEl.innerText.length
          ? codeEl.innerText
          : (codeEl.textContent || '');
        const ok = await copyText(text);
        const statusEl = block.querySelector('.md-code-copy-status');
        const defaultLabel = t('chat.copyCode') || 'Copy';
        if (ok) {
          copyBtn.dataset.copied = 'true';
          delete copyBtn.dataset.failed;
          const copiedLabel = t('chat.codeCopied') || 'Copied';
          copyBtn.textContent = copiedLabel;
          if (statusEl) statusEl.textContent = copiedLabel;
        } else {
          copyBtn.dataset.failed = 'true';
          delete copyBtn.dataset.copied;
          const failedLabel = t('common.copyFailed') || 'Copy failed';
          copyBtn.textContent = failedLabel;
          if (statusEl) statusEl.textContent = failedLabel;
        }
        clearTimeout(copyBtn._resetTimer);
        copyBtn._resetTimer = setTimeout(() => {
          delete copyBtn.dataset.copied;
          delete copyBtn.dataset.failed;
          copyBtn.textContent = defaultLabel;
          if (statusEl) statusEl.textContent = '';
        }, 1800);
        return;
      }
      const img = e.target.closest('.chat-md-img, .body img');
      if (img && img.src) {
        openLightbox(img.src);
      }
    });
    el.thread.addEventListener('scroll', () => {
      const dist = el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight;
      state.userScrolledUp = dist > 140;
      if (el.scrollToBottomBtn) {
        el.scrollToBottomBtn.classList.toggle('is-visible', dist > 140);
        if (dist <= 40) el.scrollToBottomBtn.classList.remove('has-new');
      }
    }, { passive: true });
  }
  if (el.scrollToBottomBtn) {
    el.scrollToBottomBtn.addEventListener('click', () => {
      state.userScrolledUp = false;
      el.scrollToBottomBtn.classList.remove('has-new', 'is-visible');
      if (el.thread) {
        const prefersReduced = typeof window !== 'undefined'
          && typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (typeof el.thread.scrollTo === 'function') {
          el.thread.scrollTo({ top: el.thread.scrollHeight, behavior: prefersReduced ? 'auto' : 'smooth' });
        } else {
          el.thread.scrollTop = el.thread.scrollHeight;
        }
      }
    });
  }

  if (el.burger) el.burger.addEventListener('click', openSidebar);
  if (el.sidebarToggle) {
    el.sidebarToggle.addEventListener('click', toggleSidebar);
  }

  if (el.sidebarBackdrop) el.sidebarBackdrop.addEventListener('click', closeSidebar);
  window.addEventListener('resize', () => {
    if (!isMobileScreen()) {
      if (el.sidebar && el.sidebar.classList.contains('open')) el.sidebar.classList.remove('open');
      if (el.sidebarBackdrop && el.sidebarBackdrop.classList.contains('active')) el.sidebarBackdrop.classList.remove('active');
      if (el.main) el.main.inert = false;
      if (el.burger) el.burger.setAttribute('aria-expanded', 'false');
    }
  });
  if (el.newChat) el.newChat.addEventListener('click', () => {
    createNewConversation();
    if (isMobileScreen()) closeSidebar();
  });


  if (el.logout) {
    el.logout.addEventListener('click', () => {
      closeSearchModal();
      convSearchIndex.clear();
      closeSettingsModal();
      resetPluginsViewDom();
      abortAllSessions();
      state.drafts.clear();
      state.unreadDoneIds.clear();
      localStorage.removeItem(LS.token);
      localStorage.removeItem(LS.gated);
      state.token = '';
      showGate('');
    });
  }

  if (el.modelPickerBtn) {
    el.modelPickerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleModelPicker();
    });
  }

  if (el.modelPickerClose) {
    el.modelPickerClose.addEventListener('click', () => closeModelPicker());
  }

  if (el.modelPickerBackdrop) {
    el.modelPickerBackdrop.addEventListener('click', () => closeModelPicker());
  }

  if (el.modelSearchInput) {
    let modelSearchTimer = null;
    el.modelSearchInput.addEventListener('input', () => {
      clearTimeout(modelSearchTimer);
      const val = el.modelSearchInput.value;
      if (!val.trim()) {
        filterModelPicker('');
        return;
      }
      modelSearchTimer = setTimeout(() => filterModelPicker(el.modelSearchInput.value), 60);
    });
    el.modelSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeModelPicker();
        if (el.modelPickerBtn) el.modelPickerBtn.focus();
      } else if (e.key === 'ArrowDown' && el.modelPickerList) {
        const firstVisible = Array.from(el.modelPickerList.querySelectorAll('.model-picker-item'))
          .find((node) => node.style.display !== 'none' && (!node.closest('.model-group-section') || node.closest('.model-group-section').style.display !== 'none'));
        if (firstVisible) {
          e.preventDefault();
          firstVisible.focus();
        }
      }
    });
  }

  if (el.modelSearchClear) {
    el.modelSearchClear.addEventListener('click', () => {
      if (el.modelSearchInput) {
        el.modelSearchInput.value = '';
        filterModelPicker('');
        el.modelSearchInput.focus();
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (el.modelPickerWrap && el.modelPickerWrap.classList.contains('open')) {
      if (!el.modelPickerWrap.contains(e.target)) {
        closeModelPicker();
      }
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.modelPickerWrap && el.modelPickerWrap.classList.contains('open')) {
      closeModelPicker();
      if (el.modelPickerBtn) el.modelPickerBtn.focus();
    }
  });

  if (el.model) {
    el.model.addEventListener('change', () => {
      state.model = el.model.value.trim();
      localStorage.setItem(LS.model, state.model);
      syncSend();
      syncModelCapabilities();
      if (!state.currentConv || !state.currentConv.messages || state.currentConv.messages.length === 0) {
        renderThread();
      }
    });
  }

  if (el.effort) {
    el.effort.addEventListener('change', () => {
      state.effort = el.effort.value;
      localStorage.setItem(LS.effort, state.effort);
    });
  }

  if (el.searchDepth) {
    el.searchDepth.addEventListener('change', () => {
      state.searchDepth = el.searchDepth.value;
      localStorage.setItem(LS.searchDepth, state.searchDepth);
      syncSettingsPicker(el.searchDepth);
    });
  }

  if (el.imageSize) {
    el.imageSize.value = state.imageSize;
    el.imageSize.addEventListener('change', () => {
      state.imageSize = el.imageSize.value;
      localStorage.setItem(LS.imageSize, state.imageSize);
    });
  }

  if (el.imageQuality) {
    el.imageQuality.value = state.imageQuality;
    el.imageQuality.addEventListener('change', () => {
      state.imageQuality = el.imageQuality.value;
      localStorage.setItem(LS.imageQuality, state.imageQuality);
    });
  }

  if (el.imageBackground) {
    el.imageBackground.value = state.imageBackground;
    el.imageBackground.addEventListener('change', () => {
      state.imageBackground = el.imageBackground.value;
      localStorage.setItem(LS.imageBackground, state.imageBackground);
    });
  }

  if (el.attachBtn && el.fileInput) {
    el.attachBtn.addEventListener('click', () => el.fileInput.click());
    el.fileInput.addEventListener('change', () => {
      handleIncomingFiles(el.fileInput.files);
      el.fileInput.value = '';
    });
  }

  // Fast Conversation Search Palette triggers
  if (el.sidebarSearchBtn) {
    el.sidebarSearchBtn.addEventListener('click', openSearchModal);
  }
  if (el.searchModalClose) {
    el.searchModalClose.addEventListener('click', closeSearchModal);
  }
  if (el.searchModalClear) {
    el.searchModalClear.addEventListener('click', () => {
      clearTimeout(searchDebounceTimer);
      if (el.searchModalInput) {
        el.searchModalInput.value = '';
        renderSearchResults('');
        el.searchModalInput.focus();
      }
    });
  }
  if (el.searchModalInput) {
    el.searchModalInput.addEventListener('compositionstart', () => {
      searchIsComposing = true;
    });
    el.searchModalInput.addEventListener('compositionend', () => {
      searchIsComposing = false;
      clearTimeout(searchDebounceTimer);
      renderSearchResults(el.searchModalInput.value);
    });
    el.searchModalInput.addEventListener('input', () => {
      if (searchIsComposing) return;
      const val = el.searchModalInput.value;
      clearTimeout(searchDebounceTimer);
      if (!val.trim()) {
        renderSearchResults('');
        return;
      }
      searchDebounceTimer = setTimeout(() => {
        renderSearchResults(el.searchModalInput.value);
      }, 50);
    });
    el.searchModalInput.addEventListener('keydown', (e) => {
      if (isImeComposing(e)) return;
      if (e.key === 'ArrowDown') {
        if (!searchRenderedItems.length) return;
        e.preventDefault();
        searchActiveIndex = (searchActiveIndex + 1) % searchRenderedItems.length;
        updateSearchActiveRow(true);
      } else if (e.key === 'ArrowUp') {
        if (!searchRenderedItems.length) return;
        e.preventDefault();
        searchActiveIndex = (searchActiveIndex - 1 + searchRenderedItems.length) % searchRenderedItems.length;
        updateSearchActiveRow(true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (searchDebounceTimer) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
          renderSearchResults(el.searchModalInput.value);
        }
        const picked = searchRenderedItems[searchActiveIndex];
        if (picked) {
          activateSearchResult(picked.convId, picked.matchedMsgIndex);
        }
      }
    });
  }
  if (el.searchModalResults) {
    el.searchModalResults.addEventListener('touchmove', () => {
      if (isMobileScreen() && el.searchModalInput && document.activeElement === el.searchModalInput) {
        el.searchModalInput.blur();
      }
    }, { passive: true });
  }

  // Close expanded mobile conversation action menus when tapping elsewhere
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('click', (e) => {
      const target = e && e.target;
      if (target && typeof target.closest === 'function' && target.closest('.conv.actions-open')) return;
      closeOpenConvActions();
    });
  }

  // Dedicated Plugins Page triggers
  if (el.pluginsBtn) el.pluginsBtn.addEventListener('click', () => {
    if (isMobileScreen()) closeSidebar();
    openPluginsPage();
  });
  if (el.pluginsBackBtn) el.pluginsBackBtn.addEventListener('click', closePluginsPage);
  if (el.pluginsSearchInput) {
    let pluginsSearchTimer = null;
    el.pluginsSearchInput.addEventListener('input', () => {
      clearTimeout(pluginsSearchTimer);
      const val = el.pluginsSearchInput.value;
      if (!val.trim()) {
        renderPluginsModalList('');
        return;
      }
      pluginsSearchTimer = setTimeout(() => renderPluginsModalList(el.pluginsSearchInput.value), 60);
    });
  }
  if (el.pluginsSearchClear) {
    el.pluginsSearchClear.addEventListener('click', () => {
      if (el.pluginsSearchInput) {
        el.pluginsSearchInput.value = '';
        renderPluginsModalList('');
        el.pluginsSearchInput.focus();
      }
    });
  }
  if (el.pluginsEnableAll) {
    el.pluginsEnableAll.addEventListener('click', () => {
      PluginRegistry.getAll().forEach((p) => {
        if (!p.disabled) PluginRegistry.toggle(p.id, true);
      });
      renderPluginsModalList();
    });
  }
  if (el.pluginsDisableAll) {
    el.pluginsDisableAll.addEventListener('click', () => {
      PluginRegistry.getAll().forEach((p) => PluginRegistry.toggle(p.id, false));
      renderPluginsModalList();
    });
  }

  // Settings Page triggers, tabs & actions
  if (el.settingsBtn) {
    el.settingsBtn.addEventListener('click', () => {
      if (state.activeView === 'settings') closeSettingsModal();
      else openSettingsModal();
    });
  }
  if (el.settingsClose) el.settingsClose.addEventListener('click', closeSettingsModal);
  const settingsNavBtns = Array.from(document.querySelectorAll('.settings-nav-btn'));
  const settingsTabPanels = Array.from(document.querySelectorAll('.settings-tab-panel'));
  const switchSettingsTab = (tabId) => {
    if (!tabId) return;
    closeAllSettingsPickers();
    settingsNavBtns.forEach((btn) => {
      const active = btn.getAttribute('data-settings-tab') === tabId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    });
    settingsTabPanels.forEach((panel) => {
      const active = panel.getAttribute('data-settings-panel') === tabId;
      panel.classList.toggle('hide', !active);
    });
    if (el.settingsModal) el.settingsModal.scrollTop = 0;
  };
  settingsNavBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      switchSettingsTab(btn.getAttribute('data-settings-tab'));
    });
    btn.addEventListener('keydown', (e) => {
      let nextIdx = -1;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % settingsNavBtns.length;
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + settingsNavBtns.length) % settingsNavBtns.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = settingsNavBtns.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        const target = settingsNavBtns[nextIdx];
        switchSettingsTab(target.getAttribute('data-settings-tab'));
        target.focus();
      }
    });
  });
  if (el.settingsSaveBtn) el.settingsSaveBtn.addEventListener('click', saveSettings);
  if (el.settingsClearBtn) {
    el.settingsClearBtn.addEventListener('click', async () => {
      if (el.settingsInstructions && el.settingsInstructions.value.trim()) {
        const accepted = await confirmDialog({
          title: t('settings.resetSettings'),
          message: t('settings.clearInstructionsConfirm'),
          danger: true,
        });
        if (!accepted) return;
      }
      if (el.settingsInstructions) {
        el.settingsInstructions.value = '';
        updateSettingsCharCount();
        el.settingsInstructions.focus();
      }
    });
  }
  if (el.settingsInstructions) {
    el.settingsInstructions.addEventListener('input', updateSettingsCharCount);
  }
  if (el.settingsTtsModel) {
    el.settingsTtsModel.addEventListener('change', (e) => {
      const isBrowser = e.target.value === 'browser';
      if (el.settingsTtsVoiceRow) {
        el.settingsTtsVoiceRow.style.display = isBrowser ? 'none' : 'flex';
      }
      if (!isBrowser) {
        syncSettingsTtsVoiceOptions(e.target.value);
      }
    });
  }

  // VAD Engine Controller & On-Demand Model Loader
  if (el.settingsVadEngine) {
    el.settingsVadEngine.addEventListener('change', (e) => {
      const selected = e.target.value;
      state.vadEngine = selected;
      localStorage.setItem(LS.vadEngine, selected);
      syncVadSettingsUI(selected);

      // Trigger on-demand loading when user selects the ONNX engine
      if (selected === 'silero-onnx' && !sileroVAD.isReady()) {
        syncVadSettingsUI(selected);
        sileroVAD.loadModel((prog) => {
          if (state.vadEngine === 'silero-onnx') {
            syncVadSettingsUI('silero-onnx');
          }
        }).then(() => {
          if (state.vadEngine === 'silero-onnx') {
            syncVadSettingsUI('silero-onnx');
            toast(state.lang === 'en' ? 'Silero ONNX neural VAD model is ready' : 'Silero ONNX 深度学习 VAD 模型已就绪', 'info');
          }
        }).catch((err) => {
          if (state.vadEngine === 'silero-onnx') {
            syncVadSettingsUI('silero-onnx');
            toast(state.lang === 'en' ? `Silero ONNX failed to load: ${err.message || err}` : `Silero ONNX 加载失败: ${err.message || err}`, 'error');
          }
        });
      }
    });
  }

  // Memory Manager triggers & actions
  if (el.settingsMemoryToggle) {
    el.settingsMemoryToggle.addEventListener('change', (e) => {
      state.memoryEnabled = e.target.checked;
      localStorage.setItem(LS.memoryEnabled, String(e.target.checked));
      toast(e.target.checked ? t('settings.memoryToggleToastOn') : t('settings.memoryToggleToastOff'), 'info');
    });
  }

  function handleManualAddMemory() {
    if (!el.settingsMemoryInput) return;
    const text = el.settingsMemoryInput.value.trim();
    if (!text) return;
    MemoryStore.add(text);
    el.settingsMemoryInput.value = '';
    renderMemoryManagerUI();
    toast(t('settings.memoryAdded'), 'info');
  }

  if (el.settingsMemoryAddBtn) {
    el.settingsMemoryAddBtn.addEventListener('click', handleManualAddMemory);
  }
  if (el.settingsMemoryInput) {
    el.settingsMemoryInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (isImeComposing(e)) return;
        e.preventDefault();
        handleManualAddMemory();
      }
    });
  }

  if (el.settingsMemoryClearBtn) {
    el.settingsMemoryClearBtn.addEventListener('click', async () => {
      const count = MemoryStore.getAll().length;
      if (count === 0) return;
      const accepted = await confirmDialog({
        title: t('common.confirm'),
        message: t('settings.memoryClearConfirm', { count }),
        danger: true,
      });
      if (accepted) {
        MemoryStore.clear();
        renderMemoryManagerUI();
        toast(t('settings.memoryCleared'), 'info');
      }
    });
  }

  // Cross-component live memory event listener
  window.addEventListener('zm:memory-updated', () => {
    renderMemoryManagerUI();
  });

  // Language Pills in Settings Modal & Gate
  if (el.langPillZh) el.langPillZh.addEventListener('click', () => setLanguage('zh'));
  if (el.langPillEn) el.langPillEn.addEventListener('click', () => setLanguage('en'));
  if (el.gateLangZh) el.gateLangZh.addEventListener('click', () => setLanguage('zh'));
  if (el.gateLangEn) el.gateLangEn.addEventListener('click', () => setLanguage('en'));

  // Theme Pills in Settings Modal
  if (el.themePillDark) el.themePillDark.addEventListener('click', () => applyTheme('dark'));
  if (el.themePillLight) el.themePillLight.addEventListener('click', () => applyTheme('light'));
  if (el.themePillAuto) el.themePillAuto.addEventListener('click', () => applyTheme('auto'));

  // Prompt Preset Chips in Settings Modal
  document.querySelectorAll('.prompt-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const presetKey = chip.getAttribute('data-preset');
      let promptText = '';
      if (presetKey === 'engineer') promptText = t('settings.presetEngineerPrompt');
      else if (presetKey === 'scholar') promptText = t('settings.presetScholarPrompt');
      else if (presetKey === 'minimal') promptText = t('settings.presetMinimalPrompt');
      else if (presetKey === 'translator') promptText = t('settings.presetTranslatorPrompt');
      else promptText = chip.getAttribute('data-prompt') || '';

      if (el.settingsInstructions) {
        el.settingsInstructions.value = promptText;
        updateSettingsCharCount();
        if (el.settingsInstructionsToggle) el.settingsInstructionsToggle.checked = true;
        el.settingsInstructions.focus();
      }
    });
  });

  // Hot zero-reload language change listener
  window.addEventListener('languagechange', () => {
    syncLangPillsUI();
    syncPluginsUI();
    renderPluginsModalList();
    renderConvList();
    renderMemoryManagerUI();
    updateSettingsCharCount();
    updateSidebarFooter();
    renderThread();
    if (state.rawModelList && state.rawModelList.length) {
      fillModels(state.rawModelList);
    } else {
      syncModelPickerUI();
    }
    syncModelCapabilities();
    syncSettingsTtsVoiceOptions(state.ttsModel || 'browser', state.ttsVoice);
    if (el.searchModal && el.searchModal.open) {
      renderSearchResults(el.searchModalInput ? el.searchModalInput.value : '');
    }
  });

  // Lightbox close listeners
  if (el.lightboxClose) el.lightboxClose.addEventListener('click', closeLightbox);
  if (el.lightbox) {
    el.lightbox.addEventListener('click', (e) => {
      if (e.target === el.lightbox || e.target === el.lightboxClose) closeLightbox();
    });
  }
  window.addEventListener('keydown', (e) => {
    const isMod = e.metaKey || e.ctrlKey;
    const isGated = document.body.classList.contains('is-gated');
    if (isMod && !isGated && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (el.searchModal && el.searchModal.open) closeSearchModal();
      else openSearchModal();
      return;
    }
    if (isMod && !isGated && !e.altKey && e.shiftKey && (e.key === 'o' || e.key === 'O')) {
      e.preventDefault();
      createNewConversation();
      if (isMobileScreen()) closeSidebar();
      return;
    }
    if (e.key === 'Escape') {
      const openDialog = document.querySelector('dialog[open]');
      if (openDialog) {
        if (typeof openDialog.showModal !== 'function') {
          if (el.lightbox && el.lightbox.open) closeLightbox();
          else if (el.searchModal && el.searchModal.open) closeSearchModal();
        }
        return;
      }
      if (isMobileScreen() && el.sidebar && el.sidebar.classList.contains('open')) {
        closeSidebar({ restoreFocus: true });
      } else if (state.activeView === 'settings') {
        if (document.querySelector('.settings-picker-panel.open')) return;
        closeSettingsModal();
      } else if (state.activeView === 'plugins') {
        closePluginsPage();
      }
    }
  });

  // Clipboard paste listener
  window.addEventListener('paste', (e) => {
    if (!e.clipboardData || !e.clipboardData.items) return;
    const items = e.clipboardData.items;
    const pastedFiles = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === 'file') {
        const blob = items[i].getAsFile();
        if (blob) pastedFiles.push(blob);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      handleIncomingFiles(pastedFiles);
    }
  });

  // Drag & drop file overlay
  let dragCounter = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    if (el.dropOverlay) el.dropOverlay.classList.add('active');
  });

  window.addEventListener('dragover', (e) => e.preventDefault());

  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      if (el.dropOverlay) el.dropOverlay.classList.remove('active');
    }
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    if (el.dropOverlay) el.dropOverlay.classList.remove('active');
    if (e.dataTransfer && e.dataTransfer.files) {
      handleIncomingFiles(e.dataTransfer.files);
    }
  });

  // Gate form (semantic <form> handles native Enter submission & IME safety cleanly)
  const gateForm = document.getElementById('gate-form');
  if (gateForm) {
    gateForm.addEventListener('submit', (e) => {
      e.preventDefault();
      submitGate();
    });
  } else {
    if (el.gateGo) el.gateGo.addEventListener('click', submitGate);
    if (el.gateInput) {
      el.gateInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          if (isImeComposing(e)) return;
          e.preventDefault();
          submitGate();
        }
      });
    }
  }

  // Handle direct cross-window postMessage import from opened snapshot
  window.addEventListener('message', (e) => {
    if (e.origin !== window.location.origin) return;
    if (e.data && e.data.type === 'ZENCHAT_SNAPSHOT_IMPORT' && e.data.rawJson) {
      try {
        if (e.source && typeof e.source.postMessage === 'function') {
          e.source.postMessage({ type: 'ZENCHAT_IMPORT_ACK' }, window.location.origin);
        }
      } catch (_) {}
      importConversationFromJson(e.data.rawJson);
    }
  });
}

/* ---------- Bootstrap Application Lifecycle ---------- */
export async function initApp() {
  initI18n();
  syncLangPillsUI();

  document.querySelectorAll('.app-version-badge').forEach((badge) => {
    badge.textContent = 'v' + APP_VERSION;
  });

  initTheme(toast);
  initEventListeners();
  initSidebarResizer();
  initVersionChecker(toast);

  import('./share.js').then(({ initShareEngine }) => {
    initShareEngine();
  }).catch((err) => {
    console.warn('[Share] Engine initialization notice:', err);
  });

  if (el.model) el.model.value = state.model;
  if (el.effort) el.effort.value = state.effort;
  if (el.searchDepth) el.searchDepth.value = state.searchDepth;
  if (el.imageSize) el.imageSize.value = state.imageSize;
  if (el.imageQuality) el.imageQuality.value = state.imageQuality;
  if (el.imageBackground) el.imageBackground.value = state.imageBackground;

  initParamPickers();
  initSettingsPickers();

  initVoiceDictation({ toast, autoGrow, syncSend, onSend: send });
  autoGrow();

  const savedToken = state.token || (typeof localStorage !== 'undefined' ? localStorage.getItem(LS.token) : '');
  if (savedToken) {
    // 门禁前置验证：在未确认凭据有效前，彻底隐藏工作台与历史对话，杜绝任何内容泄漏
    showGate('', true);
    if (el.gateInput) el.gateInput.value = savedToken;

    try {
      const res = await fetch('/api/models', { headers: { 'X-Access-Token': savedToken } });
      if (res.status === 401) throw new Error(t('errors.unauthorized') || (state.lang === 'en' ? 'Access token has expired or is unauthorized. Please re-enter.' : '访问口令已失效或未授权，请重新输入'));
      if (!res.ok) throw new Error(state.lang === 'en' ? `Server verification error (HTTP ${res.status})` : `服务端验证异常 (HTTP ${res.status})`);
      const data = await res.json();
      const modelsList = (data && data.data) || [];

      state.token = savedToken;
      localStorage.setItem(LS.token, savedToken);
      localStorage.setItem(LS.gated, '1');

      await unlockAndHydrateWorkspace(modelsList);
    } catch (err) {
      // 凭据无效或已失效：彻底清除无效凭据并停留在门禁主屏，严禁展示工作台
      state.token = '';
      localStorage.removeItem(LS.token);
      localStorage.removeItem(LS.gated);
      showGate(err.message || String(err));
    }
  } else {
    // 首次访问或已登出：前置拦截，工作台保持绝对隔离隐藏
    showGate('');
  }
}

// Kickstart
initApp();

// js/state.js
// Centralized state, DOM element selectors, LocalStorage keys, and core utilities.

export const APP_VERSION = '2.42.8';
export const DEFAULT_ASR_MODEL = 'qwen/qwen-audio-3.1-asr-flash';

export const LS = {
  cur: 'zm.current',
  model: 'zm.model',
  token: 'zm.token',
  gated: 'zm.gated',
  effort: 'zm.effort',
  searchDepth: 'zm.searchDepth',
  activePlugins: 'zm.plugins.active',
  theme: 'zm.theme',
  themeMode: 'zm.theme.mode',
  instructions: 'zm.instructions',
  instructionsEnabled: 'zm.instructions.enabled',
  memoryList: 'zm.memory.list',
  memoryEnabled: 'zm.memory.enabled',
  sidebarWidth: 'zm.sidebar.width',
  sidebarPinnedCollapsed: 'zm.sidebar.pinnedCollapsed',
  sidebarRecentsCollapsed: 'zm.sidebar.recentsCollapsed',
  imageSize: 'zm.image.size',
  imageQuality: 'zm.image.quality',
  imageBackground: 'zm.image.background',
  updateSnoozedUntil: 'zm.update.snoozed_until',
  asrModel: 'zm.asr.model',
  vadEngine: 'zm.vad.engine',
  ttsModel: 'zm.tts.model',
  ttsVoice: 'zm.tts.voice',
  lang: 'zm.lang',
  shareTtl: 'zm.share.ttl_days',
  shareHistory: 'zm.share.history',
};

const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const getStorageItem = (key) => (typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null);
const initialEffort = getStorageItem(LS.effort) || '';

export const el = {
  sidebar: $('sidebar'),
  sidebarResizer: $('sidebar-resizer'),
  sidebarBackdrop: $('sidebar-backdrop'),
  sidebarSearchBtn: $('sidebar-search-btn'),
  sidebarToggle: $('sidebar-toggle'),
  burger: $('burger'),
  newChat: $('new-chat'),
  convList: $('conv-list'),
  sidebarFooterText: $('sidebar-footer-text'),

  searchModal: $('search-modal'),
  searchModalInput: $('search-modal-input'),
  searchModalClear: $('search-modal-clear'),
  searchModalClose: $('search-modal-close'),
  searchModalResults: $('search-modal-results'),
  searchModalFooter: $('search-modal-footer'),

  model: $('model'),
  modelPickerWrap: $('model-picker-wrap'),
  modelPickerBtn: $('model-picker-btn'),
  modelPickerLabel: $('model-picker-label'),
  modelPickerBackdrop: $('model-picker-backdrop'),
  modelPickerPanel: $('model-picker-panel'),
  modelPickerClose: $('model-picker-close'),
  modelSearchInput: $('model-search-input'),
  modelSearchClear: $('model-search-clear'),
  modelPickerList: $('model-picker-list'),

  chatParamsGroup: $('chat-params-group'),
  effort: $('effort'),
  searchDepth: $('search-depth'),

  imageParamsGroup: $('image-params-group'),
  imageSize: $('image-size'),
  imageQuality: $('image-quality'),
  imageBackground: $('image-bg'),

  settingsBtn: $('settings-btn'),
  logout: $('logout'),

  thread: $('thread'),
  threadInner: $('thread-inner'),
  scrollToBottomBtn: $('scroll-to-bottom-btn'),

  input: $('input'),
  send: $('send'),
  stop: $('stop'),

  attachBtn: $('attach-btn'),
  pluginsBtn: $('plugins-btn'),
  pluginsBadge: $('plugins-badge'),
  voiceBtn: $('voice-btn'),
  voiceDictationBar: $('voice-dictation-bar'),
  voiceCancelBtn: $('voice-cancel-btn'),
  voiceStopBtn: $('voice-stop-btn'),
  voiceSendBtn: $('voice-send-btn'),
  voiceWaveCanvas: $('voice-wave-canvas'),
  voiceCountdown: $('voice-countdown'),
  voiceTranscribingLabel: $('voice-transcribing-label'),
  fileInput: $('file-input'),
  attachmentsTray: $('composer-attachments'),
  dropOverlay: $('drop-overlay'),

  main: $('main'),
  pluginsView: $('plugins-view'),
  pluginsBackBtn: $('plugins-back-btn'),
  pluginsSearchInput: $('plugins-search-input'),
  pluginsSearchClear: $('plugins-search-clear'),
  pluginsImgNotice: $('plugins-img-notice'),
  pluginsList: $('plugins-list'),
  pluginsEnableAll: $('plugins-enable-all'),
  pluginsDisableAll: $('plugins-disable-all'),

  settingsModal: $('settings-modal'),
  settingsClose: $('settings-close'),
  settingsInstructions: $('settings-instructions'),
  settingsInstructionsToggle: $('settings-instructions-toggle'),
  settingsCharCount: $('settings-char-count'),
  settingsSaveBtn: $('settings-save-btn'),
  settingsClearBtn: $('settings-clear-btn'),
  settingsMemoryToggle: $('settings-memory-toggle'),
  settingsMemoryList: $('settings-memory-list'),
  settingsMemoryInput: $('settings-memory-input'),
  settingsMemoryAddBtn: $('settings-memory-add-btn'),
  settingsMemoryClearBtn: $('settings-memory-clear-btn'),
  settingsMemoryCount: $('settings-memory-count'),
  settingsCheckUpdateBtn: $('settings-check-update-btn'),
  settingsUpdateStatus: $('settings-update-status'),
  settingsAsrModel: $('settings-asr-model'),
  settingsVadEngine: $('settings-vad-engine'),
  settingsVadBadge: $('settings-vad-badge'),
  settingsVadStatusText: $('settings-vad-status-text'),
  settingsTtsModel: $('settings-tts-model'),
  settingsTtsVoice: $('settings-tts-voice'),
  settingsTtsVoiceRow: $('settings-tts-voice-row'),
  themePillDark: $('theme-pill-dark'),
  themePillLight: $('theme-pill-light'),
  themePillAuto: $('theme-pill-auto'),
  langPillZh: $('lang-pill-zh'),
  langPillEn: $('lang-pill-en'),

  lightbox: $('lightbox'),
  lightboxImg: $('lightbox-img'),
  lightboxClose: $('lightbox-close'),

  confirmDialog: $('confirm-dialog'),
  confirmDialogTitle: $('confirm-dialog-title'),
  confirmDialogMessage: $('confirm-dialog-message'),
  confirmDialogCancel: $('confirm-dialog-cancel'),
  confirmDialogConfirm: $('confirm-dialog-confirm'),

  gate: $('gate'),
  gateInput: $('gate-input'),
  gateGo: $('gate-go'),
  gateErr: $('gate-err'),
  gateLangZh: $('gate-lang-zh'),
  gateLangEn: $('gate-lang-en'),

  updateBanner: $('update-banner'),
  updateText: $('update-text'),
  updateReload: $('update-reload-btn'),
  updateLater: $('update-later-btn'),
  updateClose: $('update-close-btn'),

  toast: $('toast'),
  settingsShareTtl: $('settings-share-ttl'),
};

export const state = {
  token: getStorageItem(LS.token) || '',
  model: getStorageItem(LS.model) || '',
  shareTtlDays: parseInt(getStorageItem(LS.shareTtl), 10) || 7,
  theme: getStorageItem(LS.theme) || 'dark',
  themeMode: getStorageItem(LS.themeMode) || (getStorageItem(LS.theme) ? getStorageItem(LS.theme) : 'auto'),
  instructions: getStorageItem(LS.instructions) || '',
  instructionsEnabled: getStorageItem(LS.instructionsEnabled) !== 'false',
  memoryEnabled: getStorageItem(LS.memoryEnabled) !== 'false',
  memories: [],
  conversations: [],
  currentId: getStorageItem(LS.cur) || null,
  currentConv: null,
  effort: initialEffort === 'medium' ? '' : initialEffort,
  searchDepth: getStorageItem(LS.searchDepth) || 'standard',
  asrModel: getStorageItem(LS.asrModel) || DEFAULT_ASR_MODEL,
  vadEngine: getStorageItem(LS.vadEngine) || 'energy',
  ttsModel: getStorageItem(LS.ttsModel) || 'browser',
  ttsVoice: getStorageItem(LS.ttsVoice) || 'Kore',
  lang: getStorageItem('zm.lang') || (typeof navigator !== 'undefined' && navigator.language && navigator.language.startsWith('zh') ? 'zh' : 'en'),
  imageSize: getStorageItem(LS.imageSize) || 'auto',
  imageQuality: getStorageItem(LS.imageQuality) || 'auto',
  imageBackground: getStorageItem(LS.imageBackground) || 'auto',
  isImageMode: false,
  rawModelList: [],
  modelMeta: {},
  pendingAttachments: [],
  activeSessions: new Map(),
  unreadDoneIds: new Set(),
  drafts: new Map(),
  activeView: 'chat',
  userScrolledUp: false,
  sidebarSections: {
    pinnedCollapsed: getStorageItem(LS.sidebarPinnedCollapsed) === '1',
    recentsCollapsed: getStorageItem(LS.sidebarRecentsCollapsed) === '1',
  },
};

export function getActiveSession(convId = state.currentId) {
  return convId ? (state.activeSessions.get(convId) || null) : null;
}

export function isConvBusy(convId) {
  return Boolean(convId && state.activeSessions.has(convId));
}

export function isCurrentConvBusy() {
  return isConvBusy(state.currentId);
}

export function hasAnyActiveSession() {
  return state.activeSessions.size > 0;
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

export function getSearchCountByDepth(depth) {
  switch (depth) {
    case 'quick': return 3;
    case 'deep': return 10;
    case 'pro': return 20;
    case 'standard':
    default: return 5;
  }
}

export function calculateSessionTokens(conv) {
  if (!conv || !conv.messages) return 0;
  return conv.messages.reduce((sum, m) => sum + ((m.usage && m.usage.total_tokens) || 0), 0);
}

export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSafeUrl(url, { allowDataImage = false } = {}) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (allowDataImage && /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

export function isImeComposing(e) {
  return Boolean(e && (e.isComposing || e.keyCode === 229));
}

export function hasImageGen(m) {
  if (!m) return false;
  if (Array.isArray(m.output_modalities) && m.output_modalities.includes('image')) return true;
  if (Array.isArray(m.outputModalities) && m.outputModalities.includes('image')) return true;
  if (m.capabilities && (m.capabilities.image_generation || m.capabilities.image_output)) return true;
  const id = (m.id || m.name || '').toLowerCase();
  return /dall-e|imagen|stable-diffusion|flux|midjourney|recraft|gpt-image|kling|seedream|hy-image|glm-image|agnes-image|-image\b|image-|\/image\b/i.test(id);
}

export function isFree(m) {
  if (!m) return false;
  const id = (m.id || m.name || '').toLowerCase();
  const name = (m.display_name || m.displayName || '').toLowerCase();
  if (id.includes(':free') || id.includes('-free') || id.includes('/free') || name.includes('(free)') || name.includes(' free')) {
    return true;
  }
  const p = m.pricings || {};
  function zero(arr) {
    if (!arr || !arr.length) return false;
    for (let i = 0; i < arr.length; i++) {
      const val = arr[i].value !== undefined ? arr[i].value : arr[i].price;
      if (Number(val) !== 0) return false;
    }
    return true;
  }
  return zero(p.prompt) && zero(p.completion);
}

export function hasReasoning(m) {
  if (!m) return false;
  if (m.capabilities && typeof m.capabilities.reasoning === 'boolean') {
    return m.capabilities.reasoning;
  }
  if (m.thinking !== undefined) {
    return !!m.thinking;
  }
  const id = (m.id || m.name || '').toLowerCase();
  if (/non-reasoning|no-reasoning|non-reason|no-thinking/i.test(id)) return false;
  return /r1\b|reason|reasoning|thinking|qwq|o1\b|o3\b|o4\b/i.test(id);
}

// js/theme.js
// Dark mode, Anthropic Claude paper light mode, and System Auto mode with live preference detection.

import { el, state, LS } from './state.js';

export function getSystemTheme() {
  return (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
}

export function syncThemePillsUI(mode) {
  const sysTheme = getSystemTheme();
  const isEn = state.lang === 'en';
  const pills = [
    { el: el.themePillDark || document.getElementById('theme-pill-dark'), mode: 'dark' },
    { el: el.themePillLight || document.getElementById('theme-pill-light'), mode: 'light' },
    { el: el.themePillAuto || document.getElementById('theme-pill-auto'), mode: 'auto' },
  ];

  pills.forEach(({ el: pill, mode: m }) => {
    if (!pill) return;
    const isActive = m === mode;
    pill.classList.toggle('active', isActive);
    pill.setAttribute('aria-pressed', String(isActive));
    if (m === 'auto') {
      const span = pill.querySelector('span');
      if (span) {
        const curLabel = isEn
          ? (sysTheme === 'light' ? 'Light' : 'Dark')
          : (sysTheme === 'light' ? '浅色' : '深色');
        span.textContent = isEn ? `System (${curLabel})` : `跟随系统 (${curLabel})`;
      }
    }
  });
}

function syncColorSchemeMeta(validMode) {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.content = (validMode === 'light' || validMode === 'dark') ? validMode : 'light dark';
  }
}

export function applyTheme(mode) {
  const validMode = (mode === 'light' || mode === 'dark' || mode === 'auto') ? mode : 'auto';
  const effectiveTheme = (validMode === 'auto') ? getSystemTheme() : validMode;
  const isLight = effectiveTheme === 'light';

  syncColorSchemeMeta(validMode);
  if (isLight) {
    document.documentElement.setAttribute('data-theme', 'light');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }

  state.themeMode = validMode;
  state.theme = effectiveTheme;
  try {
    localStorage.setItem(LS.themeMode, validMode);
    localStorage.setItem(LS.theme, effectiveTheme);
  } catch (_) {}

  syncThemePillsUI(validMode);
}

export function initTheme(onToast) {
  let savedMode = localStorage.getItem(LS.themeMode);
  if (!savedMode) {
    const legacyTheme = localStorage.getItem(LS.theme);
    savedMode = legacyTheme ? legacyTheme : 'auto';
  }

  applyTheme(savedMode);

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (state.themeMode === 'auto') {
        applyTheme('auto');
      } else {
        syncThemePillsUI(state.themeMode);
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === LS.themeMode && e.newValue) {
      applyTheme(e.newValue);
    }
  });

  window.addEventListener('languagechange', () => {
    syncThemePillsUI(state.themeMode);
  });
}


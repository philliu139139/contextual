import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';
import {
  DEFAULT_SETTINGS,
  getSettings,
  isSiteEnabledForUrl,
  onSettingsChanged,
  type UserSettings
} from '../core/settings';
import { speakText } from '../core/tts';
import { selectProvider } from '../core/tts/registry';
import { resolveUiLanguage, t } from '../core/i18n';
import { createSubtitleController, type SubtitleController } from './subtitles/controller';
import { subtitleAdapters } from './subtitles';

console.log('zh-ext content script loaded.');

let settingsCache: UserSettings = { ...DEFAULT_SETTINGS };
let settingsReady = false;
let currentLookup: LookupDisplay | null = null;
let renderToken = 0;
let ttsAvailable: boolean | null = null;
let subtitleController: SubtitleController | null = null;

interface LookupDisplay {
  primary: { s: string; t: string; p: string; d: string[] };
  match: { word: string; length: number };
  textInfo: { text: string; node: Node; offset: number };
  clientX: number;
  clientY: number;
  source?: 'page' | 'subtitle';
}

// Create Shadow DOM popup container
const host = document.createElement('div');
host.id = 'zh-ext-host';
host.style.position = 'absolute';
host.style.zIndex = '2147483647';
host.style.pointerEvents = 'none';
document.body.appendChild(host);

const shadow = host.attachShadow({ mode: 'open' });
const popupEl = document.createElement('div');
popupEl.id = 'zh-ext-popup';
popupEl.style.display = 'none';
popupEl.style.pointerEvents = 'auto';
popupEl.style.position = 'fixed';
popupEl.style.background = '#FBF9F5';
popupEl.style.color = '#242321';
popupEl.style.border = '1px solid #D5CFC5';
popupEl.style.borderRadius = '8px';
popupEl.style.padding = '12px';
popupEl.style.width = '340px';
popupEl.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
popupEl.style.fontFamily = 'system-ui, sans-serif';
popupEl.style.fontSize = '14px';
popupEl.style.zIndex = '2147483647';

shadow.appendChild(popupEl);

let hoverTimer: ReturnType<typeof setTimeout> | null = null;
let currentHighlightedWord: HTMLElement | null = null;

function isCurrentSiteActive(): boolean {
  return settingsReady && isSiteEnabledForUrl(settingsCache, window.location.href);
}

function hidePopup() {
  if (hoverTimer) clearTimeout(hoverTimer);
  hoverTimer = null;
  renderToken += 1;
  currentLookup = null;
  popupEl.style.display = 'none';
  if (currentHighlightedWord) {
    currentHighlightedWord.style.background = '';
    currentHighlightedWord = null;
  }
}

function isPopupEvent(event: MouseEvent): boolean {
  const target = event.target;
  return target instanceof Node && (target === host || host.contains(target));
}

function applySettings(nextSettings: UserSettings) {
  settingsCache = nextSettings;
  settingsReady = true;
  if (!isCurrentSiteActive()) {
    hidePopup();
    subtitleController?.hide();
  } else if (currentLookup && popupEl.style.display !== 'none') {
    renderLookup(currentLookup);
  }
}

void getSettings().then(applySettings);
onSettingsChanged(applySettings);

subtitleController = createSubtitleController({
  adapters: subtitleAdapters,
  isEnabled: () =>
    isCurrentSiteActive() && settingsCache.subtitleLookupEnabled,
  shouldPause: () => settingsCache.subtitlePauseOnHover,
  isPopupTarget: isPopupEvent,
  onShow: (hit, clientX, clientY) => {
    lookupAndShow(
      { text: hit.node.nodeValue ?? '', node: hit.node, offset: hit.offset },
      clientX,
      clientY,
      'subtitle'
    );
  },
  onLeave: () => {
    hidePopup();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    hidePopup();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'GET_PAGE_INFO') return false;
  sendResponse({
    ok: true,
    url: window.location.href,
    title: document.title
  });
  return false;
});

document.addEventListener('mouseover', (e) => {
  if (!isCurrentSiteActive() || settingsCache.triggerMode !== 'hover') return;
  const target = e.target as HTMLElement;
  if (!target || target.shadowRoot || target.closest('#zh-ext-host')) return;

  const textNode = getChineseTextAtEvent(e);
  if (!textNode) return;

  if (hoverTimer) clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    lookupAndShow(textNode, e.clientX, e.clientY);
    hoverTimer = null;
  }, settingsCache.hoverDelay);
});

document.addEventListener('mouseout', (e) => {
  if (settingsCache.triggerMode === 'hover') {
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = null;
  }
});

document.addEventListener('click', (e) => {
  if (!isCurrentSiteActive() || settingsCache.triggerMode !== 'click') return;
  const target = e.target as HTMLElement;
  if (!target || target.shadowRoot || target.closest('#zh-ext-host')) return;

  const textNode = getChineseTextAtEvent(e);
  if (textNode) {
    lookupAndShow(textNode, e.clientX, e.clientY);
  } else {
    hidePopup();
  }
});

function getChineseTextAtEvent(e: MouseEvent): { text: string; node: Node; offset: number } | null {
  let range: Range | null = null;
  if (document.caretRangeFromPoint) {
    range = document.caretRangeFromPoint(e.clientX, e.clientY);
  } else if ((document as any).caretPositionFromPoint) {
    const pos = (document as any).caretPositionFromPoint(e.clientX, e.clientY);
    if (pos) {
      range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
    }
  }

  let node = range?.startContainer;
  let offset = range?.startOffset ?? 0;
  if (!node || node.nodeType !== Node.TEXT_NODE) {
    const fallback = getTextFromTextLayer(e.clientX, e.clientY);
    if (!fallback) return null;
    node = fallback.node;
    offset = fallback.offset;
  }
  const text = node.nodeValue ?? '';

  // Check if character around offset is Chinese
  if (offset < text.length && /[\u4e00-\u9fa5]/.test(text[offset])) {
    return { text, node, offset };
  }
  if (offset > 0 && /[\u4e00-\u9fa5]/.test(text[offset - 1])) {
    return { text, node, offset: offset - 1 };
  }
  return null;
}

function getTextFromTextLayer(clientX: number, clientY: number): { node: Node; offset: number } | null {
  const spans = document.querySelectorAll<HTMLElement>('.textLayer span');
  for (const span of spans) {
    const textNode = span.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
    const text = textNode.nodeValue ?? '';
    if (!text) continue;
    for (let offset = 0; offset < text.length; offset += 1) {
      if (!/[\u4e00-\u9fa5]/.test(text[offset])) continue;
      const range = document.createRange();
      range.setStart(textNode, offset);
      range.setEnd(textNode, offset + 1);
      const rect = range.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return { node: textNode, offset };
      }
    }
  }
  return null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sendRuntimeMessage<T>(message: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (response?.error) {
        reject(new Error(response.error));
        return;
      }
      resolve(response as T);
    });
  });
}

function findContextSentence(textInfo: { text: string; node: Node; offset: number }): string {
  const text = textInfo.text;
  const boundaries = new Set(['。', '！', '？', '.', '!', '?', '\n']);
  let start = textInfo.offset;
  let end = textInfo.offset;

  while (start > 0 && !boundaries.has(text[start - 1])) start -= 1;
  while (end < text.length && !boundaries.has(text[end])) end += 1;
  if (end < text.length && text[end] !== '\n') end += 1;

  return text.slice(start, end).trim().slice(0, 120);
}

async function refreshCollectedState(
  primary: LookupDisplay['primary'],
  button: HTMLButtonElement,
  lang: UserSettings['uiLang'],
  token: number
): Promise<void> {
  try {
    const result = await sendRuntimeMessage<{ exists: boolean }>({
      type: 'WORDBOOK_HAS',
      payload: { simplified: primary.s, pinyin: primary.p }
    });
    if (token !== renderToken || !button.isConnected) return;
    if (result.exists) {
      button.textContent = `★ ${t('wordbookSaved', lang)}`;
      button.setAttribute('aria-label', t('wordbookSaved', lang));
      button.disabled = true;
    }
  } catch {
    // Lookup should remain usable if the background repository is temporarily unavailable.
  }
}

function renderLookup(display: LookupDisplay): void {
  const { primary } = display;
  const lang = resolveUiLanguage(settingsCache.uiLang);
  const token = ++renderToken;

  let phoneticStr = primary.p;
  if (settingsCache.phoneticType === 'pinyin') {
    phoneticStr = pinyinToToneMarks(primary.p);
  } else if (settingsCache.phoneticType === 'zhuyin') {
    phoneticStr = pinyinToZhuyin(primary.p);
  } else {
    phoneticStr = '';
  }

  const displayWord = settingsCache.displayMode === 'traditional' ? primary.t : primary.s;
  const defs = primary.d.slice(0, 3).join('; ');
  const addLabel = t('wordbookAdd', lang);
  const sidebarLabel = t('openInSidebar', lang);
  const ttsUnavailable = ttsAvailable === false;

  popupEl.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
      <span style="font-size: 18px; font-weight: bold; color: #3F6257;">${escapeHtml(displayWord)}</span>
      <div>
        <button id="wordbookBtn" style="background: transparent; color: #3F6257; border: 1px solid #3F6257; padding: 2px 7px; border-radius: 4px; cursor: pointer; font-size: 12px;" aria-label="${escapeHtml(addLabel)}">☆ ${escapeHtml(addLabel)}</button>
        <button id="sidebarBtn" style="background: transparent; color: #3F6257; border: 1px solid #3F6257; padding: 2px 7px; border-radius: 4px; cursor: pointer; font-size: 12px;" aria-label="${escapeHtml(sidebarLabel)}">${escapeHtml(sidebarLabel)}</button>
        <button id="ttsBtn" style="background: #3F6257; color: white; border: none; padding: 2px 6px; border-radius: 4px; cursor: pointer; font-size: 12px;" aria-label="${escapeHtml(t('ttsSpeak', lang))}" ${ttsUnavailable ? 'disabled' : ''}>🔊</button>
        <button id="closeBtn" style="background: transparent; border: none; cursor: pointer; font-size: 14px; margin-left: 4px;" aria-label="${escapeHtml(t('close', lang))}">✕</button>
      </div>
    </div>
    ${phoneticStr ? `<div style="font-size: 13px; color: #5C5852; margin-bottom: 4px;">${escapeHtml(phoneticStr)}</div>` : ''}
    <div style="font-size: 14px; color: #242321; line-height: 1.4;">${escapeHtml(defs)}</div>
    ${ttsUnavailable ? `<div style="font-size: 12px; color: #8A4B3F; margin-top: 6px;">${escapeHtml(t('ttsUnavailable', lang))}</div>` : ''}
  `;

  popupEl.querySelector('#closeBtn')?.addEventListener('click', () => {
    hidePopup();
  });

  const ttsButton = popupEl.querySelector<HTMLButtonElement>('#ttsBtn');
  ttsButton?.addEventListener('click', () => {
    void speakText(displayWord);
  });

  const wordbookButton = popupEl.querySelector<HTMLButtonElement>('#wordbookBtn');
  wordbookButton?.addEventListener('click', () => {
    void addToWordbook(display, wordbookButton, lang);
  });
  if (wordbookButton) {
    void refreshCollectedState(primary, wordbookButton, lang, token);
  }

  popupEl.querySelector('#sidebarBtn')?.addEventListener('click', () => {
    void openInSidebar(displayWord, lang);
  });

  const left = Math.min(window.innerWidth - 360, Math.max(10, display.clientX + 10));
  const top = Math.min(window.innerHeight - 200, Math.max(10, display.clientY + 15));
  popupEl.style.left = `${left}px`;
  popupEl.style.top = `${top}px`;
  popupEl.style.display = 'block';
  if (display.source === 'subtitle') {
    popupEl.style.top = `${Math.max(10, display.clientY - popupEl.offsetHeight - 12)}px`;
  }
}

async function openInSidebar(word: string, lang: UserSettings['uiLang']): Promise<void> {
  const button = popupEl.querySelector<HTMLButtonElement>('#sidebarBtn');
  if (button) button.disabled = true;
  try {
    await sendRuntimeMessage({ type: 'FOCUS_WORD', word });
    await sendRuntimeMessage({ type: 'OPEN_SIDE_PANEL' });
  } catch {
    if (button) {
      button.disabled = false;
      button.textContent = t('openInSidebarFailed', lang);
    }
  }
}

async function addToWordbook(
  display: LookupDisplay,
  button: HTMLButtonElement,
  lang: UserSettings['uiLang']
): Promise<void> {
  const { primary, textInfo } = display;
  const pdfSourceUrl = document.documentElement.dataset.pdfSourceUrl;
  const pdfSourceTitle = document.documentElement.dataset.pdfSourceTitle;
  button.disabled = true;
  try {
    await sendRuntimeMessage({
      type: 'WORDBOOK_ADD',
      payload: {
        simplified: primary.s,
        traditional: primary.t,
        pinyin: primary.p,
        definitions: primary.d,
        sourceUrl: pdfSourceUrl || window.location.href,
        sourceTitle: pdfSourceTitle || document.title,
        contextSentence: findContextSentence(textInfo)
      }
    });
    button.textContent = `★ ${t('wordbookSaved', lang)}`;
    button.setAttribute('aria-label', t('wordbookSaved', lang));
  } catch {
    button.disabled = false;
    button.textContent = `☆ ${t('wordbookAddFailed', lang)}`;
  }
}

function lookupAndShow(
  textInfo: { text: string; node: Node; offset: number },
  clientX: number,
  clientY: number,
  source: 'page' | 'subtitle' = 'page'
) {
  if (!isCurrentSiteActive()) return;
  const subText = textInfo.text.slice(textInfo.offset);
  chrome.runtime.sendMessage({ type: 'MATCH_TEXT', text: subText, index: 0 }, (response) => {
    if (!isCurrentSiteActive()) {
      hidePopup();
      return;
    }
    if (!response || !response.match || !response.entries || response.entries.length === 0) {
      return;
    }
    const matchWord = response.match.word;
    const entries = response.entries;
    void matchWord; // used for future match-length lookup
    const primary = entries[0];
    currentLookup = {
      primary,
      match: response.match,
      textInfo,
      clientX,
      clientY,
      source
    };
    renderLookup(currentLookup);
  });
}

void selectProvider().then((provider) => {
  ttsAvailable = (provider as unknown) !== null;
  if (currentLookup && popupEl.style.display !== 'none') {
    renderLookup(currentLookup);
  }
});

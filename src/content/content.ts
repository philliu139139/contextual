import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';
import { speakText } from '../core/tts';

console.log('zh-ext content script loaded.');

let settingsCache = {
  enabled: true,
  triggerMode: 'hover' as 'hover' | 'click',
  hoverDelay: 300,
  displayMode: 'simplified' as 'simplified' | 'traditional',
  phoneticType: 'pinyin' as 'pinyin' | 'zhuyin' | 'off',
  toneColors: true,
  disabledSites: [] as string[]
};

// Load settings initially
if (typeof chrome !== 'undefined' && chrome.storage) {
  chrome.storage.sync.get(settingsCache, (items) => {
    settingsCache = { ...settingsCache, ...items };
  });
  chrome.storage.onChanged.addListener((changes) => {
    for (const [key, { newValue }] of Object.entries(changes)) {
      (settingsCache as any)[key] = newValue;
    }
  });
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

let hoverTimer: any = null;
let currentHighlightedWord: HTMLElement | null = null;

function hidePopup() {
  popupEl.style.display = 'none';
  if (currentHighlightedWord) {
    currentHighlightedWord.style.background = '';
    currentHighlightedWord = null;
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    hidePopup();
  }
});

document.addEventListener('mouseover', (e) => {
  if (!settingsCache.enabled || settingsCache.triggerMode !== 'hover') return;
  const target = e.target as HTMLElement;
  if (!target || target.shadowRoot || target.closest('#zh-ext-host')) return;

  const textNode = getChineseTextAtEvent(e);
  if (!textNode) return;

  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    lookupAndShow(textNode, e.clientX, e.clientY);
  }, settingsCache.hoverDelay);
});

document.addEventListener('mouseout', (e) => {
  if (settingsCache.triggerMode === 'hover') {
    clearTimeout(hoverTimer);
  }
});

document.addEventListener('click', (e) => {
  if (!settingsCache.enabled || settingsCache.triggerMode !== 'click') return;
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

  if (!range || !range.startContainer) return null;
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.nodeValue ?? '';
  const offset = range.startOffset;

  // Check if character around offset is Chinese
  if (offset < text.length && /[\u4e00-\u9fa5]/.test(text[offset])) {
    return { text, node, offset };
  }
  if (offset > 0 && /[\u4e00-\u9fa5]/.test(text[offset - 1])) {
    return { text, node, offset: offset - 1 };
  }
  return null;
}

function lookupAndShow(textInfo: { text: string; node: Node; offset: number }, clientX: number, clientY: number) {
  const subText = textInfo.text.slice(textInfo.offset);
  chrome.runtime.sendMessage({ type: 'MATCH_TEXT', text: subText, index: 0 }, (response) => {
    if (!response || !response.match || !response.entries || response.entries.length === 0) {
      return;
    }
    const matchWord = response.match.word;
    const entries = response.entries;
    const primary = entries[0];

    // Format phonetic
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

    popupEl.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
        <span style="font-size: 18px; font-weight: bold; color: #3F6257;">${displayWord}</span>
        <div>
          <button id="ttsBtn" style="background: #3F6257; color: white; border: none; padding: 2px 6px; border-radius: 4px; cursor: pointer; font-size: 12px;">🔊</button>
          <button id="closeBtn" style="background: transparent; border: none; cursor: pointer; font-size: 14px; margin-left: 4px;">✕</button>
        </div>
      </div>
      ${phoneticStr ? `<div style="font-size: 13px; color: #5C5852; margin-bottom: 4px;">${phoneticStr}</div>` : ''}
      <div style="font-size: 14px; color: #242321; line-height: 1.4;">${defs}</div>
    `;

    popupEl.querySelector('#closeBtn')?.addEventListener('click', () => {
      hidePopup();
    });

    popupEl.querySelector('#ttsBtn')?.addEventListener('click', () => {
      speakText(displayWord);
    });

    // Position popup near cursor
    const left = Math.min(window.innerWidth - 360, Math.max(10, clientX + 10));
    const top = Math.min(window.innerHeight - 200, Math.max(10, clientY + 15));
    popupEl.style.left = `${left}px`;
    popupEl.style.top = `${top}px`;
    popupEl.style.display = 'block';
  });
}

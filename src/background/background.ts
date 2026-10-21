import { Dictionary } from '../core/segment';
import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';
import { handleWordbookMessage, type WordbookMessage } from '../core/wordbook/messages';
import { WordbookRepository } from '../core/wordbook/repository';

let dictInstance: Dictionary | null = null;
let dictLoading: Promise<Dictionary> | null = null;
const wordbookRepository = new WordbookRepository();
const WORDBOOK_MESSAGE_TYPES = new Set([
  'WORDBOOK_ADD',
  'WORDBOOK_HAS',
  'WORDBOOK_LIST',
  'WORDBOOK_GET',
  'WORDBOOK_UPDATE',
  'WORDBOOK_DELETE',
  'WORDBOOK_RESTORE',
  'WORDBOOK_COUNT'
]);
const WORDBOOK_MUTATIONS = new Set([
  'WORDBOOK_ADD',
  'WORDBOOK_UPDATE',
  'WORDBOOK_DELETE',
  'WORDBOOK_RESTORE'
]);

function broadcastWordbookChanged(): void {
  chrome.runtime.sendMessage({ type: 'WORDBOOK_CHANGED' }, () => {
    void chrome.runtime.lastError;
  });
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        chrome.tabs.sendMessage(tab.id, { type: 'WORDBOOK_CHANGED' }, () => {
          void chrome.runtime.lastError;
        });
      }
    }
  });
}

async function getDictionary(): Promise<Dictionary> {
  if (dictInstance) return dictInstance;
  if (dictLoading) return dictLoading;

  dictLoading = (async () => {
    const url = chrome.runtime.getURL('dict/cedict.json');
    const resp = await fetch(url);
    const entries = await resp.json();
    const d = new Dictionary();
    d.loadEntries(entries);
    dictInstance = d;
    return d;
  })();

  return dictLoading;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'WORDBOOK_CHANGED') {
    broadcastWordbookChanged();
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type && WORDBOOK_MESSAGE_TYPES.has(message.type)) {
    handleWordbookMessage(message as WordbookMessage, wordbookRepository)
      .then((result) => {
        if (WORDBOOK_MUTATIONS.has(message.type)) {
          broadcastWordbookChanged();
        }
        sendResponse(result);
      })
      .catch((err) => {
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  }

  if (message.type === 'LOOKUP_WORD') {
    getDictionary()
      .then((d) => {
        const results = d.lookup(message.word);
        sendResponse({ results });
      })
      .catch((err) => {
        sendResponse({ error: err.message });
      });
    return true; // asynchronous response
  }

  if (message.type === 'MATCH_TEXT') {
    getDictionary()
      .then((d) => {
        const match = d.matchAt(message.text, message.index ?? 0);
        if (match) {
          const entries = d.lookup(match.word);
          sendResponse({ match, entries });
        } else {
          sendResponse({ match: null, entries: [] });
        }
      })
      .catch((err) => {
        sendResponse({ error: err.message });
      });
    return true;
  }
});

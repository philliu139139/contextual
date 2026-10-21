import { Dictionary } from '../core/segment';
import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';

let dictInstance: Dictionary | null = null;
let dictLoading: Promise<Dictionary> | null = null;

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

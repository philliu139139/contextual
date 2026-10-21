import { resolveUiLanguage, t, type UiLanguage } from '../core/i18n';
import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';
import { proficiency } from '../core/review/schedule';
import { getSettings, onSettingsChanged, type UserSettings } from '../core/settings';
import { WordbookRepository } from '../core/wordbook/repository';
import type { WordEntry } from '../core/wordbook/schema';
import { ReviewView } from './review-view';

// Extension pages share the background repository's extension-origin IndexedDB.
// Content scripts must continue to use WORDBOOK_* messages instead.
const repository = new WordbookRepository();
const wordList = document.getElementById('wordList') as HTMLElement;
const emptyState = document.getElementById('emptyState') as HTMLElement;
const searchInput = document.getElementById('search') as HTMLInputElement;
const undoBar = document.getElementById('undoBar') as HTMLElement;
const undoButton = document.getElementById('undoButton') as HTMLButtonElement;
const wordbookView = document.getElementById('wordbookView') as HTMLElement;
const reviewView = document.getElementById('reviewView') as HTMLElement;
const reviewTab = document.getElementById('reviewTab') as HTMLButtonElement;
const wordbookTab = document.getElementById('wordbookTab') as HTMLButtonElement;

let settings: UserSettings | null = null;
let lang: UiLanguage = 'en';
let lastDeletedId: string | null = null;
let loadToken = 0;

function refreshBadge(): void {
  chrome.runtime.sendMessage({ type: 'REVIEW_REFRESH_BADGE' }, () => {
    void chrome.runtime.lastError;
  });
}

const review = new ReviewView(repository, refreshBadge);

function renderText(): void {
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (key) element.textContent = t(key, lang);
  });
  document.querySelectorAll<HTMLElement>('[data-i18n-placeholder]').forEach((element) => {
    const key = element.dataset.i18nPlaceholder;
    if (key) element.setAttribute('placeholder', t(key, lang));
  });
  document.title = t('wordbookTitle', lang);
  reviewTab.textContent = t('reviewTab', lang);
  wordbookTab.textContent = t('wordbookTab', lang);
}

function phoneticFor(entry: WordEntry): string {
  if (settings?.phoneticType === 'zhuyin') return pinyinToZhuyin(entry.pinyin);
  if (settings?.phoneticType === 'off') return '';
  return pinyinToToneMarks(entry.pinyin);
}

function formatAddedAt(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

function formatReviewAt(timestamp: number | null): string {
  if (timestamp === null) return t('reviewUnscheduled', lang);
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

function createWordCard(entry: WordEntry): HTMLElement {
  const card = document.createElement('article');
  card.className = 'word-card';
  card.dataset.id = entry.id;

  const head = document.createElement('div');
  head.className = 'word-head';
  const character = document.createElement('span');
  character.className = 'word-char';
  character.textContent = settings?.displayMode === 'traditional' ? entry.traditional : entry.simplified;
  const deleteButton = document.createElement('button');
  deleteButton.className = 'delete';
  deleteButton.textContent = t('wordbookDelete', lang);
  deleteButton.addEventListener('click', () => void deleteEntry(entry.id));
  head.append(character, deleteButton);
  card.appendChild(head);

  const phonetic = phoneticFor(entry);
  if (phonetic) {
    const phoneticElement = document.createElement('div');
    phoneticElement.className = 'phonetic';
    phoneticElement.textContent = phonetic;
    card.appendChild(phoneticElement);
  }

  const definition = document.createElement('div');
  definition.className = 'definition';
  definition.textContent = entry.definitions.join('; ');
  card.appendChild(definition);

  const meta = document.createElement('div');
  meta.className = 'meta';
  const sourceLabel = document.createElement('span');
  sourceLabel.textContent = `${t('wordbookSource', lang)}: `;
  const sourceLink = document.createElement('a');
  sourceLink.href = entry.sourceUrl || '#';
  sourceLink.target = '_blank';
  sourceLink.rel = 'noopener noreferrer';
  sourceLink.textContent = entry.sourceTitle || entry.sourceUrl;
  const added = document.createElement('div');
  added.textContent = `${t('wordbookAddedAt', lang)}: ${formatAddedAt(entry.createdAt)}`;
  meta.append(sourceLabel, sourceLink, added);
  card.appendChild(meta);

  const reviewMeta = document.createElement('div');
  reviewMeta.className = 'review-meta';
  const nextReview = document.createElement('span');
  nextReview.textContent = `${t('wordbookNextReview', lang)}: ${formatReviewAt(entry.nextReviewAt)}`;
  const stage = document.createElement('span');
  stage.textContent = `${t('wordbookProficiency', lang)}: ${proficiency(entry)}%`;
  const pauseButton = document.createElement('button');
  pauseButton.className = 'pause';
  pauseButton.textContent = entry.paused ? t('wordbookResumeReview', lang) : t('wordbookPauseReview', lang);
  pauseButton.setAttribute('aria-label', pauseButton.textContent);
  pauseButton.addEventListener('click', () => void togglePaused(entry));
  reviewMeta.append(nextReview, stage, pauseButton);
  card.appendChild(reviewMeta);
  return card;
}

async function togglePaused(entry: WordEntry): Promise<void> {
  await repository.setPaused(entry.id, !entry.paused);
  refreshBadge();
  await loadEntries();
}

function showTab(tab: 'wordbook' | 'review'): void {
  const isReview = tab === 'review';
  wordbookView.hidden = isReview;
  reviewView.hidden = !isReview;
  wordbookTab.setAttribute('aria-selected', String(!isReview));
  reviewTab.setAttribute('aria-selected', String(isReview));
  if (isReview) void review.refreshStats();
}

async function loadEntries(): Promise<void> {
  const token = ++loadToken;
  const entries = await repository.list({ query: searchInput.value });
  if (token !== loadToken) return;
  wordList.replaceChildren(...entries.map(createWordCard));
  emptyState.hidden = entries.length > 0;
}

async function deleteEntry(id: string): Promise<void> {
  if (await repository.softDelete(id)) {
    lastDeletedId = id;
    undoBar.style.display = 'flex';
    await loadEntries();
  }
}

undoButton.addEventListener('click', () => {
  if (!lastDeletedId) return;
  const id = lastDeletedId;
  lastDeletedId = null;
  undoBar.style.display = 'none';
  void repository.restore(id).then(() => loadEntries());
});

searchInput.addEventListener('input', () => {
  void loadEntries();
});

wordbookTab.addEventListener('click', () => showTab('wordbook'));
reviewTab.addEventListener('click', () => showTab('review'));

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'WORDBOOK_CHANGED') {
    void loadEntries();
    if (!reviewView.hidden) void review.refreshStats();
  }
});

onSettingsChanged((nextSettings) => {
  settings = nextSettings;
  lang = resolveUiLanguage(nextSettings.uiLang);
  renderText();
  review.applySettings(nextSettings, lang);
  void loadEntries();
});

void getSettings().then((nextSettings) => {
  settings = nextSettings;
  lang = resolveUiLanguage(nextSettings.uiLang);
  renderText();
  review.applySettings(nextSettings, lang);
  showTab('wordbook');
  void review.refreshStats();
  return loadEntries();
});

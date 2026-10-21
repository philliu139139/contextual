import { resolveUiLanguage, t, type UiLanguage } from '../core/i18n';
import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';
import { proficiency } from '../core/review/schedule';
import {
  getSettings,
  hostnameMatchesSite,
  onSettingsChanged,
  type UserSettings
} from '../core/settings';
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
const pageTab = document.getElementById('pageTab') as HTMLButtonElement;
const pageView = document.getElementById('pageView') as HTMLElement;
const pageTitle = document.getElementById('pageTitle') as HTMLElement;
const pageDomain = document.getElementById('pageDomain') as HTMLElement;
const pageCount = document.getElementById('pageCount') as HTMLElement;
const pageWordList = document.getElementById('pageWordList') as HTMLElement;
const pageEmpty = document.getElementById('pageEmpty') as HTMLElement;
const pageUnavailable = document.getElementById('pageUnavailable') as HTMLElement;
const siteStatus = document.getElementById('siteStatus') as HTMLElement;
const siteStatusText = document.getElementById('siteStatusText') as HTMLElement;
const headerDueCount = document.getElementById('headerDueCount') as HTMLElement;

let settings: UserSettings | null = null;
let lang: UiLanguage = 'en';
let lastDeletedId: string | null = null;
let loadToken = 0;
let pageLoadToken = 0;
let activeTab: chrome.tabs.Tab | null = null;
let activePageUrl = '';
let activePageTitle = '';
let pageAvailable = false;
let focusWord = '';

type SidebarTab = 'page' | 'wordbook' | 'review';

function refreshBadge(): void {
  chrome.runtime.sendMessage({ type: 'REVIEW_REFRESH_BADGE' }, () => {
    void chrome.runtime.lastError;
  });
}

function notifyWordbookChanged(): void {
  chrome.runtime.sendMessage({ type: 'WORDBOOK_CHANGED' }, () => {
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
  pageTab.textContent = t('pageTab', lang);
  renderPageSummary();
  renderSiteStatus();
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

function normalizeSourceUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = '';
    return url.href;
  } catch {
    return value.split('#')[0];
  }
}

function pageEntries(entries: WordEntry[]): WordEntry[] {
  if (!activePageUrl) return [];
  const target = normalizeSourceUrl(activePageUrl);
  return entries.filter((entry) => normalizeSourceUrl(entry.sourceUrl) === target);
}

function renderPageSummary(): void {
  pageTitle.textContent = activePageTitle || t('pageNoTitle', lang);
  let hostname = '';
  try {
    hostname = activePageUrl ? new URL(activePageUrl).hostname : '';
  } catch {
    hostname = '';
  }
  pageDomain.textContent = hostname || t('pageNoDomain', lang);
  pageUnavailable.hidden = pageAvailable;
}

function renderSiteStatus(): void {
  let hostname = '';
  try {
    hostname = activePageUrl ? new URL(activePageUrl).hostname : '';
  } catch {
    hostname = '';
  }
  const enabled = Boolean(
    settings?.enabled &&
    hostname &&
    !settings.disabledSites.some((site) => hostnameMatchesSite(hostname, site))
  );
  siteStatus.classList.toggle('disabled', !enabled);
  siteStatusText.textContent = hostname
    ? enabled
      ? t('siteEnabled', lang)
      : t('siteDisabled', lang)
    : t('pageUnavailableShort', lang);
}

function createWordCard(entry: WordEntry): HTMLElement {
  const card = document.createElement('article');
  card.className = 'word-card';
  card.dataset.id = entry.id;
  card.dataset.word = entry.simplified;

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

function highlightFocusedWord(): void {
  pageWordList.querySelectorAll('.word-card').forEach((card) => {
    const element = card as HTMLElement;
    element.classList.toggle('focused', Boolean(focusWord) && element.dataset.word === focusWord);
  });
  const target = focusWord
    ? pageWordList.querySelector<HTMLElement>(`.word-card[data-word="${CSS.escape(focusWord)}"]`)
    : null;
  target?.scrollIntoView({ block: 'nearest' });
}

async function togglePaused(entry: WordEntry): Promise<void> {
  await repository.setPaused(entry.id, !entry.paused);
  refreshBadge();
  notifyWordbookChanged();
  await loadEntries();
}

function showTab(tab: SidebarTab, focus = false): void {
  const tabs: Record<SidebarTab, HTMLButtonElement> = {
    page: pageTab,
    wordbook: wordbookTab,
    review: reviewTab
  };
  const panels: Record<SidebarTab, HTMLElement> = {
    page: pageView,
    wordbook: wordbookView,
    review: reviewView
  };
  for (const name of Object.keys(tabs) as SidebarTab[]) {
    const selected = name === tab;
    tabs[name].setAttribute('aria-selected', String(selected));
    tabs[name].tabIndex = selected ? 0 : -1;
    panels[name].hidden = !selected;
  }
  if (focus) tabs[tab].focus();
  if (tab === 'page') void refreshPage();
  if (tab === 'review') void review.refreshStats();
}

async function loadEntries(): Promise<void> {
  const token = ++loadToken;
  const entries = await repository.list({ query: searchInput.value });
  if (token !== loadToken) return;
  wordList.replaceChildren(...entries.map(createWordCard));
  emptyState.hidden = entries.length > 0;
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tabs[0] ?? null;
  } catch {
    return null;
  }
}

function sendTabMessage<T>(tabId: number, message: Record<string, unknown>): Promise<T | null> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve((response as T | undefined) ?? null);
    });
  });
}

async function readPageInfo(tab: chrome.tabs.Tab | null): Promise<void> {
  activeTab = tab;
  activePageUrl = '';
  activePageTitle = '';
  pageAvailable = false;
  if (tab?.id !== undefined) {
    const info = await sendTabMessage<{ ok?: boolean; url?: string; title?: string }>(
      tab.id,
      { type: 'GET_PAGE_INFO' }
    );
    if (info?.ok && info.url) {
      activePageUrl = info.url;
      activePageTitle = info.title || '';
      pageAvailable = true;
    }
  }
}

async function refreshPage(): Promise<void> {
  const token = ++pageLoadToken;
  await readPageInfo(await getActiveTab());
  if (token !== pageLoadToken) return;
  renderPageSummary();
  renderSiteStatus();
  const entries = pageEntries(await repository.list());
  if (token !== pageLoadToken) return;
  pageWordList.replaceChildren(...entries.map(createWordCard));
  pageEmpty.hidden = entries.length > 0 || !pageAvailable;
  pageCount.textContent = t('pageSavedCount', lang).replace('{count}', String(entries.length));
  highlightFocusedWord();
}

async function refreshHeaderDue(): Promise<void> {
  const due = await repository.countDue();
  headerDueCount.textContent = String(due);
}

async function deleteEntry(id: string): Promise<void> {
  if (await repository.softDelete(id)) {
    lastDeletedId = id;
    undoBar.style.display = 'flex';
    notifyWordbookChanged();
    await Promise.all([loadEntries(), refreshPage()]);
  }
}

undoButton.addEventListener('click', () => {
  if (!lastDeletedId) return;
  const id = lastDeletedId;
  lastDeletedId = null;
  undoBar.style.display = 'none';
  void repository.restore(id).then(() => {
    notifyWordbookChanged();
    void loadEntries();
  });
});

searchInput.addEventListener('input', () => {
  void loadEntries();
});

pageTab.addEventListener('click', () => showTab('page'));
wordbookTab.addEventListener('click', () => showTab('wordbook'));
reviewTab.addEventListener('click', () => showTab('review'));

const tabList = document.querySelector<HTMLElement>('.tabs');
tabList?.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const tabs: SidebarTab[] = ['page', 'wordbook', 'review'];
  // ARIA tabs pattern: move from the focused tab; fall back to the selected one.
  const focusedId = (document.activeElement as HTMLElement | null)?.id ?? '';
  const current =
    tabs.find((name) => `${name}Tab` === focusedId) ??
    tabs.find((name) => document.getElementById(`${name}Tab`)?.getAttribute('aria-selected') === 'true') ??
    'page';
  const direction = event.key === 'ArrowRight' ? 1 : -1;
  const next = tabs[(tabs.indexOf(current) + direction + tabs.length) % tabs.length];
  event.preventDefault();
  showTab(next, true);
});

document.getElementById('settingsButton')?.addEventListener('click', () => {
  void chrome.runtime.openOptionsPage();
});
document.getElementById('privacyButton')?.addEventListener('click', () => {
  void chrome.tabs.create({
    url: `${chrome.runtime.getURL('options/options.html')}#privacy`
  });
});
document.getElementById('dueButton')?.addEventListener('click', () => showTab('review'));

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'WORDBOOK_CHANGED') {
    void loadEntries();
    void refreshPage();
    void refreshHeaderDue();
    if (!reviewView.hidden) void review.refreshStats();
  }
});

chrome.tabs.onActivated.addListener(() => {
  void refreshPage();
});
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (!tab.active || (!changeInfo.url && changeInfo.status !== 'complete')) return;
  void refreshPage();
});

onSettingsChanged((nextSettings) => {
  settings = nextSettings;
  lang = resolveUiLanguage(nextSettings.uiLang);
  renderText();
  review.applySettings(nextSettings, lang);
  void loadEntries();
  void refreshPage();
  void refreshHeaderDue();
});

void getSettings().then(async (nextSettings) => {
  settings = nextSettings;
  lang = resolveUiLanguage(nextSettings.uiLang);
  renderText();
  review.applySettings(nextSettings, lang);
  showTab('page');
  await Promise.all([loadEntries(), refreshPage(), review.refreshStats(), refreshHeaderDue()]);
  const stored = await chrome.storage.session.get('sidepanelFocusWord');
  const word = stored.sidepanelFocusWord;
  if (typeof word === 'string' && word) {
    focusWord = word;
    await chrome.storage.session.remove('sidepanelFocusWord');
    showTab('page');
    highlightFocusedWord();
  }
});

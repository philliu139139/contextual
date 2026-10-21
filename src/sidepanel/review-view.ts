import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';
import {
  getExampleForCard,
  NullTrendingExampleProvider,
  type ResolvedExample
} from '../core/review/news-hook';
import { ReviewSession, type FrontMode } from '../core/review/session';
import type { Grade } from '../core/review/schedule';
import { saveSettings, type UserSettings } from '../core/settings';
import { speakText } from '../core/tts';
import { selectProvider } from '../core/tts/registry';
import { t, type UiLanguage } from '../core/i18n';
import type { WordEntry } from '../core/wordbook/schema';
import type { WordbookRepository } from '../core/wordbook/repository';

const DAY_MS = 24 * 60 * 60 * 1000;

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing sidepanel element: ${id}`);
  return element as T;
}

function withCount(message: string, count: number): string {
  return message.replaceAll('{count}', String(count));
}

export class ReviewView {
  private readonly stats = byId<HTMLElement>('reviewStats');
  private readonly setup = byId<HTMLElement>('reviewSetup');
  private readonly sessionPanel = byId<HTMLElement>('reviewSession');
  private readonly completePanel = byId<HTMLElement>('reviewComplete');
  private readonly dueCount = byId<HTMLElement>('reviewDueCount');
  private readonly overdueCount = byId<HTMLElement>('reviewOverdueCount');
  private readonly upcomingCount = byId<HTMLElement>('reviewUpcomingCount');
  private readonly frontMode = byId<HTMLSelectElement>('reviewFrontMode');
  private readonly startButton = byId<HTMLButtonElement>('reviewStart');
  private readonly progress = byId<HTMLElement>('reviewProgress');
  private readonly frontText = byId<HTMLElement>('reviewFrontText');
  private readonly back = byId<HTMLElement>('reviewBack');
  private readonly answerButton = byId<HTMLButtonElement>('reviewShowAnswer');
  private readonly gradeButtons = byId<HTMLElement>('reviewGrades');
  private readonly phonetic = byId<HTMLElement>('reviewPhonetic');
  private readonly definitions = byId<HTMLElement>('reviewDefinitions');
  private readonly example = byId<HTMLElement>('reviewExample');
  private readonly ttsButton = byId<HTMLButtonElement>('reviewTts');
  private readonly ttsHint = byId<HTMLElement>('reviewTtsHint');
  private readonly completeSummary = byId<HTMLElement>('reviewCompleteSummary');
  private readonly completeNextDue = byId<HTMLElement>('reviewCompleteNextDue');

  private settings: UserSettings | null = null;
  private lang: UiLanguage = 'en';
  private session: ReviewSession | null = null;
  private currentEntry: WordEntry | null = null;
  private currentExample: ResolvedExample | null = null;
  private busy = false;
  private ttsAvailable = false;

  constructor(
    private readonly repository: WordbookRepository,
    private readonly refreshBadge: () => void
  ) {
    this.startButton.addEventListener('click', () => void this.start());
    this.answerButton.addEventListener('click', () => this.flip());
    this.frontMode.addEventListener('change', () => void this.changeFrontMode());
    byId<HTMLButtonElement>('reviewExit').addEventListener('click', () => this.exit());
    this.ttsButton.addEventListener('click', () => void this.speak());
    for (const button of this.gradeButtons.querySelectorAll<HTMLButtonElement>('[data-grade]')) {
      button.addEventListener('click', () => void this.answer(button.dataset.grade as Grade));
    }
    document.addEventListener('keydown', (event) => this.handleKeydown(event));
    void this.detectTts();
  }

  applySettings(next: UserSettings, lang: UiLanguage): void {
    this.settings = next;
    this.lang = lang;
    this.frontMode.value = next.reviewFrontMode;
    this.renderCardText();
  }

  async refreshStats(): Promise<void> {
    const now = Date.now();
    const [due, upcoming, dueEntries] = await Promise.all([
      this.repository.countDue(now),
      this.repository.countUpcoming(now, DAY_MS),
      this.repository.listDue({ now })
    ]);
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const overdue = dueEntries.filter((entry) => (entry.nextReviewAt ?? now) < todayStart.getTime()).length;
    this.dueCount.textContent = String(due);
    this.overdueCount.textContent = String(overdue);
    this.upcomingCount.textContent = String(upcoming);
    this.startButton.disabled = due === 0;
  }

  async start(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.session = new ReviewSession(this.repository, this.settings?.reviewFrontMode ?? 'word');
      const total = await this.session.start();
      if (total === 0) {
        this.session = null;
        await this.refreshStats();
        return;
      }
      this.setup.hidden = true;
      this.completePanel.hidden = true;
      this.sessionPanel.hidden = false;
      this.frontMode.disabled = true;
      await this.renderCurrent();
    } finally {
      this.busy = false;
    }
  }

  private async renderCurrent(): Promise<void> {
    const session = this.session;
    const entry = session?.current() ?? null;
    if (!session || !entry) {
      await this.complete();
      return;
    }
    this.currentEntry = entry;
    this.currentExample = await getExampleForCard(entry, new NullTrendingExampleProvider());
    this.back.hidden = true;
    this.gradeButtons.hidden = true;
    this.answerButton.hidden = false;
    this.answerButton.disabled = false;
    this.renderCardText();
    const progress = session.progress();
    this.progress.textContent = t('reviewProgress', this.lang)
      .replace('{done}', String(progress.done))
      .replace('{remaining}', String(progress.remaining));
  }

  private renderCardText(): void {
    const entry = this.currentEntry;
    const session = this.session;
    if (!entry || !session) return;
    const front = session.getFrontDisplay(entry);
    this.frontText.textContent = front.display;
    this.phonetic.textContent = this.phoneticFor(entry);
    this.phonetic.hidden = this.phonetic.textContent === '';
    this.definitions.textContent = entry.definitions.join('; ');
    this.example.textContent = this.currentExample?.sentence ?? '';
    this.example.hidden = !this.currentExample;
    this.ttsButton.disabled = !this.ttsAvailable;
    this.ttsHint.hidden = this.ttsAvailable;
    this.ttsHint.textContent = this.ttsAvailable ? '' : t('ttsUnavailable', this.lang);
  }

  private phoneticFor(entry: WordEntry): string {
    if (this.settings?.phoneticType === 'zhuyin') return pinyinToZhuyin(entry.pinyin);
    if (this.settings?.phoneticType === 'off') return '';
    return pinyinToToneMarks(entry.pinyin);
  }

  private flip(): void {
    if (!this.session?.current()) return;
    this.session.flip();
    this.back.hidden = !this.session.isCardFlipped();
    this.gradeButtons.hidden = !this.session.isCardFlipped();
    this.answerButton.hidden = this.session.isCardFlipped();
  }

  private async answer(grade: Grade): Promise<void> {
    if (this.busy || !this.session?.current() || !this.session.isCardFlipped()) return;
    this.busy = true;
    try {
      await this.session.answer(grade);
      this.refreshBadge();
      chrome.runtime.sendMessage({ type: 'WORDBOOK_CHANGED' }, () => {
        void chrome.runtime.lastError;
      });
      await this.refreshStats();
      await this.renderCurrent();
    } finally {
      this.busy = false;
    }
  }

  private async complete(): Promise<void> {
    const session = this.session;
    if (!session) return;
    const summary = await session.summary();
    this.sessionPanel.hidden = true;
    this.completePanel.hidden = false;
    this.frontMode.disabled = false;
    this.completeSummary.textContent = [
      withCount(t('reviewReviewedCount', this.lang), summary.reviewed),
      withCount(t('reviewGradeForgotCount', this.lang), summary.byGrade.forgot),
      withCount(t('reviewGradeFuzzyCount', this.lang), summary.byGrade.fuzzy),
      withCount(t('reviewGradeRememberedCount', this.lang), summary.byGrade.remembered)
    ].join(' · ');
    this.completeNextDue.textContent = summary.nextDueAt === null
      ? t('reviewNoUpcoming', this.lang)
      : t('reviewNextDue', this.lang).replace('{time}', this.formatDate(summary.nextDueAt));
    this.session = null;
    this.currentEntry = null;
    this.currentExample = null;
  }

  private exit(): void {
    this.session = null;
    this.currentEntry = null;
    this.currentExample = null;
    this.sessionPanel.hidden = true;
    this.completePanel.hidden = true;
    this.setup.hidden = false;
    this.frontMode.disabled = false;
    void this.refreshStats();
  }

  private async changeFrontMode(): Promise<void> {
    const mode = this.frontMode.value as FrontMode;
    await saveSettings({ reviewFrontMode: mode });
    if (this.settings) this.settings.reviewFrontMode = mode;
  }

  private async detectTts(): Promise<void> {
    try {
      this.ttsAvailable = Boolean(await selectProvider());
    } catch {
      this.ttsAvailable = false;
    }
    this.renderCardText();
  }

  private async speak(): Promise<void> {
    if (!this.currentEntry || !this.ttsAvailable) return;
    try {
      await speakText(this.currentEntry.simplified);
    } catch {
      this.ttsHint.hidden = false;
      this.ttsHint.textContent = t('ttsUnavailable', this.lang);
    }
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (this.sessionPanel.hidden) return;
    const target = event.target as HTMLElement | null;
    if (target?.matches('input, textarea, select')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      if (!this.session?.isCardFlipped()) this.flip();
      return;
    }
    if (!this.session?.isCardFlipped()) return;
    const gradeByKey: Record<string, Grade> = {
      '1': 'forgot',
      '2': 'fuzzy',
      '3': 'remembered'
    };
    const grade = gradeByKey[event.key];
    if (grade) void this.answer(grade);
  }

  private formatDate(timestamp: number): string {
    try {
      return new Intl.DateTimeFormat(this.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
    } catch {
      return new Date(timestamp).toLocaleString();
    }
  }
}

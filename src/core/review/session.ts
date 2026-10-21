/**
 * ReviewSession logic for active review sessions (M3).
 */
import { WordEntry } from '../wordbook/schema';
import { Grade } from './schedule';

export interface ReviewRepositoryInterface {
  listDue(options?: { now?: number; limit?: number }): Promise<WordEntry[]>;
  grade(id: string, grade: Grade): Promise<WordEntry | null>;
  nextDueAt(now?: number): Promise<number | null>;
}

export type FrontMode = 'word' | 'cloze';

export class ReviewSession {
  private queue: WordEntry[] = [];
  private currentIndex = 0;
  private reviewedCount = 0;
  private byGrade: Record<Grade, number> = { forgot: 0, fuzzy: 0, remembered: 0 };
  private isFlipped = false;
  private totalToReview = 0;

  constructor(
    private repo: ReviewRepositoryInterface,
    private frontMode: FrontMode = 'word'
  ) {}

  async start(now: number = Date.now(), limit?: number): Promise<number> {
    this.queue = await repoListDueHelper(this.repo, now, limit);
    this.currentIndex = 0;
    this.reviewedCount = 0;
    this.byGrade = { forgot: 0, fuzzy: 0, remembered: 0 };
    this.isFlipped = false;
    this.totalToReview = this.queue.length;
    return this.totalToReview;
  }

  current(): WordEntry | null {
    if (this.currentIndex >= this.queue.length) return null;
    return this.queue[this.currentIndex];
  }

  isCardFlipped(): boolean {
    return this.isFlipped;
  }

  flip(): void {
    this.isFlipped = !this.isFlipped;
  }

  async answer(grade: Grade, now: number = Date.now()): Promise<WordEntry | null> {
    const card = this.current();
    if (!card) return null;

    // Grade and update repo immediately (mid-way exit safe)
    await this.repo.grade(card.id, grade);

    this.byGrade[grade] = (this.byGrade[grade] || 0) + 1;
    this.reviewedCount++;
    this.currentIndex++;
    this.isFlipped = false;

    return card;
  }

  progress(): { done: number; remaining: number; total: number } {
    const remaining = Math.max(0, this.queue.length - this.currentIndex);
    return {
      done: this.reviewedCount,
      remaining,
      total: this.totalToReview,
    };
  }

  async summary(now: number = Date.now()): Promise<{ reviewed: number; byGrade: Record<Grade, number>; nextDueAt: number | null }> {
    const nextDue = await this.repo.nextDueAt(now);
    return {
      reviewed: this.reviewedCount,
      byGrade: { ...this.byGrade },
      nextDueAt: nextDue,
    };
  }

  /**
   * Get display text for the front of the card based on frontMode ('word' | 'cloze').
   * Cloze replaces the word in contextSentence with ＿＿. Falls back to simplified word if no contextSentence.
   */
  getFrontDisplay(entry: WordEntry): { display: string; isCloze: boolean } {
    if (this.frontMode === 'cloze' && entry.contextSentence && entry.simplified) {
      const idx = entry.contextSentence.indexOf(entry.simplified);
      if (idx !== -1) {
        const clozeSentence =
          entry.contextSentence.substring(0, idx) +
          '＿＿' +
          entry.contextSentence.substring(idx + entry.simplified.length);
        return { display: clozeSentence, isCloze: true };
      }
    }
    return { display: entry.simplified, isCloze: false };
  }
}

async function repoListDueHelper(repo: ReviewRepositoryInterface, now: number, limit?: number): Promise<WordEntry[]> {
  return await repo.listDue({ now, limit });
}

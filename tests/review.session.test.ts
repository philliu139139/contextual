import { describe, it, expect } from 'vitest';
import { ReviewSession } from '../src/core/review/session';
import { WordEntry } from '../src/core/wordbook/schema';
import { Grade } from '../src/core/review/schedule';

class MockReviewRepository {
  constructor(public dueWords: WordEntry[]) {}

  async listDue(options?: { now?: number; limit?: number }): Promise<WordEntry[]> {
    return options?.limit ? this.dueWords.slice(0, options.limit) : this.dueWords;
  }

  async grade(id: string, grade: Grade): Promise<WordEntry | null> {
    const found = this.dueWords.find((w) => w.id === id);
    if (!found) return null;
    found.reviewStage += 1;
    return found;
  }

  async nextDueAt(now?: number): Promise<number | null> {
    return 1700003600000;
  }
}

describe('ReviewSession', () => {
  const sampleWord: WordEntry = {
    id: 'w1',
    simplified: '学习',
    traditional: '學習',
    pinyin: 'xue2 xi2',
    definitions: ['study', 'learn'],
    note: '',
    sourceUrl: '',
    sourceTitle: '',
    contextSentence: '我喜欢学习中文。',
    hskLevel: null,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    deletedAt: null,
    rev: 1,
    deviceId: 'test',
    reviewStage: 0,
    nextReviewAt: 1700000000000,
    paused: false,
    mastered: false,
    lapses: 0,
    lastReviewedAt: null,
  };

  it('should start, progress, answer, and summarize correctly', async () => {
    const repo = new MockReviewRepository([sampleWord]);
    const session = new ReviewSession(repo, 'word');

    const total = await session.start(1700000000000);
    expect(total).toBe(1);

    expect(session.current()?.id).toBe('w1');
    expect(session.isCardFlipped()).toBe(false);
    session.flip();
    expect(session.isCardFlipped()).toBe(true);

    const progBefore = session.progress();
    expect(progBefore).toEqual({ done: 0, remaining: 1, total: 1 });

    const answered = await session.answer('remembered', 1700000000000);
    expect(answered?.id).toBe('w1');

    const progAfter = session.progress();
    expect(progAfter).toEqual({ done: 1, remaining: 0, total: 1 });

    expect(session.current()).toBeNull();

    const sum = await session.summary(1700000000000);
    expect(sum.reviewed).toBe(1);
    expect(sum.byGrade.remembered).toBe(1);
    expect(sum.nextDueAt).toBe(1700003600000);
  });

  it('should format front display for word and cloze modes', async () => {
    const repo = new MockReviewRepository([]);
    const wordSession = new ReviewSession(repo, 'word');
    expect(wordSession.getFrontDisplay(sampleWord)).toEqual({ display: '学习', isCloze: false });

    const clozeSession = new ReviewSession(repo, 'cloze');
    const clozeRes = clozeSession.getFrontDisplay(sampleWord);
    expect(clozeRes.isCloze).toBe(true);
    expect(clozeRes.display).toBe('我喜欢＿＿中文。');

    // Fallback when word not in sentence
    const noContextWord: WordEntry = { ...sampleWord, contextSentence: 'Hello world' };
    expect(clozeSession.getFrontDisplay(noContextWord)).toEqual({ display: '学习', isCloze: false });
  });
});

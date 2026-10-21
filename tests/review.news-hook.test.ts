import { describe, it, expect } from 'vitest';
import { NullTrendingExampleProvider, getExampleForCard, TrendingExampleProvider, TrendingExample } from '../src/core/review/news-hook';
import { WordEntry } from '../src/core/wordbook/schema';

class MockTrendingProvider implements TrendingExampleProvider {
  constructor(private examples: TrendingExample[]) {}
  async findExamples(): Promise<TrendingExample[]> {
    return this.examples;
  }
}

class ErrorTrendingProvider implements TrendingExampleProvider {
  async findExamples(): Promise<TrendingExample[]> {
    throw new Error('Network error');
  }
}

describe('Review News Hook (M6 Stub)', () => {
  const baseWord: WordEntry = {
    id: 'w1',
    simplified: '发展',
    traditional: '發展',
    pinyin: 'fa1 zhan3',
    definitions: ['develop'],
    note: '',
    sourceUrl: 'http://example.com/user',
    sourceTitle: 'User Source',
    contextSentence: '这是用户原句。',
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

  it('should return null with NullTrendingExampleProvider when no context sentence', async () => {
    const wordWithoutContext = { ...baseWord, contextSentence: '' };
    const res = await getExampleForCard(wordWithoutContext, new NullTrendingExampleProvider());
    expect(res).toBeNull();
  });

  it('should fallback to user contextSentence when provider returns empty', async () => {
    const res = await getExampleForCard(baseWord, new NullTrendingExampleProvider());
    expect(res).toEqual({
      sentence: '这是用户原句。',
      sourceTitle: 'User Source',
      sourceUrl: 'http://example.com/user',
      isTrending: false,
    });
  });

  it('should prioritize trending example when available', async () => {
    const provider = new MockTrendingProvider([
      {
        sentence: '这是热点新闻例句。',
        sourceTitle: 'News Title',
        sourceUrl: 'http://news.example.com',
        publishedAt: 1700000000000,
      },
    ]);

    const res = await getExampleForCard(baseWord, provider);
    expect(res).toEqual({
      sentence: '这是热点新闻例句。',
      sourceTitle: 'News Title',
      sourceUrl: 'http://news.example.com',
      isTrending: true,
    });
  });

  it('should gracefully fallback to contextSentence when provider throws error', async () => {
    const res = await getExampleForCard(baseWord, new ErrorTrendingProvider());
    expect(res?.isTrending).toBe(false);
    expect(res?.sentence).toBe('这是用户原句。');
  });
});

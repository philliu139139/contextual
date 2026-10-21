/**
 * M6 News & Trending Examples hook (Stub / Connector interface).
 * PRD 4.4 第 4 条，M6 接 Horizon 管线；只存短摘句+出处+链接；不发网络请求。
 */
import { WordEntry } from '../wordbook/schema';

export interface TrendingExample {
  sentence: string;
  sourceTitle: string;
  sourceUrl: string;
  publishedAt: number;
}

export interface TrendingExampleProvider {
  findExamples(
    word: { simplified: string; traditional: string },
    opts: { limit: number; lang?: string }
  ): Promise<TrendingExample[]>;
}

export class NullTrendingExampleProvider implements TrendingExampleProvider {
  async findExamples(
    word: { simplified: string; traditional: string },
    opts: { limit: number; lang?: string }
  ): Promise<TrendingExample[]> {
    return [];
  }
}

export interface ResolvedExample {
  sentence: string;
  sourceTitle?: string;
  sourceUrl?: string;
  isTrending: boolean;
}

/**
 * Get example for card: priority to trending example from provider, fallback to user contextSentence, or null.
 */
export async function getExampleForCard(
  entry: WordEntry,
  provider: TrendingExampleProvider = new NullTrendingExampleProvider()
): Promise<ResolvedExample | null> {
  try {
    const examples = await provider.findExamples(
      { simplified: entry.simplified, traditional: entry.traditional },
      { limit: 1, lang: 'zh' }
    );

    if (examples && examples.length > 0 && examples[0].sentence) {
      return {
        sentence: examples[0].sentence,
        sourceTitle: examples[0].sourceTitle,
        sourceUrl: examples[0].sourceUrl,
        isTrending: true,
      };
    }
  } catch (err) {
    // Fail silently on provider errors, fallback to user context
  }

  if (entry.contextSentence && entry.contextSentence.trim() !== '') {
    return {
      sentence: entry.contextSentence,
      sourceTitle: entry.sourceTitle,
      sourceUrl: entry.sourceUrl,
      isTrending: false,
    };
  }

  return null;
}

export interface DictEntry {
  t: string;
  s: string;
  p: string;
  d: string[];
}

export class Dictionary {
  private words = new Set<string>();
  private entryMap = new Map<string, DictEntry[]>();

  loadEntries(entries: DictEntry[]) {
    for (const entry of entries) {
      this.words.add(entry.s);
      this.words.add(entry.t);

      let listS = this.entryMap.get(entry.s);
      if (!listS) {
        listS = [];
        this.entryMap.set(entry.s, listS);
      }
      listS.push(entry);

      if (entry.t !== entry.s) {
        let listT = this.entryMap.get(entry.t);
        if (!listT) {
          listT = [];
          this.entryMap.set(entry.t, listT);
        }
        listT.push(entry);
      }
    }
  }

  hasWord(word: string): boolean {
    return this.words.has(word);
  }

  lookup(word: string): DictEntry[] {
    return this.entryMap.get(word) ?? [];
  }

  matchAt(text: string, startIndex: number, maxLen = 8): { word: string; length: number } | null {
    const end = Math.min(text.length, startIndex + maxLen);
    for (let len = end - startIndex; len > 0; len--) {
      const candidate = text.slice(startIndex, startIndex + len);
      if (this.words.has(candidate)) {
        return { word: candidate, length: len };
      }
    }
    return null;
  }

  segment(text: string): string[] {
    const results: string[] = [];
    let i = 0;
    while (i < text.length) {
      const match = this.matchAt(text, i);
      if (match) {
        results.push(match.word);
        i += match.length;
      } else {
        if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
          const segmenter = new (Intl as { Segmenter: new (locale: string, options: { granularity: string }) => { segment: (t: string) => Iterable<{ segment: string }> } }).Segmenter('zh', { granularity: 'word' });
          const segs = Array.from(segmenter.segment(text.slice(i)));
          if (segs.length > 0) {
            const firstSeg = segs[0].segment;
            results.push(firstSeg);
            i += firstSeg.length;
            continue;
          }
        }
        results.push(text[i]);
        i += 1;
      }
    }
    return results;
  }
}

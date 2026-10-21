const TONE_MARKS: Record<string, string[]> = {
  a: ['a', 'ā', 'á', 'ǎ', 'à'],
  e: ['e', 'ē', 'é', 'ě', 'è'],
  i: ['i', 'ī', 'í', 'ǐ', 'ì'],
  o: ['o', 'ō', 'ó', 'ǒ', 'ò'],
  u: ['u', 'ū', 'ú', 'ǔ', 'ù'],
  ü: ['ü', 'ǖ', 'ǘ', 'ǚ', 'ǜ']
};

const ZHUYIN_INITIALS: Record<string, string> = {
  b: 'ㄅ', p: 'ㄆ', m: 'ㄇ', f: 'ㄈ',
  d: 'ㄉ', t: 'ㄊ', n: 'ㄋ', l: 'ㄌ',
  g: 'ㄍ', k: 'ㄎ', h: 'ㄏ',
  j: 'ㄐ', q: 'ㄑ', x: 'ㄒ',
  zh: 'ㄓ', ch: 'ㄔ', sh: 'ㄕ', r: 'ㄖ',
  z: 'ㄗ', c: 'ㄘ', s: 'ㄙ'
};

const ZHUYIN_FINALS: Record<string, string> = {
  a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ê: 'ㄝ',
  ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ',
  an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', er: 'ㄦ',
  i: 'ㄧ', ia: 'ㄧㄚ', ie: 'ㄧㄝ', iao: 'ㄧㄠ', iu: 'ㄧㄡ', iou: 'ㄧㄡ',
  ian: 'ㄧㄢ', in: 'ㄧㄣ', iang: 'ㄧㄤ', ing: 'ㄧㄥ', iong: 'ㄩㄥ',
  u: 'ㄨ', ua: 'ㄨㄚ', uo: 'ㄨㄛ', uai: 'ㄨㄞ', ui: 'ㄨㄟ', uei: 'ㄨㄟ',
  uan: 'ㄨㄢ', un: 'ㄨㄣ', uen: 'ㄨㄣ', uang: 'ㄨㄤ', ueng: 'ㄨㄥ', ong: 'ㄨㄥ',
  ü: 'ㄩ', üe: 'ㄩㄝ', üan: 'ㄩㄢ', ün: 'ㄩㄣ'
};

const ZHUYIN_TONES = ['', '', 'ˊ', 'ˇ', 'ˋ'];

function normalizeUmlaut(text: string): string {
  return text.replace(/u:/gi, 'ü').replace(/v/g, 'ü').replace(/V/g, 'Ü');
}

function findToneIndex(body: string): number {
  const lower = body.toLowerCase();
  const a = lower.indexOf('a');
  if (a !== -1) return a;
  const e = lower.indexOf('e');
  if (e !== -1) return e;
  const ou = lower.indexOf('ou');
  if (ou !== -1) return ou;
  for (let index = lower.length - 1; index >= 0; index -= 1) {
    if ('iouü'.includes(lower[index])) return index;
  }
  return -1;
}

function applyToneMark(syllable: string, tone: number): string {
  const normalized = normalizeUmlaut(syllable);
  if (tone < 1 || tone > 4) return normalized;
  const index = findToneIndex(normalized);
  if (index === -1) return normalized;
  const char = normalized[index].toLowerCase();
  const marked = TONE_MARKS[char]?.[tone];
  if (!marked) return normalized;
  const replacement = normalized[index] === normalized[index].toUpperCase() ? marked.toUpperCase() : marked;
  return normalized.slice(0, index) + replacement + normalized.slice(index + 1);
}

function splitTone(token: string): { body: string; tone: number } {
  const match = token.match(/^(.*?)([0-5])$/);
  if (!match) return { body: token, tone: 0 };
  return { body: match[1], tone: Number(match[2]) };
}

export function pinyinToToneMarks(pinyin: string): string {
  return pinyin
    .split(/(\s+)/)
    .map((part) => {
      if (!part.trim() || /^\d+$/.test(part)) return part;
      // If part contains words with numbers e.g. "Qu1"
      return part.replace(/([a-zA-ZüÜu:]+[0-5])/g, (match) => {
        const { body, tone } = splitTone(match);
        return applyToneMark(body, tone);
      });
    })
    .join('');
}

function zhuyinFinal(final: string): string | undefined {
  return ZHUYIN_FINALS[normalizeUmlaut(final)];
}

function convertSyllable(syllable: string): string {
  const lower = normalizeUmlaut(syllable.toLowerCase());
  if (!/[a-züê]/i.test(lower)) return syllable;

  const { body, tone } = splitTone(lower);
  let initial = '';
  let final = body;

  const initialMatch = body.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])/);
  if (initialMatch) {
    initial = initialMatch[1];
    final = body.slice(initial.length);
  }

  if (!initial) {
    if (body === 'er') {
      final = 'er';
    } else if (body.startsWith('y')) {
      const rest = body.slice(1);
      if (rest === 'i') final = 'i';
      else if (rest === 'u') final = 'ü';
      else if (rest === 'ue') final = 'üe';
      else if (rest === 'uan') final = 'üan';
      else if (rest === 'un') final = 'ün';
      else if (rest === 'ong') final = 'iong';
      else final = `i${rest}`;
    } else if (body.startsWith('w')) {
      const rest = body.slice(1);
      if (rest === 'u') final = 'u';
      else if (rest === 'o') final = 'uo';
      else final = `u${rest}`;
    }
  }

  if (initial === 'j' || initial === 'q' || initial === 'x') {
    if (final.startsWith('u')) final = `ü${final.slice(1)}`;
  }

  let zhuyin = ZHUYIN_INITIALS[initial] ?? '';
  if (!(initial && ['zh', 'ch', 'sh', 'r', 'z', 'c', 's'].includes(initial) && final === 'i')) {
    zhuyin += zhuyinFinal(final) ?? final;
  }

  if (tone === 5) return `˙${zhuyin}`;
  return `${zhuyin}${ZHUYIN_TONES[tone] ?? ''}`;
}

export function pinyinToZhuyin(pinyin: string): string {
  return pinyin
    .split(/(\s+)/)
    .map((part) => {
      if (!part.trim()) return part;
      return part.replace(/([a-zA-ZüÜu:]+[0-5]?)/g, (match) => {
        if (!/[a-zA-ZüÜ]/i.test(match)) return match;
        return convertSyllable(match);
      });
    })
    .join('');
}

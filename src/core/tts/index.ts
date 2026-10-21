import { selectProvider, getAllProviders } from './registry';
import { TtsRequest, TtsError } from './types';

// Memory cache placeholder for cloud synthesize results (text + voice -> ArrayBuffer)
const synthesizeCache = new Map<string, ArrayBuffer>();

export function getSynthesizeCacheKey(req: TtsRequest): string {
  return `${req.lang || 'zh-CN'}:${req.rate || 1.0}:${req.voice || 'default'}:${req.text}`;
}

export async function speak(
  text: string,
  opts?: { lang?: 'zh-CN' | 'zh-TW'; rate?: number; voice?: string; provider?: string },
  signal?: AbortSignal
): Promise<void> {
  const req: TtsRequest = {
    text,
    lang: opts?.lang || 'zh-CN',
    rate: opts?.rate ?? 1.0,
    voice: opts?.voice,
  };

  const provider = await selectProvider(opts?.provider);
  if (!provider) {
    throw new TtsError('unavailable', 'Speech pronunciation is currently unavailable');
  }

  await provider.speak(req, signal);
}

export async function stop(): Promise<void> {
  for (const p of getAllProviders()) {
    try {
      p.stop();
    } catch {
      // ignore
    }
  }
}

export * from './types';
export { selectProvider, registerProvider, getProvider, getAllProviders } from './registry';

/**
 * CosyVoice TTS Provider Stub (Pending D-08)
 * Future backend proxy call: POST /api/tts { text, lang, voice } -> audio/mpeg
 * Extensions never include API keys directly.
 * No network requests made here.
 */

import { TtsProvider, TtsRequest, TtsError } from '../types';

export class CosyVoiceTtsProvider implements TtsProvider {
  id = 'cosyvoice';
  displayName = 'CosyVoice International (Cloud)';
  isDevOnly = false;

  async isAvailable(): Promise<boolean> {
    return false;
  }

  async speak(_req: TtsRequest, _signal?: AbortSignal): Promise<void> {
    throw new TtsError('not-configured', 'CosyVoice TTS provider is not configured');
  }

  stop(): void {
    // no-op
  }

  async synthesize(_req: TtsRequest, _signal?: AbortSignal): Promise<ArrayBuffer> {
    throw new TtsError('not-configured', 'CosyVoice TTS provider is not configured');
  }
}

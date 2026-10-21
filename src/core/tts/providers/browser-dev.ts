/**
 * DEV-ONLY PLACEHOLDER — PRD forbids shipping Web Speech/system voices; must be removed or disabled before store release
 */

import { TtsProvider, TtsRequest, TtsError } from '../types';

export class BrowserDevTtsProvider implements TtsProvider {
  id = 'browser';
  displayName = 'Browser SpeechSynthesis (Dev Only)';
  isDevOnly = true;

  async isAvailable(): Promise<boolean> {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  async speak(req: TtsRequest, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new TtsError('aborted', 'TTS request aborted');
    }

    if (!(await this.isAvailable())) {
      throw new TtsError('unavailable', 'SpeechSynthesis not available in this environment');
    }

    return new Promise((resolve, reject) => {
      const synth = window.speechSynthesis;
      synth.cancel();

      const utterance = new SpeechSynthesisUtterance(req.text);
      if (req.lang) {
        utterance.lang = req.lang;
      }
      if (req.rate !== undefined) {
        utterance.rate = req.rate;
      }

      let isDone = false;

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (!isDone) {
          isDone = true;
          synth.cancel();
          cleanup();
          reject(new TtsError('aborted', 'TTS request aborted'));
        }
      };

      signal?.addEventListener('abort', onAbort);

      utterance.onend = () => {
        if (!isDone) {
          isDone = true;
          cleanup();
          resolve();
        }
      };

      utterance.onerror = (e) => {
        if (!isDone) {
          isDone = true;
          cleanup();
          reject(new TtsError('unknown', `SpeechSynthesis error: ${JSON.stringify(e)}`));
        }
      };

      synth.speak(utterance);
    });
  }

  stop(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }
}

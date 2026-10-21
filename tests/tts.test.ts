import { describe, test, expect } from 'vitest';
import { speakText } from '../src/core/tts';

describe('TTS Utility', () => {
  test('rejects or handles when speechSynthesis is absent in Node', async () => {
    await expect(speakText('你好')).rejects.toThrow();
  });
});

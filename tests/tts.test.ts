import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { selectProvider, getProvider, registerProvider } from '../src/core/tts/registry';
import { speak, stop } from '../src/core/tts/index';
import { TtsError, TtsProvider, TtsRequest } from '../src/core/tts/types';
import { CosyVoiceTtsProvider } from '../src/core/tts/providers/cosyvoice';
import { AzureTtsProvider } from '../src/core/tts/providers/azure';
import { BrowserDevTtsProvider } from '../src/core/tts/providers/browser-dev';
import { speakText } from '../src/core/tts';

describe('TTS Module & Registry', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('stub providers (cosyvoice, azure) are unavailable and throw not-configured', async () => {
    const cosy = new CosyVoiceTtsProvider();
    const azure = new AzureTtsProvider();

    expect(await cosy.isAvailable()).toBe(false);
    expect(await azure.isAvailable()).toBe(false);

    await expect(cosy.speak({ text: '你好' })).rejects.toThrow(TtsError);
    await expect(cosy.speak({ text: '你好' })).rejects.toMatchObject({ code: 'not-configured' });

    await expect(azure.speak({ text: '你好' })).rejects.toThrow(TtsError);
    await expect(azure.speak({ text: '你好' })).rejects.toMatchObject({ code: 'not-configured' });

    await expect(cosy.synthesize({ text: '你好' })).rejects.toMatchObject({ code: 'not-configured' });
  });

  test('registry selection logic: allowDevOnly true vs false', async () => {
    // When window.speechSynthesis is not present, browser dev provider is unavailable
    vi.stubGlobal('window', {});

    const p1 = await selectProvider('browser', { allowDevOnly: true });
    expect(p1).toBeNull(); // browser not available without speechSynthesis

    const p2 = await selectProvider('browser', { allowDevOnly: false });
    expect(p2).toBeNull();
  });

  test('registry selection logic with mock speechSynthesis', async () => {
    const mockSynth = {
      cancel: vi.fn(),
      speak: vi.fn(),
    };
    vi.stubGlobal('window', { speechSynthesis: mockSynth });
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string;
      lang = 'zh-CN';
      rate = 1.0;
      onend: (() => void) | null = null;
      onerror: ((e: any) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    });

    // allowDevOnly = true -> returns browser
    const provAllowed = await selectProvider('browser', { allowDevOnly: true });
    expect(provAllowed?.id).toBe('browser');

    // allowDevOnly = false -> browser is devOnly, so selectProvider should return null (or fallback to non-dev if available)
    // Since cosyvoice and azure are unavailable, allowDevOnly=false returns null
    const provDisallowed = await selectProvider('browser', { allowDevOnly: false });
    expect(provDisallowed).toBeNull();
  });

  test('browser-dev speak success and AbortSignal cancellation', async () => {
    let utteranceRef: any = null;
    const mockSynth = {
      cancel: vi.fn(),
      speak: vi.fn((utterance) => {
        utteranceRef = utterance;
        // simulate async end after short delay
        setTimeout(() => {
          utterance.onend?.();
        }, 10);
      }),
    };

    vi.stubGlobal('window', { speechSynthesis: mockSynth });
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string;
      lang = 'zh-CN';
      rate = 1.0;
      onend: (() => void) | null = null;
      onerror: ((e: any) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    });

    const browserProv = new BrowserDevTtsProvider();
    await expect(browserProv.speak({ text: '测试' })).resolves.toBeUndefined();
    expect(mockSynth.speak).toHaveBeenCalled();

    // Test AbortSignal cancellation
    const controller = new AbortController();
    controller.abort();

    await expect(browserProv.speak({ text: '测试' }, controller.signal)).rejects.toMatchObject({
      code: 'aborted',
    });
  });

  test('high-level speak and speakText compatibility shim', async () => {
    const mockSynth = {
      cancel: vi.fn(),
      speak: vi.fn((utterance) => {
        utterance.onend?.();
      }),
    };
    vi.stubGlobal('window', { speechSynthesis: mockSynth });
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    });

    // Mock TTS_ALLOW_DEV_ONLY in test if needed, or register custom available non-dev provider
    class MockNonDevProvider implements TtsProvider {
      id = 'mock-cloud';
      displayName = 'Mock Cloud';
      isDevOnly = false;
      async isAvailable() { return true; }
      async speak() {}
      stop() {}
    }
    registerProvider(new MockNonDevProvider());

    await expect(speak('你好', { provider: 'mock-cloud' })).resolves.toBeUndefined();
    await expect(speakText('你好兼容')).resolves.toBeUndefined();
  });
});

import { describe, test, expect } from 'vitest';
import { getOcrBackend } from '../src/core/ocr/index';
import { BackendOcrClient } from '../src/core/ocr/backend-stub';
import { OcrError } from '../src/core/ocr/types';

describe('OCR Backend Stub & Factory', () => {
  test('getOcrBackend returns null when flags are disabled or unconfigured', () => {
    const backend = getOcrBackend();
    // Default flags have OCR_BACKEND_URL = null and SCANNED_PDF_OCR_ENABLED = false
    expect(backend).toBeNull();
  });

  test('BackendOcrClient throws not-configured when baseUrl is null or enabled is false', async () => {
    const client = new BackendOcrClient(null, false);
    const fakeBytes = new ArrayBuffer(10);

    await expect(
      client.recognizePage({ imageBytes: fakeBytes, mime: 'image/jpeg', lang: 'zh-Hans' })
    ).rejects.toThrow(OcrError);

    await expect(
      client.recognizePage({ imageBytes: fakeBytes, mime: 'image/jpeg', lang: 'zh-Hans' })
    ).rejects.toMatchObject({ code: 'not-configured' });
  });

  test('BackendOcrClient throws aborted when AbortSignal is already aborted', async () => {
    const client = new BackendOcrClient('https://example.com', true);
    const fakeBytes = new ArrayBuffer(10);
    const controller = new AbortController();
    controller.abort();

    await expect(
      client.recognizePage({ imageBytes: fakeBytes, mime: 'image/jpeg', lang: 'zh-Hans' }, controller.signal)
    ).rejects.toMatchObject({ code: 'aborted' });
  });
});

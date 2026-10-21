/**
 * PENDING D-12: Backend OCR Client Stub.
 * When OCR_BACKEND_URL is null or SCANNED_PDF_OCR_ENABLED is false, throws 'not-configured'.
 * Expected Backend Interface (for future implementation):
 * POST {baseUrl}/v1/ocr/page (multipart/form-data with image file, lang) -> JSON OcrPageResult.
 * Authentication: uses zh-ext session cookies/tokens; no API keys stored in extension.
 * Privacy: single page is uploaded only upon explicit user gesture with prior consent notice (PRD 8).
 */

import { OCR_BACKEND_URL, SCANNED_PDF_OCR_ENABLED } from '../../config/flags';
import { OcrBackend, OcrError, OcrPageRequest, OcrPageResult } from './types';

export class BackendOcrClient implements OcrBackend {
  private baseUrl: string | null;
  private enabled: boolean;

  constructor(baseUrl: string | null = OCR_BACKEND_URL, enabled: boolean = SCANNED_PDF_OCR_ENABLED) {
    this.baseUrl = baseUrl;
    this.enabled = enabled;
  }

  async recognizePage(input: OcrPageRequest, signal?: AbortSignal): Promise<OcrPageResult> {
    if (!this.enabled || !this.baseUrl) {
      throw new OcrError('not-configured', 'Scanned PDF OCR backend is not configured or disabled (PENDING D-12).');
    }

    if (signal?.aborted) {
      throw new OcrError('aborted', 'OCR request was aborted.');
    }

    // Expected future implementation sketch:
    // const formData = new FormData();
    // formData.append('image', new Blob([input.imageBytes], { type: input.mime }), 'page.jpg');
    // formData.append('lang', input.lang);
    // const res = await fetch(`${this.baseUrl}/v1/ocr/page`, { method: 'POST', body: formData, signal });
    // ...

    throw new OcrError('not-configured', 'OCR backend connection stub is not implemented.');
  }
}

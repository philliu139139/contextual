/**
 * OCR backend factory according to flags.
 */

import { OCR_BACKEND_URL, SCANNED_PDF_OCR_ENABLED } from '../../config/flags';
import { OcrBackend } from './types';
import { BackendOcrClient } from './backend-stub';

let cachedClient: OcrBackend | null = null;

export function getOcrBackend(): OcrBackend | null {
  if (!SCANNED_PDF_OCR_ENABLED || !OCR_BACKEND_URL) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = new BackendOcrClient(OCR_BACKEND_URL, SCANNED_PDF_OCR_ENABLED);
  }
  return cachedClient;
}

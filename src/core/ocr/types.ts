export type OcrErrorCode = 'not-configured' | 'quota' | 'network' | 'unsupported' | 'aborted';

export class OcrError extends Error {
  code: OcrErrorCode;
  constructor(code: OcrErrorCode, message: string) {
    super(message);
    this.name = 'OcrError';
    this.code = code;
  }
}

export type OcrLang = 'zh-Hans' | 'zh-Hant';

export interface OcrLine {
  text: string;
  bbox: [number, number, number, number]; // [x, y, w, h]
  confidence: number;
}

export interface OcrPageRequest {
  imageBytes: ArrayBuffer;
  mime: 'image/png' | 'image/jpeg';
  lang: OcrLang;
}

export interface OcrPageResult {
  lines: OcrLine[];
  durationMs: number;
}

export interface OcrBackend {
  recognizePage(input: OcrPageRequest, signal?: AbortSignal): Promise<OcrPageResult>;
}

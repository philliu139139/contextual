export type TtsErrorCode = 'unavailable' | 'not-configured' | 'network' | 'aborted' | 'unknown';

export class TtsError extends Error {
  code: TtsErrorCode;

  constructor(code: TtsErrorCode, message?: string) {
    super(message || `TTS error: ${code}`);
    this.name = 'TtsError';
    this.code = code;
  }
}

export interface TtsRequest {
  text: string;
  lang?: 'zh-CN' | 'zh-TW';
  rate?: number;
  voice?: string;
}

export interface TtsProvider {
  id: string;
  displayName: string;
  isDevOnly: boolean;
  isAvailable(): Promise<boolean>;
  speak(req: TtsRequest, signal?: AbortSignal): Promise<void>;
  stop(): void;
  synthesize?(req: TtsRequest, signal?: AbortSignal): Promise<ArrayBuffer>;
}

import { TtsProvider } from './types';
import { BrowserDevTtsProvider } from './providers/browser-dev';
import { CosyVoiceTtsProvider } from './providers/cosyvoice';
import { AzureTtsProvider } from './providers/azure';
import { TTS_PROVIDER, TTS_ALLOW_DEV_ONLY } from '../../config/flags';

const providers: Map<string, TtsProvider> = new Map();

function registerDefaultProviders() {
  const browser = new BrowserDevTtsProvider();
  const cosy = new CosyVoiceTtsProvider();
  const azure = new AzureTtsProvider();

  providers.set(browser.id, browser);
  providers.set(cosy.id, cosy);
  providers.set(azure.id, azure);
}

registerDefaultProviders();

export function registerProvider(provider: TtsProvider): void {
  providers.set(provider.id, provider);
}

export function getProvider(id: string): TtsProvider | undefined {
  return providers.get(id);
}

export function getAllProviders(): TtsProvider[] {
  return Array.from(providers.values());
}

export async function selectProvider(
  preferredId: string = TTS_PROVIDER,
  options?: { allowDevOnly?: boolean }
): Promise<TtsProvider | null> {
  const allowDev = options?.allowDevOnly ?? TTS_ALLOW_DEV_ONLY;

  // 1. Try preferred provider if available
  const preferred = providers.get(preferredId);
  if (preferred) {
    if (!preferred.isDevOnly || allowDev) {
      if (await preferred.isAvailable()) {
        return preferred;
      }
    }
  }

  // 2. Fallback: try other non-dev providers first
  for (const p of providers.values()) {
    if (p.id === preferredId) continue;
    if (!p.isDevOnly) {
      if (await p.isAvailable()) {
        return p;
      }
    }
  }

  // 3. Fallback: try dev-only providers if allowed
  if (allowDev) {
    for (const p of providers.values()) {
      if (p.id === preferredId) continue;
      if (p.isDevOnly) {
        if (await p.isAvailable()) {
          return p;
        }
      }
    }
  }

  return null;
}

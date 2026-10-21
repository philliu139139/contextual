import { describe, test, expect } from 'vitest';
import { DEFAULT_SETTINGS, isSiteEnabled } from '../src/core/settings';

describe('Settings and Site Toggle Logic', () => {
  test('default settings are correct', () => {
    expect(DEFAULT_SETTINGS.enabled).toBe(true);
    expect(DEFAULT_SETTINGS.triggerMode).toBe('hover');
    expect(DEFAULT_SETTINGS.hoverDelay).toBe(300);
  });

  test('isSiteEnabled checks global and disabled sites list', () => {
    const settings = { ...DEFAULT_SETTINGS, disabledSites: ['example.com'] };
    expect(isSiteEnabled('https://example.com/page', settings)).toBe(false);
    expect(isSiteEnabled('https://sub.example.com/page', settings)).toBe(false);
    expect(isSiteEnabled('https://google.com/', settings)).toBe(true);

    const disabledGlobal = { ...settings, enabled: false };
    expect(isSiteEnabled('https://google.com/', disabledGlobal)).toBe(false);
  });
});

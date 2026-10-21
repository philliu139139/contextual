import { describe, test, expect } from 'vitest';
import {
  DEFAULT_SETTINGS,
  hostnameMatchesSite,
  isSiteEnabled,
  normalizeHostname
} from '../src/core/settings';

describe('Settings and Site Toggle Logic', () => {
  test('default settings are correct', () => {
    expect(DEFAULT_SETTINGS.enabled).toBe(true);
    expect(DEFAULT_SETTINGS.triggerMode).toBe('hover');
    expect(DEFAULT_SETTINGS.hoverDelay).toBe(300);
  });

  test('normalizeHostname trims dots and normalizes casing', () => {
    expect(normalizeHostname('  .Sub.Example.COM. ')).toBe('sub.example.com');
  });

  test('hostnameMatchesSite matches exact hostnames and subdomains', () => {
    expect(hostnameMatchesSite('example.com', 'example.com')).toBe(true);
    expect(hostnameMatchesSite('news.example.com', 'example.com')).toBe(true);
    expect(hostnameMatchesSite('badexample.com', 'example.com')).toBe(false);
  });

  test('isSiteEnabled checks settings and disabled sites list pure function', () => {
    const settings = { ...DEFAULT_SETTINGS, disabledSites: ['example.com'] };
    expect(isSiteEnabled(settings, 'example.com')).toBe(false);
    expect(isSiteEnabled(settings, 'sub.example.com')).toBe(false);
    expect(isSiteEnabled(settings, 'google.com')).toBe(true);

    const disabledGlobal = { ...settings, enabled: false };
    expect(isSiteEnabled(disabledGlobal, 'google.com')).toBe(false);
  });
});

import { describe, test, expect } from 'vitest';
import {
  DEFAULT_SETTINGS,
  hostnameMatchesSite,
  isInQuietHours,
  isSiteEnabled,
  isSiteEnabledForUrl,
  normalizeHostname
} from '../src/core/settings';

describe('Settings and Site Toggle Logic', () => {
  test('default settings are correct', () => {
    expect(DEFAULT_SETTINGS.enabled).toBe(true);
    expect(DEFAULT_SETTINGS.triggerMode).toBe('hover');
    expect(DEFAULT_SETTINGS.hoverDelay).toBe(300);
    expect(DEFAULT_SETTINGS.reviewNotificationsEnabled).toBe(false);
    expect(DEFAULT_SETTINGS.quietHoursStart).toBe('22:00');
    expect(DEFAULT_SETTINGS.quietHoursEnd).toBe('08:00');
    expect(DEFAULT_SETTINGS.reviewFrontMode).toBe('word');
    expect(DEFAULT_SETTINGS.subtitleLookupEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.subtitlePauseOnHover).toBe(true);
    expect(DEFAULT_SETTINGS.syncEnabled).toBe(false);
    expect(DEFAULT_SETTINGS.syncAutoEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.syncSourceUrl).toBe(false);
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

  test('isSiteEnabledForUrl keeps extension pages enabled and honors blocked web origins', () => {
    const settings = { ...DEFAULT_SETTINGS, disabledSites: ['example.com'] };
    expect(isSiteEnabledForUrl(settings, 'chrome-extension://abc/pdf/viewer.html')).toBe(true);
    expect(isSiteEnabledForUrl(settings, 'https://example.com/doc.pdf')).toBe(false);
    expect(isSiteEnabledForUrl(settings, 'https://other.test/doc.pdf')).toBe(true);
    expect(isSiteEnabledForUrl({ ...settings, enabled: false }, 'chrome-extension://abc/pdf/viewer.html')).toBe(false);
  });

  test('isInQuietHours handles same-day and overnight ranges', () => {
    const at = (hour: number, minute = 0) => new Date(2026, 9, 21, hour, minute);
    expect(isInQuietHours(at(13, 30), '13:00', '14:00')).toBe(true);
    expect(isInQuietHours(at(14, 0), '13:00', '14:00')).toBe(false);
    expect(isInQuietHours(at(23, 0), '22:00', '08:00')).toBe(true);
    expect(isInQuietHours(at(7, 59), '22:00', '08:00')).toBe(true);
    expect(isInQuietHours(at(8, 0), '22:00', '08:00')).toBe(false);
    expect(isInQuietHours(at(12, 0), '22:00', '08:00')).toBe(false);
    expect(isInQuietHours(at(12, 0), 'bad', '08:00')).toBe(false);
  });
});

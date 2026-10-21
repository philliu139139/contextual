import { describe, expect, test } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import {
  NOTIFICATION_THROTTLE_MS,
  formatBadge,
  shouldNotify
} from '../src/core/review/reminders';

describe('review reminders', () => {
  test('formatBadge clears zero and caps values above 99', () => {
    expect(formatBadge(0)).toBe('');
    expect(formatBadge(-1)).toBe('');
    expect(formatBadge(1)).toBe('1');
    expect(formatBadge(99)).toBe('99');
    expect(formatBadge(100)).toBe('99+');
  });

  test('shouldNotify respects the setting, due count, and quiet hours', () => {
    const daytime = new Date(2026, 9, 21, 12, 0);
    expect(shouldNotify(daytime, null, 3, DEFAULT_SETTINGS)).toBe(false);

    const enabled = { ...DEFAULT_SETTINGS, reviewNotificationsEnabled: true };
    expect(shouldNotify(daytime, null, 0, enabled)).toBe(false);
    expect(shouldNotify(new Date(2026, 9, 21, 23, 0), null, 3, enabled)).toBe(false);
    expect(shouldNotify(daytime, null, 3, enabled)).toBe(true);
  });

  test('shouldNotify throttles reminders for one hour', () => {
    const settings = { ...DEFAULT_SETTINGS, reviewNotificationsEnabled: true };
    const now = new Date(2026, 9, 21, 12, 0);
    const justNotified = now.getTime() - NOTIFICATION_THROTTLE_MS + 1;
    const oneHourAgo = now.getTime() - NOTIFICATION_THROTTLE_MS;

    expect(shouldNotify(now, justNotified, 2, settings)).toBe(false);
    expect(shouldNotify(now, oneHourAgo, 2, settings)).toBe(true);
  });
});

import { isInQuietHours } from '../settings';

export const NOTIFICATION_THROTTLE_MS = 60 * 60 * 1000;

export interface ReviewNotificationSettings {
  reviewNotificationsEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
}

export function formatBadge(due: number): string {
  if (!Number.isFinite(due) || due <= 0) return '';
  if (due > 99) return '99+';
  return String(Math.floor(due));
}

export function shouldNotify(
  now: Date,
  lastNotifiedAt: number | null,
  due: number,
  settings: ReviewNotificationSettings
): boolean {
  if (!settings.reviewNotificationsEnabled || due <= 0) return false;
  if (isInQuietHours(now, settings.quietHoursStart, settings.quietHoursEnd)) return false;
  if (lastNotifiedAt === null || !Number.isFinite(lastNotifiedAt)) return true;
  return now.getTime() - lastNotifiedAt >= NOTIFICATION_THROTTLE_MS;
}

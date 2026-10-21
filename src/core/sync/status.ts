import type { UiLanguage } from '../settings';
import { t } from '../i18n';
import type { SyncStatus } from './sync';

export function syncStatusText(status: SyncStatus, lang: UiLanguage): string {
  switch (status.state) {
    case 'unavailable':
      return t('syncUnavailable', lang);
    case 'reauth_required':
      return t('syncNeedsLogin', lang);
    case 'syncing':
      return t('syncInProgress', lang);
    case 'offline':
      return t('syncOffline', lang);
    case 'error':
      return t('syncError', lang);
    case 'idle':
      return status.lastSyncedAt
        ? t('syncLastSynced', lang).replace(
            '{time}',
            new Date(status.lastSyncedAt).toLocaleString()
          )
        : t('syncReady', lang);
    default:
      return t('syncSignedOut', lang);
  }
}

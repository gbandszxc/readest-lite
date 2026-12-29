import { formatSyncTimeFromNow } from '@/utils/time';
import type { TranslationFunc } from '@/hooks/useTranslation';

/**
 * Status-line derivation for the single WebDAV sync row. Pure function so the
 * row-state matrix is unit-tested and every user-visible string is enumerated
 * here (one place for the /i18n extraction), never improvised at the call site.
 */

export interface WebDAVRowInputs {
  /** WebDAV sync is switched on. */
  enabled: boolean;
  /** A server URL and username are saved. */
  configured: boolean;
  syncing: boolean;
  lastSyncedAt?: number;
  /** Last terminal sync error, from fileSyncStore. */
  lastError?: string | null;
}

export const getWebDAVRowStatus = (_: TranslationFunc, s: WebDAVRowInputs): string => {
  if (!s.enabled) return s.configured ? _('Disconnected') : _('Not connected');
  if (s.syncing) return _('Syncing…');
  if (s.lastError) return _('Sync failed');
  if (!s.configured) return _('Not connected');
  if (s.lastSyncedAt) return _('Synced {{time}}', { time: formatSyncTimeFromNow(s.lastSyncedAt) });
  return _('Connected');
};

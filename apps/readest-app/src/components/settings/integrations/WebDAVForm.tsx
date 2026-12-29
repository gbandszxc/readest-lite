import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { MdVisibility, MdVisibilityOff } from 'react-icons/md';
import { useEnv } from '@/context/EnvContext';
import { useTranslation, type TranslationFunc } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { eventDispatcher } from '@/utils/event';
import {
  checkConnection,
  normalizeRootPath,
  WebDAVConnectResult,
} from '@/services/sync/providers/webdav/client';
import { buildWebDAVConnectSettings } from '@/services/sync/providers/webdav/connectSettings';
import { buildBasePath, SYNC_BASE_DIR } from '@/services/sync/file/layout';
import {
  BoxedList,
  NavigationRow,
  SettingsInput,
  SettingsRow,
  SettingsSelect,
} from '../primitives';
import FileSyncForm from './FileSyncForm';
import WebDAVBrowsePane from './WebDAVBrowsePane';
import { forgetCloudProviderConnection, persistCloudProviderEnabled } from './cloudSync';

const DEFAULT_FOLDER = 'readest';
const NUTSTORE_URL = 'https://dav.jianguoyun.com/dav/';

const splitDirectory = (value: string) => {
  const parts = value.trim().split('/').filter(Boolean);
  if (
    !parts.length ||
    parts.some((part) => /^(?:\.|%2e){1,2}$/i.test(part) || /\\|%2f|%5c/i.test(part))
  )
    return null;
  const syncFolder = parts.pop()!;
  return { rootPath: normalizeRootPath(parts.join('/')), syncFolder };
};

/**
 * Translate a connection-probe failure into a user-facing string. Each branch is
 * a literal `_('...')` call so the i18next-scanner picks the keys up.
 */
const formatConnectError = (_: TranslationFunc, result: WebDAVConnectResult): string => {
  switch (result.code) {
    case 'SERVER_URL_REQUIRED':
      return _('Server URL is required');
    case 'AUTH_FAILED':
      return _('Authentication failed');
    case 'NOT_DIRECTORY':
      return _('The sync path is not a folder');
    case 'ROOT_NOT_FOUND':
      return _('Root directory not found');
    case 'UNEXPECTED_STATUS':
      return _('Unexpected server response (status {{status}})', { status: result.status ?? 0 });
    case 'NETWORK':
    default:
      return result.message ? `${_('Network error')}: ${result.message}` : _('Network error');
  }
};

/**
 * WebDAV sync panel, embedded in the Integrations WebDAV Sync sub-page (which
 * owns the header). Shows the connection form (with Test Connection and Save),
 * then the sync controls + optional server browser when a connection is active.
 */
const WebDAVForm = ({
  managing = false,
  onManage,
}: {
  managing?: boolean;
  onManage?: () => void;
}) => {
  const _ = useTranslation();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { envConfig, appService } = useEnv();

  const stored = settings.webdav;
  const isActive = !!stored?.enabled;
  const hasSavedConnection = !!(stored?.serverUrl || stored?.username || stored?.password);

  const [url, setUrl] = useState(stored?.serverUrl || '');
  const [username, setUsername] = useState(stored?.username || '');
  const [password, setPassword] = useState(stored?.password || '');
  const [directory, setDirectory] = useState(() =>
    hasSavedConnection
      ? [stored?.rootPath, stored?.syncFolder || SYNC_BASE_DIR]
          .join('/')
          .split('/')
          .filter(Boolean)
          .join('/')
      : DEFAULT_FOLDER,
  );
  const folder = splitDirectory(directory);
  const presets = [
    { value: '', label: _('Custom') },
    { value: NUTSTORE_URL, label: _('Nutstore') },
    { value: 'https://app.koofr.net/dav/Koofr', label: 'Koofr' },
    { value: 'https://webdav.pcloud.com', label: 'pCloud (US)' },
    { value: 'https://ewebdav.pcloud.com', label: 'pCloud (EU)' },
  ];
  const preset = presets.find(
    (item) => item.value.replace(/\/+$/, '') === url.trim().replace(/\/+$/, ''),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isForgetting, setIsForgetting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showBrowse, setShowBrowse] = useState(false);

  // Drop the drafts once the saved connection is gone, whether this window,
  // another window or another device forgot it: useState keeps its initial
  // values, and Save would otherwise persist the forgotten server again.
  useEffect(() => {
    if (hasSavedConnection) return;
    setUrl('');
    setUsername('');
    setPassword('');
    setDirectory(DEFAULT_FOLDER);
    setShowPassword(false);
    setShowBrowse(false);
  }, [hasSavedConnection]);

  const handleTest = async () => {
    if (!url.trim() || !username || !folder || busy) return;
    setIsTesting(true);
    const result = await checkConnection(
      { serverUrl: url.trim(), username, password },
      buildBasePath({ parent: folder.rootPath, folder: folder.syncFolder }),
    );
    setIsTesting(false);
    if (result.success) {
      eventDispatcher.dispatch('toast', { type: 'info', message: _('Connection successful') });
    } else {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: `${_('Failed to connect')}: ${formatConnectError(_, result)}`,
      });
    }
  };

  const handleSave = async () => {
    if (!url.trim() || !username || !folder || busy) return;
    setIsSaving(true);
    const result = await checkConnection(
      { serverUrl: url.trim(), username, password },
      buildBasePath({ parent: folder.rootPath, folder: folder.syncFolder }),
      stored?.strategy !== 'receive',
    );
    if (!result.success) {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: `${_('Failed to connect')}: ${formatConnectError(_, result)}`,
      });
      setIsSaving(false);
      return;
    }
    await persistCloudProviderEnabled(envConfig, 'webdav', true, (s) => ({
      ...s,
      webdav: buildWebDAVConnectSettings(s.webdav, {
        serverUrl: url,
        username,
        password,
        ...folder,
      }),
    }));
    setIsSaving(false);
    eventDispatcher.dispatch('toast', { type: 'info', message: _('Connected') });
  };

  const handleDisconnect = async () => {
    await persistCloudProviderEnabled(envConfig, 'webdav', false);
    setShowPassword(false);
    eventDispatcher.dispatch('toast', { type: 'info', message: _('Disconnected') });
  };

  const handleForget = async () => {
    const confirmed = await appService?.ask(
      _(
        'Forget this WebDAV server? Its address and login are removed from this device. Files on the server are not touched.',
      ),
    );
    if (!confirmed) return;
    setIsForgetting(true);
    try {
      await forgetCloudProviderConnection(envConfig, 'webdav');
    } finally {
      setIsForgetting(false);
    }
  };

  const persistWebdav = async (patch: Partial<typeof stored>) => {
    const latest = useSettingsStore.getState().settings;
    const next = { ...latest, webdav: { ...latest.webdav, ...patch } };
    setSettings(next);
    await saveSettings(envConfig, next);
  };

  if (managing) {
    return <FileSyncForm kind='webdav' stored={stored ?? {}} persist={persistWebdav} />;
  }

  const busy = isSaving || isTesting || isForgetting;
  const canSubmit = !!url.trim() && !!username && !!folder && !busy;

  return (
    <div className='space-y-5'>
      {onManage && (
        <BoxedList>
          <NavigationRow title={_('Manage Sync')} onClick={onManage} />
        </BoxedList>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
      >
        <BoxedList
          title={_('Connection')}
          data-setting-id='settings.integrations.webdav.connection'
        >
          <SettingsRow label={_('Provider')}>
            <SettingsSelect
              ariaLabel={_('Provider')}
              options={presets}
              value={preset?.value ?? ''}
              disabled={busy}
              onChange={(e) => {
                setUrl(e.target.value);
                setPassword('');
                setShowPassword(false);
              }}
            />
          </SettingsRow>
          <SettingsRow label={_('Server URL')}>
            <SettingsInput
              id='webdav-server-url'
              aria-label={_('Server URL')}
              type='text'
              placeholder='https://dav.example.com'
              dir='ltr'
              className='rtl:text-right'
              spellCheck='false'
              value={url}
              onChange={(e) => {
                if (password && e.target.value.trim() !== url.trim()) setPassword('');
                setUrl(e.target.value);
              }}
            />
          </SettingsRow>
          <SettingsRow label={_('Username')}>
            <SettingsInput
              id='webdav-username'
              aria-label={_('Username')}
              type='text'
              placeholder={_('Your Username')}
              spellCheck='false'
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete='username'
            />
          </SettingsRow>
          <SettingsRow label={_('Password')}>
            <SettingsInput
              id='webdav-password'
              aria-label={_('Password')}
              type={showPassword ? 'text' : 'password'}
              placeholder={preset?.value === NUTSTORE_URL ? _('App password') : _('Your Password')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete='current-password'
            />
            <button
              type='button'
              onClick={() => setShowPassword((v) => !v)}
              className={clsx(
                'text-base-content/60 hover:text-base-content',
                'hover:bg-base-200/60 flex h-9 w-9 shrink-0 items-center justify-center rounded-md',
                'transition-colors duration-150',
                'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2',
              )}
              aria-label={showPassword ? _('Hide password') : _('Show password')}
              title={showPassword ? _('Hide password') : _('Show password')}
            >
              {showPassword ? (
                <MdVisibilityOff className='h-4 w-4' />
              ) : (
                <MdVisibility className='h-4 w-4' />
              )}
            </button>
          </SettingsRow>
          <SettingsRow label={_('Sync folder')}>
            <SettingsInput
              id='webdav-root'
              aria-label={_('Sync folder')}
              type='text'
              placeholder={DEFAULT_FOLDER}
              dir='ltr'
              className='rtl:text-right'
              spellCheck='false'
              value={directory}
              aria-invalid={!folder}
              onChange={(e) => setDirectory(e.target.value)}
            />
          </SettingsRow>
          <div className='flex flex-wrap items-center justify-end gap-2 pe-4 py-3'>
            {hasSavedConnection && (
              <button
                type='button'
                onClick={() => void handleForget()}
                disabled={busy}
                className={clsx(
                  'text-error me-auto min-h-11 min-w-11 cursor-pointer text-sm',
                  'focus-visible:outline-2 focus-visible:outline-offset-2',
                  'disabled:cursor-not-allowed disabled:opacity-50',
                )}
              >
                {_('Forget')}
              </button>
            )}
            <button
              type='button'
              onClick={() => void handleTest()}
              disabled={!canSubmit}
              className={clsx(
                'btn btn-ghost eink-bordered h-10 min-h-10 rounded-lg px-4 text-sm font-medium',
                busy && 'opacity-60',
              )}
            >
              {isTesting ? (
                <span className='loading loading-spinner loading-sm' />
              ) : (
                _('Test Connection')
              )}
            </button>
            <button
              type='submit'
              disabled={!canSubmit}
              className={clsx(
                'btn btn-contrast',
                'h-10 min-h-10 rounded-lg border-0 px-5 text-sm font-medium',
                'focus-visible:ring-base-content/40 focus-visible:outline-hidden focus-visible:ring-2',
                isSaving && 'opacity-60',
              )}
            >
              {isSaving ? <span className='loading loading-spinner loading-sm' /> : _('Save')}
            </button>
          </div>
        </BoxedList>
      </form>

      {isActive && (
        <>
          <div className='flex flex-wrap justify-end gap-2 px-4'>
            <button
              type='button'
              onClick={() => setShowBrowse((v) => !v)}
              aria-expanded={showBrowse}
              className='btn btn-ghost eink-bordered h-9 min-h-9 rounded-lg px-3 text-sm font-medium'
            >
              {_('Browse server')}
            </button>
            <button
              type='button'
              onClick={() => void handleDisconnect()}
              disabled={busy}
              className={clsx(
                'btn btn-ghost eink-bordered text-error h-9 min-h-9 rounded-lg px-3 text-sm font-medium',
                busy && 'opacity-60',
              )}
            >
              {_('Disconnect')}
            </button>
          </div>
          {showBrowse && (
            <WebDAVBrowsePane
              key={JSON.stringify([stored.serverUrl, stored.rootPath, stored.syncFolder])}
              settings={stored}
              onUpdateSettings={persistWebdav}
            />
          )}
        </>
      )}
    </div>
  );
};

export default WebDAVForm;

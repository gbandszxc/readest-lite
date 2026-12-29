import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { MdChevronRight } from 'react-icons/md';
import { PiSparkle } from 'react-icons/pi';
import { RiWifiLine, RiCloudLine, RiAlertLine, RiInformationLine } from 'react-icons/ri';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useLocalSendStore } from '@/store/localsendStore';
import { isTauriAppPlatform } from '@/services/environment';
import {
  getLocalSendAlias,
  isLocalSendEnabled,
  setLocalSendEnabled,
} from '@/services/localsend/devicePrefs';
import { eventDispatcher } from '@/utils/event';
import LocalSendForm from './integrations/LocalSendForm';
import WebDAVForm from './integrations/WebDAVForm';
import { getWebDAVRowStatus } from './integrations/cloudSyncStatus';
import { getConnectorHealth } from '@/services/sync/dataFlow/log';
import DataFlowPage from './integrations/DataFlowPage';
import { useFlowConnectors, useFlowState } from './integrations/useFlowConnectors';
import AIServices from './AIServices';
import AIServicesRow from './AIServicesRow';
import SubPageHeader from './SubPageHeader';
import { BoxedList, NavigationRow, SectionTitle, SettingLabel } from './primitives';

const SUB_PAGES = ['webdav', 'manage-sync', 'localsend', 'ai-services', 'data-flow'] as const;
type SubPage = (typeof SUB_PAGES)[number];

const IntegrationsPanel: React.FC = () => {
  const _ = useTranslation();
  const { settings, requestedSubPage, setRequestedSubPage } = useSettingsStore();
  // The device name Nearby BookDrop announces once its service is running,
  // so the integrations row can show it in place of a bare "On".
  const localSendAlias = useLocalSendStore((s) => s.status?.alias);
  // Toggled inline here or on the BookDrop sub-page; both announce the change
  // with `localsend-prefs-changed`, which also starts/stops the service.
  const [localSendEnabled, setLocalSendEnabledState] = useState(isLocalSendEnabled);
  useEffect(() => {
    const onPrefsChanged = () => setLocalSendEnabledState(isLocalSendEnabled());
    eventDispatcher.on('localsend-prefs-changed', onPrefsChanged);
    return () => eventDispatcher.off('localsend-prefs-changed', onPrefsChanged);
  }, []);
  // Surface a library-wide WebDAV sync that's mid-flight in the row's status
  // line so the run isn't lost when the user backs out of the sub-page.
  const isWebDAVSyncing = useFileSyncStore((s) => s.byKind.webdav?.isSyncing ?? false);
  const webdavLastError = useFileSyncStore((s) => s.lastErrorByKind.webdav);

  const [subPage, setSubPage] = useState<SubPage | null>(null);
  const flowConnectors = useFlowConnectors();
  const flowState = useFlowState();

  // Deep-link consumption: when a caller sets `requestedSubPage` before opening
  // the dialog, drill straight into that sub-page on mount and clear it. The
  // legacy unified `cloudsync` alias still opens WebDAV.
  useEffect(() => {
    if (!requestedSubPage) return;
    const target = requestedSubPage === 'cloudsync' ? 'webdav' : (requestedSubPage as SubPage);
    if (target && SUB_PAGES.includes(target)) {
      setSubPage(target);
    }
    setRequestedSubPage(null);
  }, [requestedSubPage, setRequestedSubPage]);

  if (subPage === 'webdav' || subPage === 'manage-sync') {
    const managing = subPage === 'manage-sync';
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={managing ? _('WebDAV Sync') : _('Integrations')}
          currentLabel={managing ? _('Manage Sync') : _('WebDAV Sync')}
          description={_('Sync books, reading progress, notes and fonts to your own WebDAV server')}
          onBack={() => setSubPage(managing ? 'webdav' : null)}
        />
        <WebDAVForm managing={managing} onManage={() => setSubPage('manage-sync')} />
      </div>
    );
  }
  if (subPage === 'ai-services')
    return <AIServices parentLabel={_('Integrations')} onBack={() => setSubPage(null)} />;
  if (subPage === 'localsend')
    return (
      <div className='my-4 w-full'>
        <LocalSendForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'data-flow')
    return (
      <DataFlowPage
        onBack={() => setSubPage(null)}
        onOpenSettings={(id) => {
          if (id === 'webdav') setSubPage('webdav');
        }}
      />
    );

  const flowProblems = flowConnectors.filter(
    ({ id }) => getConnectorHealth(flowState, id) === 'failed',
  ).length;
  const flowLabel =
    flowProblems > 0
      ? `${_('Data Flow')}: ${_('Needs attention')}: ${flowProblems}`
      : _('Data Flow');

  const webdavConfigured = !!(settings.webdav?.serverUrl && settings.webdav?.username);
  const webdavStatus = getWebDAVRowStatus(_, {
    enabled: !!settings.webdav?.enabled,
    configured: webdavConfigured,
    syncing: isWebDAVSyncing,
    lastError: webdavLastError,
  });

  const localSendName = localSendAlias || getLocalSendAlias();
  const localSendStatus = !localSendEnabled
    ? _('Off')
    : localSendName
      ? _('Visible as {{name}}', { name: localSendName })
      : _('On');

  const toggleLocalSend = (next: boolean) => {
    setLocalSendEnabled(next);
    eventDispatcher.dispatch('localsend-prefs-changed', {});
  };

  return (
    <div className='my-4 w-full space-y-6'>
      <div className='w-full px-4'>
        <div className='mb-1.5 flex items-center justify-between gap-2'>
          <h2 className='text-lg font-semibold tracking-tight'>{_('Integrations')}</h2>
          <button
            type='button'
            title={flowLabel}
            aria-label={flowLabel}
            onClick={() => setSubPage('data-flow')}
            className='btn btn-ghost touch-target h-8 min-h-8 shrink-0 gap-1 rounded-full px-1.5 font-normal'
          >
            {flowProblems > 0 ? (
              <RiAlertLine aria-hidden='true' className='h-4 w-4' />
            ) : (
              <RiInformationLine aria-hidden='true' className='h-4 w-4' />
            )}
            {flowProblems > 0 && <span className='text-sm tabular-nums'>{flowProblems}</span>}
          </button>
        </div>
      </div>

      {/* Nearby BookDrop is the one integration that is on by default, and it
          listens on the local network, so it leads the panel (#6360). */}
      {isTauriAppPlatform() && (
        <div className='w-full' data-setting-id='settings.integrations.localsend'>
          <SectionTitle className='mb-2'>{_('Local Network')}</SectionTitle>
          <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
            <BookDropRow
              status={localSendStatus}
              checked={localSendEnabled}
              onToggle={toggleLocalSend}
              onOpen={() => setSubPage('localsend')}
            />
          </div>
        </div>
      )}

      <BoxedList title={_('Cloud Sync')} data-setting-id='settings.integrations.cloudSync'>
        <NavigationRow
          icon={RiCloudLine}
          title={_('WebDAV Sync')}
          status={webdavStatus}
          onClick={() => setSubPage('webdav')}
        />
      </BoxedList>

      <BoxedList title={_('AI')} data-setting-id='settings.integrations.aiServices'>
        <AIServicesRow icon={PiSparkle} onOpen={() => setSubPage('ai-services')} />
      </BoxedList>
    </div>
  );
};

interface BookDropRowProps {
  status: string;
  checked: boolean;
  onToggle: (next: boolean) => void;
  onOpen: () => void;
}

const BookDropRow: React.FC<BookDropRowProps> = ({ status, checked, onToggle, onOpen }) => {
  const _ = useTranslation();
  return (
    <div className='group flex w-full items-center gap-3 px-4 py-3'>
      <button
        type='button'
        onClick={onOpen}
        className={clsx(
          'flex min-w-0 flex-1 items-center gap-3 text-start',
          'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset',
        )}
      >
        <span
          className={clsx(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
            'bg-base-200 text-base-content/70',
            'transition-colors duration-150',
            'group-hover:bg-base-300/70',
          )}
        >
          <RiWifiLine className='h-5 w-5' />
        </span>
        <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
          <SettingLabel>{_('Nearby BookDrop')}</SettingLabel>
          <span className='text-base-content/65 truncate text-[0.85em]'>{status}</span>
        </div>
      </button>
      <input
        type='checkbox'
        className='checkbox checkbox-sm shrink-0'
        checked={checked}
        onChange={(e) => onToggle(e.target.checked)}
        aria-label={_('Enable Nearby BookDrop')}
        title={_('Enable Nearby BookDrop')}
      />
      <button
        type='button'
        onClick={onOpen}
        aria-label={_('Nearby BookDrop')}
        className={clsx(
          'text-base-content/50 hover:text-base-content/80 shrink-0 rounded-sm',
          'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2',
        )}
      >
        <MdChevronRight className='h-5 w-5 rtl:-scale-x-100' />
      </button>
    </div>
  );
};

export default IntegrationsPanel;

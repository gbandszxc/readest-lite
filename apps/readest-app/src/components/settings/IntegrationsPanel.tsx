import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { MdChevronRight } from 'react-icons/md';
import { PiSparkle } from 'react-icons/pi';
import {
  RiBookOpenLine,
  RiRssLine,
  RiBookReadLine,
  RiBook3Line,
  RiBookmark3Line,
  RiBookMarkedLine,
  RiBookletLine,
  RiFileList3Line,
  RiMarkdownLine,
  RiWifiLine,
  RiCloudLine,
  RiHeadphoneLine,
  RiAlertLine,
  RiInformationLine,
} from 'react-icons/ri';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { useABSServerStore } from '@/store/absServerStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useLocalSendStore } from '@/store/localsendStore';
import { CatalogManager } from '@/app/opds/components/CatalogManager';
import { isTauriAppPlatform } from '@/services/environment';
import { canSignInToAniList } from '@/services/anilist/anilistOAuth';
import {
  getLocalSendAlias,
  isLocalSendEnabled,
  setLocalSendEnabled,
} from '@/services/localsend/devicePrefs';
import { eventDispatcher } from '@/utils/event';
import ABSForm from './integrations/ABSForm';
import ReadwiseForm from './integrations/ReadwiseForm';
import HardcoverForm from './integrations/HardcoverForm';
import PageboundForm from './integrations/PageboundForm';
import NeoDBForm from './integrations/NeoDBForm';
import AniListForm from './integrations/AniListForm';
import NotionForm from './integrations/NotionForm';
import ObsidianForm from './integrations/ObsidianForm';
import LocalSendForm from './integrations/LocalSendForm';
import WebDAVForm from './integrations/WebDAVForm';
import { getWebDAVRowStatus } from './integrations/cloudSyncStatus';
import { getConnectorHealth } from '@/services/sync/dataFlow/log';
import DataFlowPage from './integrations/DataFlowPage';
import { useFlowConnectors, useFlowState } from './integrations/useFlowConnectors';
import AIServices from './AIServices';
import AIServicesRow from './AIServicesRow';
import SubPageHeader from './SubPageHeader';
import { BoxedList, NavigationRow, SectionTitle, SettingLabel, Tips } from './primitives';

type SubPage =
  | 'webdav'
  | 'readwise'
  | 'hardcover'
  | 'pagebound'
  | 'neodb'
  | 'anilist'
  | 'notion'
  | 'obsidian'
  | 'opds'
  | 'audiobookshelf'
  | 'localsend'
  | 'ai-services'
  | 'data-flow'
  | null;

const SUB_PAGES: SubPage[] = [
  'webdav',
  'readwise',
  'hardcover',
  'pagebound',
  'neodb',
  'anilist',
  'notion',
  'obsidian',
  'opds',
  'audiobookshelf',
  'localsend',
  'ai-services',
  'data-flow',
];

/**
 * Integrations panel — single point of discovery for external service config:
 * WebDAV Sync, Readwise, Hardcover, OPDS Catalogs and more.
 *
 * Pattern: boxed list of NavigationRows. Each row pushes the panel into an
 * inline sub-page (with breadcrumb back-navigation matching the Dictionaries
 * pattern) — no nested modals.
 */
const IntegrationsPanel: React.FC = () => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings, requestedSubPage, setRequestedSubPage } = useSettingsStore();
  const opdsCatalogs = useCustomOPDSStore((s) => s.catalogs);
  const opdsCount = opdsCatalogs.filter((c) => !c.deletedAt).length;
  const absServers = useABSServerStore((s) => s.servers);
  const absCount = absServers.filter((s) => !s.deletedAt).length;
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

  const [subPage, setSubPage] = useState<SubPage>(null);
  const flowConnectors = useFlowConnectors();
  const flowState = useFlowState();

  // Hydrate the OPDS store from settings so the row's catalog count is
  // accurate on first open.
  useEffect(() => {
    void useCustomOPDSStore.getState().loadCustomOPDSCatalogs(envConfig);
  }, [envConfig]);

  // Same hydration as above, for the Audiobookshelf server list.
  useEffect(() => {
    void useABSServerStore.getState().loadABSServers(envConfig);
  }, [envConfig]);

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

  if (subPage === 'webdav')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('WebDAV Sync')}
          description={_('Sync books, reading progress, notes and fonts to your own WebDAV server')}
          onBack={() => setSubPage(null)}
        />
        <WebDAVForm />
      </div>
    );
  if (subPage === 'ai-services')
    return <AIServices parentLabel={_('Integrations')} onBack={() => setSubPage(null)} />;
  if (subPage === 'localsend')
    return (
      <div className='my-4 w-full'>
        <LocalSendForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'readwise')
    return (
      <div className='my-4 w-full'>
        <ReadwiseForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'hardcover')
    return (
      <div className='my-4 w-full'>
        <HardcoverForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'pagebound')
    return (
      <div className='my-4 w-full'>
        <PageboundForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'neodb')
    return (
      <div className='my-4 w-full'>
        <NeoDBForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'anilist')
    return (
      <div className='my-4 w-full'>
        <AniListForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'notion')
    return (
      <div className='my-4 w-full'>
        <NotionForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'obsidian')
    return (
      <div className='my-4 w-full'>
        <ObsidianForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'opds')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('OPDS Catalogs')}
          description={_('Browse and download books from online catalogs.')}
          onBack={() => setSubPage(null)}
        />
        <CatalogManager inSubPage />
      </div>
    );
  if (subPage === 'audiobookshelf')
    return (
      <div className='my-4 w-full'>
        <ABSForm onBack={() => setSubPage(null)} />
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

  const readwiseStatus = settings.readwise?.enabled ? _('Connected') : _('Not connected');
  const hardcoverStatus = settings.hardcover?.enabled ? _('Connected') : _('Not connected');
  const pageboundStatus =
    settings.pagebound?.enabled && settings.pagebound.refreshToken
      ? _('Connected')
      : _('Not connected');
  const neodbStatus =
    settings.neodb?.enabled && settings.neodb.accessToken
      ? _('Connected as {{user}}', { user: settings.neodb.username })
      : _('Not connected');
  const anilistStatus =
    settings.anilist?.enabled && settings.anilist.accessToken
      ? _('Connected as {{user}}', { user: settings.anilist.username })
      : _('Not connected');
  const notionStatus =
    settings.notion?.enabled && settings.notion.accessToken && settings.notion.databaseId
      ? _('Connected')
      : _('Not connected');
  const obsidianStatus =
    settings.obsidian?.enabled && settings.obsidian.folder ? _('On') : _('Off');

  const webdavConfigured = !!(settings.webdav?.serverUrl && settings.webdav?.username);
  const webdavStatus = getWebDAVRowStatus(_, {
    enabled: !!settings.webdav?.enabled,
    configured: webdavConfigured,
    syncing: isWebDAVSyncing,
    lastError: webdavLastError,
  });

  const opdsStatus =
    opdsCount > 0 ? _('{{count}} catalog', { count: opdsCount }) : _('No catalogs');
  const absStatus = absCount > 0 ? _('{{count}} server', { count: absCount }) : _('No servers');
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
        <p className='text-base-content/70 text-sm leading-relaxed'>
          {_('Connect Readest to external services for sync, highlights, and catalogs.')}
        </p>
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

      <div className='w-full' data-setting-id='settings.integrations.cloudSync'>
        <SectionTitle className='mb-2'>{_('Cloud Sync')}</SectionTitle>
        <div className='card eink-bordered border-base-200 bg-base-100 border'>
          <WebDAVRow status={webdavStatus} onClick={() => setSubPage('webdav')} />
        </div>
      </div>

      <div className='w-full' data-setting-id='settings.integrations.sync'>
        <SectionTitle className='mb-2'>{_('Reading Sync')}</SectionTitle>
        <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
          <div className='divide-base-200 divide-y'>
            <IntegrationRow
              icon={RiBookReadLine}
              title={_('Readwise')}
              status={readwiseStatus}
              onClick={() => setSubPage('readwise')}
            />
            <IntegrationRow
              icon={RiBook3Line}
              title={_('Hardcover')}
              status={hardcoverStatus}
              onClick={() => setSubPage('hardcover')}
            />
            {/* Pagebound's API sends no CORS headers, so only native HTTP reaches it. */}
            {isTauriAppPlatform() && (
              <IntegrationRow
                icon={RiBookmark3Line}
                title={_('Pagebound')}
                status={pageboundStatus}
                onClick={() => setSubPage('pagebound')}
              />
            )}
            <IntegrationRow
              icon={RiBookMarkedLine}
              title={_('NeoDB')}
              status={neodbStatus}
              onClick={() => setSubPage('neodb')}
            />
            {canSignInToAniList() && (
              <IntegrationRow
                icon={RiBookletLine}
                title={_('AniList')}
                status={anilistStatus}
                onClick={() => setSubPage('anilist')}
              />
            )}
            <IntegrationRow
              icon={RiFileList3Line}
              title={_('Notion')}
              status={notionStatus}
              onClick={() => setSubPage('notion')}
            />
            {/* Writes into a local vault folder: desktop and Android only for now. */}
            {(appService?.isDesktopApp || appService?.isAndroidApp) && (
              <IntegrationRow
                icon={RiMarkdownLine}
                title={_('Obsidian')}
                status={obsidianStatus}
                onClick={() => setSubPage('obsidian')}
              />
            )}
          </div>
        </div>
      </div>

      <div className='w-full' data-setting-id='settings.integrations.catalogs'>
        <SectionTitle className='mb-2'>{_('Content Sources')}</SectionTitle>
        <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
          <div className='divide-base-200 divide-y'>
            <IntegrationRow
              icon={RiRssLine}
              title={_('OPDS Catalogs')}
              status={opdsStatus}
              onClick={() => setSubPage('opds')}
            />
            <IntegrationRow
              icon={RiHeadphoneLine}
              title={_('Audiobookshelf')}
              status={absStatus}
              onClick={() => setSubPage('audiobookshelf')}
            />
          </div>
        </div>
      </div>

      <BoxedList title={_('AI')} data-setting-id='settings.integrations.aiServices'>
        <AIServicesRow icon={PiSparkle} onOpen={() => setSubPage('ai-services')} />
      </BoxedList>
    </div>
  );
};

interface WebDAVRowProps {
  status: string;
  onClick: () => void;
}

/** The single WebDAV sync card/row: status at a glance, opens the WebDAV sub-page. */
const WebDAVRow: React.FC<WebDAVRowProps> = ({ status, onClick }) => {
  const _ = useTranslation();
  return (
    <button
      type='button'
      onClick={onClick}
      className={clsx(
        'group flex w-full items-center gap-3 px-4 py-3 text-start',
        'transition-colors duration-150',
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
        <RiCloudLine className='h-5 w-5' />
      </span>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <SettingLabel>{_('WebDAV Sync')}</SettingLabel>
        <span className='text-base-content/65 text-[0.85em] leading-snug'>
          {_('Sync books, reading progress, notes and fonts to your own WebDAV server.')}
        </span>
        <span className='text-base-content/60 text-[0.85em]'>{status}</span>
      </div>
      <span className='text-base-content/70 flex shrink-0 items-center gap-0.5 text-[0.85em]'>
        {_('Configure')}
        <MdChevronRight className='text-base-content/50 h-5 w-5 rtl:-scale-x-100' />
      </span>
    </button>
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

interface IntegrationRowProps {
  icon: React.ElementType;
  title: string;
  status: string;
  onClick: () => void;
}

const IntegrationRow: React.FC<IntegrationRowProps> = ({ icon: Icon, title, status, onClick }) => {
  return (
    <button
      type='button'
      onClick={onClick}
      className={clsx(
        'group flex w-full items-center gap-3 px-4 py-3 text-start',
        'transition-colors duration-150',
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
        <Icon className='h-5 w-5' />
      </span>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <SettingLabel>{title}</SettingLabel>
        <span className='text-base-content/65 truncate text-[0.85em]'>{status}</span>
      </div>
      <MdChevronRight className='text-base-content/50 h-5 w-5 shrink-0 rtl:-scale-x-100' />
    </button>
  );
};

export default IntegrationsPanel;

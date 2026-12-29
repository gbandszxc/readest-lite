import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { fetch } from '@tauri-apps/plugin-http';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import {
  checkForAppUpdates,
  ignoreUpdate,
  type ReleaseUpdate,
  type UpdateDelay,
} from '@/helpers/updater';
import { useSettingsStore } from '@/store/settingsStore';
import { getAppVersion } from '@/utils/version';
import { tauriDownload } from '@/utils/transfer';
import { installPackage } from '@/utils/bridge';
import { isMainAppWindow } from '@/utils/window';
import Dialog from './Dialog';
import Link from './Link';

const useUpdate = create<{ update: ReleaseUpdate | null }>(() => ({ update: null }));
export const showUpdate = (update: ReleaseUpdate) => useUpdate.setState({ update });

export const UpdaterContent = ({ update }: { update: ReleaseUpdate }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const [progress, setProgress] = useState<number | null>(null);
  const [delay, setDelay] = useState<UpdateDelay>('1');
  const [failure, setFailure] = useState<'install' | 'reminder' | null>(null);

  const ignore = () => {
    try {
      ignoreUpdate(update.version, delay);
      useUpdate.setState({ update: null });
    } catch {
      setFailure('reminder');
    }
  };

  const install = async () => {
    if (!appService || progress !== null) return;
    setProgress(0);
    setFailure(null);
    try {
      const path = await appService.resolveFilePath(update.name, 'Cache');
      const response = await fetch(update.url + '.sig', { connectTimeout: 5000 });
      if (!response.ok) throw new Error('Missing update signature');
      const signature = (await response.text()).trim();
      if (!signature) throw new Error('Empty update signature');
      let shownAt = 0;
      const eink = document.documentElement.dataset['eink'] === 'true';
      await tauriDownload(update.url, path, ({ progress, total }) => {
        if (total && (!eink || Date.now() - shownAt >= 1000)) {
          shownAt = Date.now();
          setProgress(Math.floor((progress / total) * 100));
        }
      });
      await invoke('prepare_update', { path, signature });
      if (appService.isAndroidApp) {
        const result = await installPackage({ path });
        if (!result.success) throw new Error(result.error || 'Failed to install APK');
      }
      useUpdate.setState({ update: null });
    } catch (error) {
      console.error('Failed to install update', error);
      setFailure('install');
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className='flex flex-col gap-4 pb-4 text-sm'>
      <div className='flex flex-col gap-1'>
        <p className='text-base font-bold'>
          {_('Readest Lite {{version}} is available', { version: update.version })}
        </p>
        <p>{_('Current version: {{version}}', { version: getAppVersion() })}</p>
        <Link className='self-start underline underline-offset-2' href={update.releaseUrl}>
          {_('Release notes')}
        </Link>
      </div>
      {failure && (
        <p className='text-error' role='alert'>
          {failure === 'install'
            ? _('Failed to download and install update')
            : _('Could not save the update reminder. Try again.')}
        </p>
      )}
      {progress !== null && (
        <progress
          aria-label={_('Downloading update')}
          className='progress w-full'
          max={100}
          value={progress || undefined}
        />
      )}
      <div className='flex flex-wrap items-center justify-end gap-2'>
        <select
          aria-label={_('How long to ignore this update')}
          className='select w-full min-w-0 sm:me-auto sm:w-auto'
          value={delay}
          onChange={(event) => setDelay(event.target.value as UpdateDelay)}
          disabled={progress !== null}
        >
          <option value='1'>{_('Ignore for 1 day')}</option>
          <option value='3'>{_('Ignore for 3 days')}</option>
          <option value='7'>{_('Ignore for 7 days')}</option>
          <option value='version'>{_('Ignore this version')}</option>
        </select>
        <button
          type='button'
          className='btn btn-ghost'
          disabled={progress !== null}
          onClick={ignore}
        >
          {_('Ignore')}
        </button>
        <button
          type='button'
          className='btn btn-contrast'
          disabled={progress !== null}
          onClick={install}
        >
          {_('Update now')}
        </button>
      </div>
    </div>
  );
};

export const UpdaterWindow = () => {
  const _ = useTranslation();
  const automatic = useSettingsStore((state) => state.settings.autoCheckUpdates);
  const update = useUpdate((state) => state.update);

  useEffect(() => {
    if (automatic && isMainAppWindow()) {
      void checkForAppUpdates().then((result) => {
        if (result) showUpdate(result);
      });
    }
  }, [automatic]);

  return (
    <Dialog
      id='updater_window'
      isOpen={!!update}
      title={_('Software Update')}
      onClose={() => useUpdate.setState({ update: null })}
      boxClassName='h-auto! sm:w-[520px]!'
    >
      {update && <UpdaterContent update={update} />}
    </Dialog>
  );
};

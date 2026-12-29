import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { fetch } from '@tauri-apps/plugin-http';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { checkForAppUpdates, type ReleaseUpdate } from '@/helpers/updater';
import { useSettingsStore } from '@/store/settingsStore';
import { getAppVersion } from '@/utils/version';
import { tauriDownload } from '@/utils/transfer';
import { installPackage } from '@/utils/bridge';
import Dialog from './Dialog';

const useUpdate = create<{ update: ReleaseUpdate | null }>(() => ({ update: null }));
export const showUpdate = (update: ReleaseUpdate) => useUpdate.setState({ update });

export const UpdaterContent = ({ update }: { update: ReleaseUpdate }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  const install = async () => {
    if (!appService || progress !== null) return;
    setProgress(0);
    setFailed(false);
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
      setFailed(true);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className='flex flex-col gap-4 pb-4 text-sm'>
      <p className='font-bold'>
        Readest Lite {getAppVersion()} → {update.version}
      </p>
      <p className='break-all' dir='ltr'>
        {update.name}
      </p>
      {failed && (
        <p className='text-error' role='alert'>
          {_('Failed to download and install update')}
        </p>
      )}
      {progress !== null && (
        <progress className='progress w-full' max={100} value={progress || undefined} />
      )}
      <button
        className='btn btn-warning eink-contrast self-end px-6 font-bold'
        disabled={progress !== null}
        onClick={install}
      >
        {_('DOWNLOAD & INSTALL')}
      </button>
    </div>
  );
};

export const UpdaterWindow = () => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const automatic = useSettingsStore((state) => state.settings.autoCheckUpdates);
  const update = useUpdate((state) => state.update);

  useEffect(() => {
    if (appService?.hasUpdater && automatic) {
      void checkForAppUpdates().then((result) => {
        if (result) showUpdate(result);
      });
    }
  }, [appService?.hasUpdater, automatic]);

  return (
    <Dialog
      id='updater_window'
      isOpen={!!update}
      title={_('Software Update')}
      onClose={() => useUpdate.setState({ update: null })}
      boxClassName='sm:w-[480px]! sm:h-auto'
    >
      {update && <UpdaterContent update={update} />}
    </Dialog>
  );
};

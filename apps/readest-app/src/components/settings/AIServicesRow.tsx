import React, { useEffect } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import {
  ensureCustomTranslatorsLoaded,
  useCustomTranslatorStore,
} from '@/store/customTranslatorStore';
import { NavigationRow } from './primitives';

interface AIServicesRowProps {
  icon?: React.ElementType;
  /** Kept for the callers that open this row from translation settings. */
  translating?: boolean;
  onOpen: () => void;
}

/** Opens AI Services, from Integrations and from each page whose features use one. */
const AIServicesRow: React.FC<AIServicesRowProps> = ({ icon, onOpen }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  // Renders again when a service is added, renamed or removed.
  const names = useCustomTranslatorStore((s) => s.translators)
    .filter((t) => !t.deletedAt && t.type !== 'deepl')
    .map((t) => t.name);

  useEffect(() => {
    ensureCustomTranslatorsLoaded(envConfig);
  }, [envConfig]);

  return (
    <NavigationRow
      icon={icon}
      title={_('AI Services')}
      status={names.join(', ') || _('Use AI models with your own API key')}
      onClick={onOpen}
    />
  );
};

export default AIServicesRow;

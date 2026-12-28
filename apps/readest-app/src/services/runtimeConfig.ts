export interface ReadestRuntimeConfig {
  fontBaseUrl?: string;
}

declare global {
  interface Window {
    __READEST_RUNTIME_CONFIG?: ReadestRuntimeConfig;
  }
}

// Where /runtime-config.js saves the config it sets, for the next page load.
export const RUNTIME_CONFIG_STORAGE_KEY = 'readest-runtime-config';

// Until the runtime-config script has run, use the config the last load saved.
const getSavedRuntimeConfig = (): ReadestRuntimeConfig | undefined => {
  if (process.env['NEXT_PUBLIC_APP_PLATFORM'] !== 'web') return undefined;
  try {
    const saved = localStorage.getItem(RUNTIME_CONFIG_STORAGE_KEY);
    return saved ? JSON.parse(saved) : undefined;
  } catch {
    return undefined;
  }
};

export const getRuntimeConfig = () =>
  typeof window === 'undefined'
    ? undefined
    : (window.__READEST_RUNTIME_CONFIG ?? getSavedRuntimeConfig());

export const getServerRuntimeConfig = (): ReadestRuntimeConfig => ({
  // Base URL of the directory holding the self-hosted CJK webfont bundles.
  // `||` not `??`: compose passes the variable through even when it is unset,
  // and an empty string would build root-relative font URLs.
  fontBaseUrl:
    process.env['FONT_BASE_URL'] || process.env['NEXT_PUBLIC_FONT_BASE_URL'] || undefined,
});

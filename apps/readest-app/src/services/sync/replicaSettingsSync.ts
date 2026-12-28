/**
 * Legacy settings-publish shim.
 *
 * Cloud replica settings sync was removed in U5. Cross-window local settings
 * broadcast lives in `@/utils/settingsSync`; this module remains only so UI
 * callers importing `flushSettingsPublish` keep compiling.
 */
export const flushSettingsPublish = async (): Promise<void> => {};

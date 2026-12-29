// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import {
  BACKUP_SETTINGS_BLACKLIST,
  BACKUP_SETTINGS_CREDENTIAL_FIELDS,
  sanitizeSettingsForBackup,
  mergeRestoredSettings,
} from '@/services/backupService';
import { createBookshelf } from '@/services/bookshelves/definitions';
import { readBookshelves } from '@/services/bookshelves/state';
import { journalBookshelfOperation } from '@/services/bookshelves/journal';
import { hlcPack } from '@/libs/crdt';
import type { SystemSettings } from '@/types/settings';

/**
 * Tests for global-settings backup support (issue #4098):
 * - sanitizeSettingsForBackup strips device-specific / sync-bookkeeping
 *   fields and (by default) credentials before writing settings.json.
 * - mergeRestoredSettings deep-merges a restored snapshot onto the
 *   current device settings, preserving stripped fields.
 */

/** Read an arbitrary (possibly stripped) field as a plain record. */
const rec = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

function makeSettings(overrides: Partial<SystemSettings> = {}): SystemSettings {
  return {
    version: 5,
    migrationVersion: 3,
    localBooksDir: '/Users/me/Books',
    customRootDir: '/Users/me/readest',
    externalLibraryFolders: ['/Users/me/Duokan', '/Users/me/Calibre'],
    autoImportFolders: ['/Users/me/Duokan'],
    autoImportFlattenFolders: ['/Users/me/Duokan'],
    autoImportFolderFormats: { '/Users/me/Duokan': ['epub'] },
    autoImportFolderMinSizes: { '/Users/me/Duokan': 10 },
    fontFolders: ['/Users/me/Fonts'],
    keepOffline: { Dune: 3 },
    keepLogin: true,
    screenBrightness: 0.7,
    autoScreenBrightness: false,
    lastOpenBooks: ['book-1', 'book-2'],
    savedBookCoverForLockScreen: 'cover',
    savedBookCoverForLockScreenPath: '/Users/me/cover.png',
    libraryViewMode: 'grid',
    librarySortBy: 'title',
    libraryColumns: 4,
    replicaDeviceId: 'device-uuid-aaa',
    deviceAnchor: 'device-anchor-aaa',
    customTranslators: [
      {
        id: 'tr-1',
        type: 'openai-compatible',
        name: 'My LLM',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'tr-secret',
        addedAt: 1,
        updatedAt: 1,
      },
    ],
    customTTSServices: [
      {
        id: 'tts-1',
        name: 'My TTS',
        baseUrl: 'https://tts.example.com/v1',
        apiKey: 'tts-secret',
        model: 'tts-1',
        addedAt: 1,
        updatedAt: 1,
      },
    ],
    webdav: {
      enabled: true,
      serverUrl: 'https://dav.example',
      username: 'wuser',
      password: 'wpass',
      rootPath: '/',
      deviceId: 'webdav-device-id',
      lastSyncedAt: 666,
      providerSelectedAt: 777,
    },
    aiSettings: {
      enabled: true,
      provider: 'ollama',
      ollamaBaseUrl: 'http://localhost',
      openrouterBaseUrl: 'https://openrouter.ai/api/v1',
      openrouterApiKey: 'or-secret-key',
      aiGatewayApiKey: 'ai-secret-key',
    },
    globalReadSettings: {
      sideBarWidth: '20%',
      customThemes: [{ name: 'mytheme' }],
    },
    globalViewSettings: {
      userStylesheet: 'body { color: red }',
      uiLanguage: 'en',
    },
    ...overrides,
  } as unknown as SystemSettings;
}

it('exports local shelves independently of the originating device journal', () => {
  const shelf = createBookshelf('Anonymous backup');
  const t = hlcPack(100, 0, 'device');
  const row = {
    user_id: '',
    kind: 'bookshelf',
    replica_id: shelf.id,
    fields_jsonb: { definition: { v: shelf, t, s: 'device' } },
    updated_at_ts: t,
    deleted_at_ts: null,
    manifest_jsonb: null,
    reincarnation: null,
    schema_version: 1,
    localOnly: true as const,
  };
  journalBookshelfOperation(row);
  const settings = makeSettings({ bookshelves: { rows: { [shelf.id]: row } } });
  const backup = sanitizeSettingsForBackup(settings);
  localStorage.clear();
  expect(readBookshelves(backup).some((s) => s.id === shelf.id)).toBe(true);
  expect(settings.bookshelves?.rows[shelf.id]?.localOnly).toBe(true);
});

describe('sanitizeSettingsForBackup - blacklist', () => {
  it('strips device-specific filesystem paths and folders', () => {
    const out = rec(sanitizeSettingsForBackup(makeSettings()));
    expect(out['localBooksDir']).toBeUndefined();
    expect(out['customRootDir']).toBeUndefined();
    expect(out['externalLibraryFolders']).toBeUndefined();
    expect(out['autoImportFolders']).toBeUndefined();
    expect(out['autoImportFlattenFolders']).toBeUndefined();
    expect(out['autoImportFolderFormats']).toBeUndefined();
    expect(out['autoImportFolderMinSizes']).toBeUndefined();
    expect(out['fontFolders']).toBeUndefined();
    expect(out['keepOffline']).toBeUndefined();
    expect(out['savedBookCoverForLockScreenPath']).toBeUndefined();
  });

  it('strips per-device identity fields and WebDAV bookkeeping', () => {
    const out = rec(sanitizeSettingsForBackup(makeSettings()));
    expect(out['replicaDeviceId']).toBeUndefined();
    expect(out['deviceAnchor']).toBeUndefined();
    expect(rec(out['webdav'])['deviceId']).toBeUndefined();
    expect(rec(out['webdav'])['lastSyncedAt']).toBeUndefined();
    expect(rec(out['webdav'])['providerSelectedAt']).toBeUndefined();
    // The server travels with its sign-in, when the backup has them.
    const full = sanitizeSettingsForBackup(makeSettings(), { includeCredentials: true });
    expect(rec(full.webdav)['deviceId']).toBeUndefined();
    expect(rec(full.webdav)['serverUrl']).toBe('https://dav.example');
  });

  it('strips transient runtime state', () => {
    const out = rec(sanitizeSettingsForBackup(makeSettings()));
    expect(out['lastOpenBooks']).toBeUndefined();
    expect(out['screenBrightness']).toBeUndefined();
  });

  it('strips schema versioning fields', () => {
    const out = rec(sanitizeSettingsForBackup(makeSettings()));
    expect(out['version']).toBeUndefined();
    expect(out['migrationVersion']).toBeUndefined();
  });

  it('keeps preferences, layout and customization fields', () => {
    const out = sanitizeSettingsForBackup(makeSettings());
    expect(out.keepLogin).toBe(true);
    expect(out.libraryViewMode).toBe('grid');
    expect(out.libraryColumns).toBe(4);
    expect(out.globalReadSettings.customThemes).toEqual([{ name: 'mytheme' }]);
    expect(out.globalViewSettings.userStylesheet).toBe('body { color: red }');
  });

  it('does not mutate the input settings', () => {
    const input = makeSettings();
    const snapshot = JSON.stringify(input);
    sanitizeSettingsForBackup(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('every blacklisted path is a string', () => {
    expect(BACKUP_SETTINGS_BLACKLIST.every((p) => typeof p === 'string')).toBe(true);
  });

  it('blacklists WebDAV provider selection bookkeeping', () => {
    expect(BACKUP_SETTINGS_BLACKLIST).toContain('webdav.deviceId');
    expect(BACKUP_SETTINGS_BLACKLIST).toContain('webdav.lastSyncedAt');
    expect(BACKUP_SETTINGS_BLACKLIST).toContain('webdav.providerSelectedAt');
  });
});

describe('sanitizeSettingsForBackup - credentials', () => {
  it('strips credentials by default', () => {
    const out = sanitizeSettingsForBackup(makeSettings());
    expect(rec(out.aiSettings)['aiGatewayApiKey']).toBeUndefined();
    expect(rec(out.aiSettings)['openrouterApiKey']).toBeUndefined();
    // non-credential aiSettings fields survive
    expect(rec(out.aiSettings)['ollamaBaseUrl']).toBe('http://localhost');
    expect(out.customTranslators![0]!.apiKey).toBeUndefined();
    expect(out.customTranslators![0]!.baseUrl).toBe('https://api.example.com/v1');
    expect(out.customTTSServices![0]!.apiKey).toBeUndefined();
    expect(out.customTTSServices![0]!.baseUrl).toBe('https://tts.example.com/v1');
  });

  it('strips each server address with the credentials sent to it', () => {
    const out = sanitizeSettingsForBackup(makeSettings());
    expect(rec(out.aiSettings)['openrouterBaseUrl']).toBeUndefined();
  });

  it('strips the WebDAV server with its sign-in, and whether it is switched on', () => {
    const webdav = rec(sanitizeSettingsForBackup(makeSettings()).webdav);
    expect(webdav['username']).toBeUndefined();
    expect(webdav['password']).toBeUndefined();
    expect(webdav['serverUrl']).toBeUndefined();
    expect(webdav['rootPath']).toBeUndefined();
    // Switched on without a sign-in, it would sync nothing.
    expect(webdav['enabled']).toBeUndefined();
  });

  it('keeps credentials when includeCredentials is true', () => {
    const out = sanitizeSettingsForBackup(makeSettings(), { includeCredentials: true });
    expect(rec(out.aiSettings)['aiGatewayApiKey']).toBe('ai-secret-key');
    expect(rec(out.aiSettings)['openrouterApiKey']).toBe('or-secret-key');
    expect(out.customTranslators![0]!.apiKey).toBe('tr-secret');
    expect(out.customTTSServices![0]!.apiKey).toBe('tts-secret');
  });

  it('still strips blacklist fields even when credentials are included', () => {
    const out = rec(sanitizeSettingsForBackup(makeSettings(), { includeCredentials: true }));
    expect(out['localBooksDir']).toBeUndefined();
    expect(out['replicaDeviceId']).toBeUndefined();
  });

  it('every credential path is a string', () => {
    expect(BACKUP_SETTINGS_CREDENTIAL_FIELDS.every((p) => typeof p === 'string')).toBe(true);
  });
});

describe('mergeRestoredSettings', () => {
  it('overrides current scalar values with the backup snapshot', () => {
    const current = makeSettings({ libraryViewMode: 'list', libraryColumns: 2 });
    const backup = sanitizeSettingsForBackup(makeSettings({ libraryViewMode: 'grid' }));
    const merged = mergeRestoredSettings(current, backup);
    expect(merged.libraryViewMode).toBe('grid');
    expect(merged.libraryColumns).toBe(4);
  });

  it('preserves device-specific fields absent from the backup', () => {
    const current = makeSettings({
      localBooksDir: '/device/Books',
      version: 9,
      migrationVersion: 7,
    });
    const backup = sanitizeSettingsForBackup(makeSettings());
    const merged = mergeRestoredSettings(current, backup);
    expect(merged.localBooksDir).toBe('/device/Books');
    expect(merged.version).toBe(9);
    expect(merged.migrationVersion).toBe(7);
    expect(merged.replicaDeviceId).toBe('device-uuid-aaa');
  });

  it("keeps this device's WebDAV server and sign-in when the backup has none", () => {
    const device = makeSettings();
    const other = makeSettings({
      webdav: {
        ...device.webdav,
        enabled: false,
        serverUrl: 'https://dav.other',
        rootPath: '/other',
      },
    });
    const merged = mergeRestoredSettings(device, sanitizeSettingsForBackup(other));
    expect(merged.webdav).toMatchObject({
      enabled: true,
      serverUrl: 'https://dav.example',
      username: 'wuser',
      password: 'wpass',
      rootPath: '/',
    });
  });

  it('restores a WebDAV server with its sign-in from a backup that has them', () => {
    const other = makeSettings({
      webdav: {
        ...makeSettings().webdav,
        serverUrl: 'https://dav.other',
        username: 'other',
        password: 'other-pass',
        rootPath: '/other',
      },
    });
    const backup = sanitizeSettingsForBackup(other, { includeCredentials: true });
    expect(mergeRestoredSettings(makeSettings(), backup).webdav).toMatchObject({
      enabled: true,
      serverUrl: 'https://dav.other',
      username: 'other',
      password: 'other-pass',
      rootPath: '/other',
    });
  });

  it("keeps this device's AI gateway and translation servers when the backup has no credentials", () => {
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        aiSettings: { ...makeSettings().aiSettings, openrouterBaseUrl: 'https://llm.other/v1' },
      }),
    );
    const merged = mergeRestoredSettings(makeSettings(), backup);
    expect(merged.aiSettings.openrouterBaseUrl).toBe('https://openrouter.ai/api/v1');
    expect(merged.aiSettings.openrouterApiKey).toBe('or-secret-key');
  });

  it('deep-merges nested objects, keeping current-only nested keys', () => {
    const current = makeSettings({
      globalReadSettings: {
        sideBarWidth: '10%',
        customThemes: [{ name: 'mytheme' }],
        customLineHeight: 1.2,
      } as unknown as SystemSettings['globalReadSettings'],
    });
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        globalReadSettings: {
          sideBarWidth: '25%',
          customThemes: [{ name: 'restored-theme' }],
        } as unknown as SystemSettings['globalReadSettings'],
      }),
    );
    const merged = mergeRestoredSettings(current, backup);
    expect(merged.globalReadSettings).toMatchObject({
      sideBarWidth: '25%',
      customThemes: [{ name: 'restored-theme' }],
      customLineHeight: 1.2,
    });
  });

  it('replaces arrays wholesale rather than concatenating', () => {
    const current = makeSettings({
      globalReadSettings: {
        customThemes: [{ name: 'device-theme-a' }, { name: 'device-theme-b' }],
      } as SystemSettings['globalReadSettings'],
    });
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        globalReadSettings: {
          customThemes: [{ name: 'restored-theme' }],
        } as SystemSettings['globalReadSettings'],
      }),
    );
    const merged = mergeRestoredSettings(current, backup);
    expect(merged.globalReadSettings.customThemes).toEqual([{ name: 'restored-theme' }]);
  });

  it('does not mutate the current or backup objects', () => {
    const current = makeSettings();
    const backup = sanitizeSettingsForBackup(makeSettings({ libraryViewMode: 'list' }));
    const currentSnapshot = JSON.stringify(current);
    const backupSnapshot = JSON.stringify(backup);
    mergeRestoredSettings(current, backup);
    expect(JSON.stringify(current)).toBe(currentSnapshot);
    expect(JSON.stringify(backup)).toBe(backupSnapshot);
  });

  it('keeps the sign-in of each listed server the device has', () => {
    const merged = mergeRestoredSettings(makeSettings(), sanitizeSettingsForBackup(makeSettings()));
    expect(merged.customTranslators![0]!.apiKey).toBe('tr-secret');
    expect(merged.customTTSServices![0]!.apiKey).toBe('tts-secret');
  });

  it('never gives a sign-in to another address', () => {
    const other = makeSettings();
    const translator = makeSettings().customTranslators![0]!;
    other.customTranslators = [{ ...translator, baseUrl: 'https://llm.other/v1' }];
    const tts = makeSettings().customTTSServices![0]!;
    other.customTTSServices = [{ ...tts, baseUrl: 'https://tts.other/v1' }];
    const merged = mergeRestoredSettings(makeSettings(), sanitizeSettingsForBackup(other));
    expect(merged.customTranslators![0]!.apiKey).toBeUndefined();
    expect(merged.customTTSServices![0]!.apiKey).toBeUndefined();
  });

  it('tells translators without an address apart by id', () => {
    const deepl = {
      id: 'deepl-1',
      type: 'deepl',
      name: 'DeepL',
      addedAt: 1,
      updatedAt: 1,
    } as const;
    type Translator = NonNullable<SystemSettings['customTranslators']>[number];
    const device = makeSettings({
      customTranslators: [{ ...deepl, apiKey: 'deepl-key' } as Translator],
    });
    const restore = (id: string) =>
      mergeRestoredSettings(
        device,
        sanitizeSettingsForBackup(
          makeSettings({
            customTranslators: [{ ...deepl, id } as Translator],
          }),
        ),
      ).customTranslators![0]!.apiKey;
    expect(restore('deepl-1')).toBe('deepl-key');
    expect(restore('deepl-2')).toBeUndefined();
  });

  describe('bookshelf rows', () => {
    const shelfState = (
      id: string,
      definition: unknown,
      at: number,
    ): SystemSettings['bookshelves'] => {
      const stamp = hlcPack(at, 0, 'dev-a');
      return {
        rows: {
          [id]: {
            user_id: '',
            kind: 'bookshelf',
            replica_id: id,
            fields_jsonb: { definition: { v: definition, t: stamp, s: 'dev-a' } },
            deleted_at_ts: null,
            updated_at_ts: stamp,
            reincarnation: null,
            manifest_jsonb: null,
            schema_version: 1,
          },
        },
      };
    };
    const named = (id: string, name: string, at: number) =>
      shelfState(id, createBookshelf(name, id), at);
    const shelfNames = (settings: SystemSettings) =>
      readBookshelves(settings).map((shelf) => shelf.name);
    const CUSTOM_ID = '00000000-0000-4000-8000-000000000001';

    it('does not roll back a newer local shelf definition', () => {
      const current = makeSettings({ bookshelves: named('default', 'Local edit', 2000) });
      const backup = sanitizeSettingsForBackup(
        makeSettings({ bookshelves: named('default', 'Older backup', 1000) }),
      );
      expect(shelfNames(mergeRestoredSettings(current, backup))).not.toContain('Older backup');
      expect(shelfNames(mergeRestoredSettings(current, backup))).toContain('Local edit');
    });

    it('adopts a newer backup shelf definition', () => {
      const current = makeSettings({ bookshelves: named('default', 'Local edit', 1000) });
      const backup = sanitizeSettingsForBackup(
        makeSettings({ bookshelves: named('default', 'Newer backup', 2000) }),
      );
      expect(shelfNames(mergeRestoredSettings(current, backup))).not.toContain('Local edit');
      expect(shelfNames(mergeRestoredSettings(current, backup))).toContain('Newer backup');
    });

    it('adds a shelf that is absent locally', () => {
      const current = makeSettings({ bookshelves: named('default', 'Local edit', 1000) });
      const backup = sanitizeSettingsForBackup(
        makeSettings({ bookshelves: named(CUSTOM_ID, 'Restored shelf', 1000) }),
      );
      const merged = mergeRestoredSettings(current, backup);
      expect(Object.keys(merged.bookshelves!.rows).sort()).toEqual([CUSTOM_ID, 'default']);
      expect(shelfNames(merged)).toContain('Restored shelf');
      expect(shelfNames(merged)).toContain('Local edit');
    });

    it('drops an invalid backup row without throwing', () => {
      const current = makeSettings({ bookshelves: named('default', 'Local edit', 1000) });
      const backup = sanitizeSettingsForBackup(
        makeSettings({
          bookshelves: shelfState(CUSTOM_ID, { id: CUSTOM_ID, name: 'Broken' }, 2000),
        }),
      );
      const merged = mergeRestoredSettings(current, backup);
      expect(Object.keys(merged.bookshelves!.rows)).toEqual(['default']);
      expect(shelfNames(merged)).toContain('Local edit');
    });
  });
});

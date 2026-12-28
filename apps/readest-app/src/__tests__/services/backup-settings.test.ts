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
    opdsCatalogs: [
      {
        id: 'cat-1',
        contentId: 'cat-1',
        name: 'Cat',
        url: 'https://example.com/opds',
        username: 'opds-user',
        password: 'opds-pass',
        customHeaders: { 'CF-Access-Client-Secret': 'opds-header-secret' },
        accessToken: 'opds-access-token',
      },
    ],
    absServers: [
      {
        id: 'abs-1',
        contentId: 'abs-1',
        name: 'ABS',
        url: 'https://abs.example',
        username: 'abs-user',
        password: 'abs-pass',
        accessToken: 'abs-access-token',
        refreshToken: 'abs-refresh-token',
        addedAt: 1,
      },
    ],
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
    readwise: {
      enabled: true,
      accessToken: 'rw-token',
      lastSyncedAt: 999,
      baseUrl: 'https://rw.example',
    },
    neodb: {
      enabled: true,
      server: 'https://neodb.social',
      accessToken: 'neo-token',
      username: 'me',
      client: { clientId: 'cid', clientSecret: 'secret' },
      lastSyncedAt: 888,
    },
    anilist: {
      enabled: true,
      accessToken: 'anilist-token',
      username: 'me',
      series: { Berserk: { mediaId: 30002, title: 'Berserk', progress: 12 } },
      lastSyncedAt: 777,
    },
    obsidian: { enabled: true, folder: '/Users/me/Vault/Readest' },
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

  it('strips the per-device Obsidian vault settings', () => {
    const out = rec(
      sanitizeSettingsForBackup(
        makeSettings({ obsidian: { enabled: true, folder: '/Users/me/Vault/Readest' } }),
      ),
    );
    expect(out['obsidian']).toBeUndefined();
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

  it('strips sync cursors for reading integrations', () => {
    const out = rec(sanitizeSettingsForBackup(makeSettings()));
    expect(rec(out['readwise'])['lastSyncedAt']).toBeUndefined();
    expect(rec(out['neodb'])['lastSyncedAt']).toBeUndefined();
    expect(rec(out['anilist'])['lastSyncedAt']).toBeUndefined();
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
    expect(rec(out.readwise)['accessToken']).toBeUndefined();
    expect(rec(out.neodb)['accessToken']).toBeUndefined();
    expect(rec(out.neodb)['client']).toBeUndefined();
    expect(rec(out.anilist)['accessToken']).toBeUndefined();
    expect(rec(out.aiSettings)['aiGatewayApiKey']).toBeUndefined();
    expect(rec(out.aiSettings)['openrouterApiKey']).toBeUndefined();
    // non-credential aiSettings fields survive
    expect(rec(out.aiSettings)['ollamaBaseUrl']).toBe('http://localhost');
    expect(out.opdsCatalogs[0]!.username).toBeUndefined();
    expect(out.opdsCatalogs[0]!.password).toBeUndefined();
    expect(out.opdsCatalogs[0]!.accessToken).toBeUndefined();
    expect(out.opdsCatalogs[0]!.customHeaders).toBeUndefined();
    expect(out.absServers[0]!.accessToken).toBeUndefined();
    expect(out.absServers[0]!.refreshToken).toBeUndefined();
    expect(out.customTranslators![0]!.apiKey).toBeUndefined();
    expect(out.customTranslators![0]!.baseUrl).toBe('https://api.example.com/v1');
    expect(out.customTTSServices![0]!.apiKey).toBeUndefined();
    expect(out.customTTSServices![0]!.baseUrl).toBe('https://tts.example.com/v1');
  });

  it('strips each server address with the credentials sent to it', () => {
    const out = sanitizeSettingsForBackup(makeSettings());
    expect(rec(out.readwise)['baseUrl']).toBeUndefined();
    expect(rec(out.readwise)['enabled']).toBeUndefined();
    expect(rec(out.aiSettings)['openrouterBaseUrl']).toBeUndefined();
    expect(rec(out.neodb)['server']).toBeUndefined();
    expect(rec(out.neodb)['enabled']).toBeUndefined();
    expect(rec(out.neodb)['username']).toBeUndefined();
    expect(rec(out.anilist)['enabled']).toBeUndefined();
    expect(rec(out.anilist)['username']).toBeUndefined();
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

  it('keeps non-credential OPDS and ABS fields when stripping credentials', () => {
    const out = sanitizeSettingsForBackup(makeSettings());
    expect(out.opdsCatalogs[0]!.id).toBe('cat-1');
    expect(out.opdsCatalogs[0]!.url).toBe('https://example.com/opds');
    expect(out.absServers[0]!.id).toBe('abs-1');
    expect(out.absServers[0]!.url).toBe('https://abs.example');
  });

  it('keeps credentials when includeCredentials is true', () => {
    const out = sanitizeSettingsForBackup(makeSettings(), { includeCredentials: true });
    expect(out.readwise.accessToken).toBe('rw-token');
    expect(out.readwise.baseUrl).toBe('https://rw.example');
    expect(out.neodb.accessToken).toBe('neo-token');
    expect(out.neodb.client).toEqual({ clientId: 'cid', clientSecret: 'secret' });
    expect(out.anilist.accessToken).toBe('anilist-token');
    expect(rec(out.aiSettings)['aiGatewayApiKey']).toBe('ai-secret-key');
    expect(rec(out.aiSettings)['openrouterApiKey']).toBe('or-secret-key');
    expect(out.opdsCatalogs[0]!.username).toBe('opds-user');
    expect(out.opdsCatalogs[0]!.password).toBe('opds-pass');
    expect(out.opdsCatalogs[0]!.accessToken).toBe('opds-access-token');
    expect(out.absServers[0]!.accessToken).toBe('abs-access-token');
    expect(out.customTranslators![0]!.apiKey).toBe('tr-secret');
    expect(out.customTTSServices![0]!.apiKey).toBe('tts-secret');
  });

  it('still strips blacklist fields even when credentials are included', () => {
    const out = rec(sanitizeSettingsForBackup(makeSettings(), { includeCredentials: true }));
    expect(out['localBooksDir']).toBeUndefined();
    expect(out['replicaDeviceId']).toBeUndefined();
    expect(rec(out['anilist'])['lastSyncedAt']).toBeUndefined();
    expect(rec(out['anilist'])['series']).toEqual({
      Berserk: { mediaId: 30002, title: 'Berserk', progress: 12 },
    });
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

  it('keeps a NeoDB token with the server that issued it', () => {
    const device = {
      enabled: true,
      server: 'https://neodb.social',
      accessToken: 'device-token',
      username: 'me',
      client: { clientId: 'cid', clientSecret: 'secret' },
      lastSyncedAt: 0,
    };
    const current = makeSettings({ neodb: device });
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        neodb: { ...device, server: 'https://eggplant.place', accessToken: 'x', username: 'other' },
      }),
    );
    const merged = mergeRestoredSettings(current, backup);
    // A backup without credentials cannot move this device to another server.
    expect(merged.neodb).toMatchObject({
      server: 'https://neodb.social',
      accessToken: 'device-token',
      username: 'me',
    });
  });

  it('restores a NeoDB connection whole, never with this device’s app credentials', () => {
    const current = makeSettings({
      neodb: {
        enabled: true,
        server: 'https://neodb.social',
        accessToken: 'device-token',
        username: 'me',
        client: { clientId: 'cid', clientSecret: 'secret' },
        lastSyncedAt: 0,
      },
    });
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        neodb: {
          enabled: true,
          server: 'https://eggplant.place',
          accessToken: 'pasted-token',
          username: 'other',
          lastSyncedAt: 0,
        },
      }),
      { includeCredentials: true },
    );
    const merged = mergeRestoredSettings(current, backup);
    expect(merged.neodb).toMatchObject({
      server: 'https://eggplant.place',
      accessToken: 'pasted-token',
    });
    expect(merged.neodb?.client).toBeUndefined();
  });

  it('keeps this device’s last sync time when restoring the same NeoDB account, not its app', () => {
    const device = {
      enabled: true,
      server: 'https://neodb.social',
      accessToken: 'device-token',
      username: 'me',
      client: { clientId: 'cid', clientSecret: 'secret' },
      lastSyncedAt: 1234,
    };
    const current = makeSettings({ neodb: device });
    const { client: _client, ...pasted } = device;
    const backup = sanitizeSettingsForBackup(
      makeSettings({ neodb: { ...pasted, accessToken: 'pasted-token', lastSyncedAt: 99 } }),
      { includeCredentials: true },
    );
    const merged = mergeRestoredSettings(current, backup);
    expect(merged.neodb).toMatchObject({ accessToken: 'pasted-token', lastSyncedAt: 1234 });
    expect(merged.neodb?.client).toBeUndefined();
  });

  it('leaves the AniList sign-in out of a backup, and this device’s alone on restore', () => {
    const anilist = {
      enabled: true,
      accessToken: 'device-token',
      username: 'me',
      series: {},
      lastSyncedAt: 0,
    };
    const link = { mediaId: 30642, title: 'Vinland Saga' };
    const series = { 'Vinland Saga': { ...link, progress: 6 } };
    const backup = sanitizeSettingsForBackup(
      makeSettings({ anilist: { ...anilist, accessToken: 'x', username: 'other', series } }),
    );
    expect(JSON.stringify(backup.anilist)).not.toMatch(/"x"|other/);
    const merged = mergeRestoredSettings(makeSettings({ anilist }), backup);
    expect(merged.anilist).toMatchObject({
      accessToken: 'device-token',
      username: 'me',
      // Chapter 6 went to the other account: this one's list has to be asked.
      series: { 'Vinland Saga': { ...link, progress: 0 } },
    });
  });

  it('asks AniList about every linked series again after a restore', () => {
    const anilist = { enabled: true, username: 'me', lastSyncedAt: 0 };
    const own = { mediaId: 30642, title: 'Vinland Saga', progress: 6 };
    const theirs = { mediaId: 30002, title: 'Berserk', progress: 12 };
    const backup = sanitizeSettingsForBackup(
      makeSettings({ anilist: { ...anilist, accessToken: 'theirs', series: { Berserk: theirs } } }),
      { includeCredentials: true },
    );
    const merged = mergeRestoredSettings(
      makeSettings({
        anilist: { ...anilist, accessToken: 'mine', series: { 'Vinland Saga': own } },
      }),
      backup,
    );
    expect(merged.anilist).toMatchObject({
      accessToken: 'theirs',
      series: { 'Vinland Saga': { ...own, progress: 0 }, Berserk: { ...theirs, progress: 0 } },
    });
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

  it("keeps this device's readwise, AI gateway and translation servers when the backup has no credentials", () => {
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        readwise: { enabled: true, accessToken: 'x', lastSyncedAt: 0, baseUrl: 'https://rw.other' },
        aiSettings: { ...makeSettings().aiSettings, openrouterBaseUrl: 'https://llm.other/v1' },
      }),
    );
    const merged = mergeRestoredSettings(makeSettings(), backup);
    expect(merged.readwise).toMatchObject({
      enabled: true,
      accessToken: 'rw-token',
      baseUrl: 'https://rw.example',
    });
    expect(merged.aiSettings.openrouterBaseUrl).toBe('https://openrouter.ai/api/v1');
    expect(merged.aiSettings.openrouterApiKey).toBe('or-secret-key');
  });

  it('restores a server with its own credentials and none of this device’s', () => {
    const device = makeSettings({
      readwise: {
        enabled: true,
        accessToken: 'device-token',
        lastSyncedAt: 0,
        baseUrl: 'https://rw.device',
      },
    });
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        readwise: { enabled: true, accessToken: 'other-token', lastSyncedAt: 0 },
      }),
      { includeCredentials: true },
    );
    const merged = mergeRestoredSettings(device, backup);
    // The backup's token goes to the official Readwise server, not this
    // device's custom baseUrl.
    expect(merged.readwise.accessToken).toBe('other-token');
    expect(merged.readwise.baseUrl).toBeUndefined();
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
    const signIn = {
      username: 'opds-user',
      password: 'opds-pass',
      customHeaders: { 'X-Access': 'opds-header' },
      accessToken: 'opds-access-token',
    };
    const device = makeSettings({
      opdsCatalogs: [
        {
          id: 'cat-1',
          contentId: 'cat-1',
          name: 'Mine',
          url: 'https://example.com/opds',
          ...signIn,
        },
      ],
      absServers: [
        {
          id: 'abs-1',
          contentId: 'abs-1',
          name: 'ABS',
          url: 'https://abs.example',
          username: 'abs-user',
          password: 'abs-pass',
          accessToken: 'a',
          refreshToken: 'r',
          addedAt: 1,
        },
      ],
    });
    // Set up on another device, so under other ids.
    const other = makeSettings({
      opdsCatalogs: [
        { id: 'cat-2', contentId: 'cat-2', name: 'Theirs', url: 'https://example.com/opds' },
      ],
      absServers: [
        { id: 'abs-2', contentId: 'abs-2', name: 'ABS', url: 'https://abs.example', addedAt: 2 },
      ],
    });
    const merged = mergeRestoredSettings(device, sanitizeSettingsForBackup(other));
    expect(merged.opdsCatalogs).toEqual([
      {
        id: 'cat-2',
        contentId: 'cat-2',
        name: 'Theirs',
        url: 'https://example.com/opds',
        ...signIn,
      },
    ]);
    expect(merged.absServers[0]).toMatchObject({
      id: 'abs-2',
      username: 'abs-user',
      password: 'abs-pass',
      accessToken: 'a',
      refreshToken: 'r',
    });
    expect(merged.customTranslators![0]!.apiKey).toBe('tr-secret');
    expect(merged.customTTSServices![0]!.apiKey).toBe('tts-secret');
  });

  it('never gives a sign-in to another address', () => {
    const other = makeSettings({
      opdsCatalogs: [
        { id: 'cat-1', contentId: 'cat-1', name: 'Moved', url: 'https://other.example/opds' },
      ],
    });
    const translator = makeSettings().customTranslators![0]!;
    other.customTranslators = [{ ...translator, baseUrl: 'https://llm.other/v1' }];
    const tts = makeSettings().customTTSServices![0]!;
    other.customTTSServices = [{ ...tts, baseUrl: 'https://tts.other/v1' }];
    const merged = mergeRestoredSettings(makeSettings(), sanitizeSettingsForBackup(other));
    expect(merged.opdsCatalogs[0]!.username).toBeUndefined();
    expect(merged.opdsCatalogs[0]!.password).toBeUndefined();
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

  it('keeps the OPDS sign-in token of a catalog this device signed in to', () => {
    const catalog = {
      id: 'cat-1',
      contentId: 'cat-1',
      name: 'Shelf',
      url: 'https://example.com/opds',
    };
    const device = makeSettings({ opdsCatalogs: [{ ...catalog, accessToken: 'AT' }] });
    const backup = sanitizeSettingsForBackup(makeSettings({ opdsCatalogs: [catalog] }));
    expect(mergeRestoredSettings(device, backup).opdsCatalogs[0]!.accessToken).toBe('AT');
  });

  it('never signs this device out of or into a server it did not choose', () => {
    const device = makeSettings({
      readwise: { enabled: true, accessToken: 'device-token', lastSyncedAt: 0 },
    });
    // A backup with credentials from another account replaces the connection whole.
    const backup = sanitizeSettingsForBackup(
      makeSettings({
        readwise: { enabled: false, accessToken: 'other-token', lastSyncedAt: 0 },
      }),
      { includeCredentials: true },
    );
    const merged = mergeRestoredSettings(device, backup);
    expect(merged.readwise).toMatchObject({ enabled: false, accessToken: 'other-token' });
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

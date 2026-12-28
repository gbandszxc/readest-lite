// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: vi.fn(() => false),
}));

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));

import {
  createBasicAuth,
  createDigestAuth,
  fetchOPDS,
  needsNativeImageFetch,
  probeAuth,
  probeFilename,
  withOriginSuppressed,
} from '@/app/opds/utils/opdsReq';

type FakeResponseInit = {
  status?: number;
  body?: string;
  wwwAuthenticate?: string;
  headers?: Record<string, string>;
};

const makeResponse = ({
  status = 200,
  body = '',
  wwwAuthenticate,
  headers = {},
}: FakeResponseInit = {}) => {
  const allHeaders = new Map(
    Object.entries({
      ...headers,
      ...(wwwAuthenticate ? { 'www-authenticate': wwwAuthenticate } : {}),
    }).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => allHeaders.get(name.toLowerCase()) ?? null },
    text: async () => body,
    body: { cancel: vi.fn() },
  };
};

beforeEach(() => {
  vi.mocked(isTauriAppPlatform).mockReturnValue(false);
  vi.mocked(tauriFetch).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('needsNativeImageFetch', () => {
  it('fetches plain-http images natively on Tauri, where the webview blocks them as mixed content', () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    expect(needsNativeImageFetch('http://my-opds-server.local/covers/book.jpg')).toBe(true);
  });

  it('leaves https images to the webview on Tauri', () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    expect(needsNativeImageFetch('https://opds.example.com/cover.jpg')).toBe(false);
  });

  it('never applies on the web', () => {
    expect(needsNativeImageFetch('http://my-opds-server.local/covers/book.jpg')).toBe(false);
  });
});

describe('withOriginSuppressed', () => {
  it('adds an empty Origin on Tauri so the plugin drops the header', () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    expect(withOriginSuppressed({ Accept: '*/*' })).toEqual({ Origin: '', Accept: '*/*' });
  });

  it('lets a user-defined custom Origin header win', () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    expect(withOriginSuppressed({ Origin: 'https://allowed.example.com' })).toEqual({
      Origin: 'https://allowed.example.com',
    });
    expect(withOriginSuppressed({ origin: 'https://allowed.example.com' })).toEqual({
      origin: 'https://allowed.example.com',
    });
  });

  it('does not touch web requests', () => {
    expect(withOriginSuppressed({ Accept: '*/*' })).toEqual({ Accept: '*/*' });
  });
});

describe('auth header creation', () => {
  it('encodes Basic credentials as UTF-8', () => {
    const expected = btoa(String.fromCharCode(...new TextEncoder().encode('alice:päss')));
    expect(createBasicAuth('alice', 'päss')).toBe(`Basic ${expected}`);
  });

  it('creates a Digest header with the challenge fields', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const header = await createDigestAuth(
      'alice',
      's3cret',
      'Digest realm="opds", nonce="abc123", qop="auth", algorithm="MD5", opaque="op"',
      'GET',
      '/opds?page=1',
    );
    expect(header).toMatch(/^Digest /);
    expect(header).toContain('username="alice"');
    expect(header).toContain('realm="opds"');
    expect(header).toContain('nonce="abc123"');
    expect(header).toContain('uri="/opds?page=1"');
    expect(header).toContain('response="');
    expect(header).toContain('qop="auth"');
    expect(header).toContain('opaque="op"');
  });
});

describe('probeFilename', () => {
  it('reads RFC 5987, quoted and plain Content-Disposition filenames', async () => {
    await expect(
      probeFilename({ 'content-disposition': "attachment; filename*=UTF-8''caf%C3%A9.epub" }),
    ).resolves.toBe('café.epub');
    await expect(
      probeFilename({ 'content-disposition': 'attachment; filename="My Book.epub"' }),
    ).resolves.toBe('My Book.epub');
    await expect(
      probeFilename({ 'content-disposition': 'attachment; filename=plain.epub' }),
    ).resolves.toBe('plain.epub');
    await expect(probeFilename({})).resolves.toBe('');
  });
});

describe('probeAuth', () => {
  it('returns null without credentials', async () => {
    await expect(probeAuth('https://opds.example.com/feed')).resolves.toBeNull();
    expect(tauriFetch).not.toHaveBeenCalled();
  });

  it('suppresses the webview Origin header on the HEAD probe', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.mocked(tauriFetch).mockResolvedValue(makeResponse({ status: 200 }) as unknown as Response);

    const auth = await probeAuth('https://komga.example.com/opds/v2/catalog', 'alice', 's3cret');

    expect(auth).toBe(`Basic ${btoa('alice:s3cret')}`);
    expect(tauriFetch).toHaveBeenCalledTimes(1);
    const init = vi.mocked(tauriFetch).mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)['Origin']).toBe('');
    expect(init.method).toBe('HEAD');
  });

  it('negotiates Digest when challenged', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      makeResponse({
        status: 401,
        wwwAuthenticate: 'Digest realm="opds", nonce="abc123", qop="auth"',
      }) as unknown as Response,
    );
    vi.stubGlobal('fetch', fetchMock);
    const auth = await probeAuth('https://opds.example.com/feed', 'alice', 's3cret');
    expect(auth).toMatch(/^Digest /);
    expect(auth).toContain('username="alice"');
    expect(auth).toContain('realm="opds"');
    expect(auth).toContain('nonce="abc123"');
    expect(auth).toContain('uri="/feed"');
    expect(auth).toContain('qop="auth"');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('https://opds.example.com/feed');
    expect(init.method).toBe('HEAD');
    expect(tauriFetch).not.toHaveBeenCalled();
  });

  it('lets the caller cut the HEAD probe off, but only while it runs', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    const fetchSignal = () => (vi.mocked(tauriFetch).mock.lastCall![1] as RequestInit).signal!;

    const running = new AbortController();
    vi.mocked(tauriFetch).mockImplementationOnce((_url, init) => {
      const signal = init?.signal;
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject('cancelled'));
      }) as unknown as Promise<Response>;
    });
    const cutOff = probeAuth(
      'https://opds.example.com/feed',
      'alice',
      's3cret',
      false,
      {},
      false,
      running.signal,
    );
    running.abort();
    await expect(cutOff).rejects.toBe('cancelled');

    const finished = new AbortController();
    vi.mocked(tauriFetch).mockResolvedValue(makeResponse({ status: 200 }) as unknown as Response);
    await probeAuth(
      'https://opds.example.com/feed',
      'alice',
      's3cret',
      false,
      {},
      false,
      finished.signal,
    );
    finished.abort();
    expect(fetchSignal().aborted).toBe(false);

    vi.mocked(tauriFetch).mockClear();
    await expect(
      probeAuth(
        'https://opds.example.com/feed',
        'alice',
        's3cret',
        false,
        {},
        false,
        finished.signal,
      ),
    ).rejects.toThrow();
    expect(tauriFetch).not.toHaveBeenCalled();
  });
});

describe('fetchOPDS', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('sends Basic auth preemptively when credentials are provided', async () => {
    fetchMock.mockResolvedValue(makeResponse({ status: 200, body: '<feed/>' }));
    await fetchOPDS('https://opds.example.com/feed', 'alice', 's3cret');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)['Authorization']).toBe(
      `Basic ${btoa('alice:s3cret')}`,
    );
  });

  it('does not send an Authorization header without credentials', async () => {
    fetchMock.mockResolvedValue(makeResponse({ status: 200, body: '<feed/>' }));
    await fetchOPDS('https://opds.example.com/feed');
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)['Authorization']).toBeUndefined();
  });

  it('recovers when a Digest-only server rejects the preemptive Basic header with 400', async () => {
    fetchMock
      .mockResolvedValueOnce(
        makeResponse({ status: 400, body: 'Unsupported authentication method' }),
      )
      .mockResolvedValueOnce(
        makeResponse({
          status: 401,
          wwwAuthenticate: 'Digest realm="calibre", nonce="abc123", algorithm="MD5", qop="auth"',
        }),
      )
      .mockResolvedValueOnce(makeResponse({ status: 200, body: '<feed/>' }));

    const res = await fetchOPDS('http://calibre.example.com/opds', 'alice', 's3cret');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const bareHeaders = (fetchMock.mock.calls[1]![1] as RequestInit).headers as Record<
      string,
      string
    >;
    expect(bareHeaders['Authorization']).toBeUndefined();
    const digestHeaders = (fetchMock.mock.calls[2]![1] as RequestInit).headers as Record<
      string,
      string
    >;
    expect(digestHeaders['Authorization']).toMatch(/^Digest /);
    expect(res.status).toBe(200);
  });

  it('retries with Digest auth when the server issues a Digest challenge', async () => {
    fetchMock
      .mockResolvedValueOnce(
        makeResponse({
          status: 401,
          wwwAuthenticate: 'Digest realm="opds", nonce="abc123", qop="auth"',
        }),
      )
      .mockResolvedValueOnce(makeResponse({ status: 200, body: '<feed/>' }));

    const res = await fetchOPDS('https://opds.example.com/feed', 'alice', 's3cret');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const headers = (fetchMock.mock.calls[1]![1] as RequestInit).headers as Record<string, string>;
    expect(headers['Authorization']).toMatch(/^Digest /);
    expect(res.status).toBe(200);
  });

  it('on Tauri, suppresses the webview Origin header and verifies TLS unless allowed', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.mocked(tauriFetch).mockResolvedValue(
      makeResponse({ status: 200, body: '<feed/>' }) as unknown as Response,
    );
    const url = 'https://opds.example.com/feed';

    await fetchOPDS(url, 'alice', 's3cret');
    let init = vi.mocked(tauriFetch).mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)['Origin']).toBe('');
    expect(init).not.toHaveProperty('danger');

    vi.mocked(tauriFetch).mockClear();
    await fetchOPDS(url, 'alice', 's3cret', false, {}, {}, true);
    init = vi.mocked(tauriFetch).mock.calls[0]![1] as RequestInit;
    expect(init).toMatchObject({
      danger: { acceptInvalidCerts: true, acceptInvalidHostnames: true },
    });
  });

  it('lets a user-defined custom Origin header win on Tauri', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.mocked(tauriFetch).mockResolvedValue(
      makeResponse({ status: 200, body: '<feed/>' }) as unknown as Response,
    );
    await fetchOPDS(
      'https://komga.example.com/opds/v2/catalog',
      'alice',
      's3cret',
      false,
      {},
      { origin: 'https://allowed.example.com' },
    );
    const init = vi.mocked(tauriFetch).mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers as HeadersInit).get('origin')).toBe(
      'https://allowed.example.com',
    );
  });

  it('does not add an Origin header to web-platform requests', async () => {
    fetchMock.mockResolvedValue(makeResponse({ status: 200, body: '<feed/>' }));
    await fetchOPDS('https://komga.example.com/opds/v2/catalog', 'alice', 's3cret');
    const headers = (fetchMock.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
    expect('Origin' in headers).toBe(false);
  });
});

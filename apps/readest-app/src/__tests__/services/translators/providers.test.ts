// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';
import { initSimpleCC, runSimpleCC } from '@/utils/simplecc';

const h = vi.hoisted(() => ({ aiFetch: vi.fn() }));

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: vi.fn(() => false),
}));

vi.mock('@/utils/misc', () => ({
  stubTranslation: (s: string) => s,
}));

vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: vi.fn(),
}));

vi.mock('@/utils/simplecc', () => ({
  initSimpleCC: vi.fn(async () => {}),
  runSimpleCC: vi.fn((text: string) => text.replace(/只/g, '隻').replace(/过/g, '過')),
}));

vi.mock('@/services/ai/utils/httpFetch', () => ({
  getAIFetch: () => h.aiFetch,
}));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// ---------------------------------------------------------------------------
// Google Translate Provider
// ---------------------------------------------------------------------------
describe('googleProvider', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(tauriFetch).mockReset();
    // Other suites flip the platform mock to Tauri; google must behave the same
    // either way, so start each test from the default.
    vi.mocked(isTauriAppPlatform).mockReturnValue(false);
    // The provider keeps a module-level concurrency counter, so each test needs
    // a fresh module.
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns empty array for empty input', async () => {
    const { googleProvider } = await import('@/services/translators/providers/google');
    const result = await googleProvider.translate([], 'en', 'fr');
    expect(result).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('translates text array', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [[['Bonjour', 'Hello']]],
    });

    const { googleProvider } = await import('@/services/translators/providers/google');
    const result = await googleProvider.translate(['Hello'], 'en', 'fr');
    expect(result).toEqual(['Bonjour']);
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('preserves empty strings in input', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [[['translated', 'original']]],
    });

    const { googleProvider } = await import('@/services/translators/providers/google');
    const result = await googleProvider.translate(['', 'Hello'], 'en', 'fr');
    expect(result[0]).toBe('');
    expect(result[1]).toBe('translated');
  });

  it('throws on non-OK response', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const { googleProvider } = await import('@/services/translators/providers/google');
    await expect(googleProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'Translation failed with status 500',
    );
  });

  it('asks as the Chrome dictionary client, which Google still serves (#9057)', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [[['Hallo', 'Hello']]],
    });

    const { googleProvider } = await import('@/services/translators/providers/google');
    await googleProvider.translate(['Hello'], 'en', 'de');

    const url = new URL(String(mockFetch.mock.calls[0]![0]));
    expect(url.origin + url.pathname).toBe('https://translate.googleapis.com/translate_a/single');
    expect(url.searchParams.get('client')).toBe('dict-chrome-ex');
  });

  it('retries a server error once', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => [[['Hallo', 'Hello']]] });

    const { googleProvider } = await import('@/services/translators/providers/google');
    await expect(googleProvider.translate(['Hello'], 'en', 'de')).resolves.toEqual(['Hallo']);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry a refusal', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 429 });

    const { googleProvider } = await import('@/services/translators/providers/google');
    await expect(googleProvider.translate(['Hello'], 'en', 'de')).rejects.toThrow(
      'Translation failed with status 429',
    );
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('falls back to original text when response format is unexpected', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });

    const { googleProvider } = await import('@/services/translators/providers/google');
    const result = await googleProvider.translate(['Hello'], 'en', 'fr');
    expect(result).toEqual(['Hello']);
  });

  it('caps concurrent requests instead of fanning out over the whole page', async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    mockFetch.mockImplementation(async () => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      return { ok: true, status: 200, json: async () => [[['translated', 'original']]] };
    });

    const { googleProvider } = await import('@/services/translators/providers/google');
    const lines = Array.from({ length: 24 }, (_, index) => `line ${index}`);
    const result = await googleProvider.translate(lines, 'en', 'zh-CN');

    expect(result).toHaveLength(24);
    expect(result.every((line) => line === 'translated')).toBe(true);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(4);
    expect(mockFetch).toHaveBeenCalledTimes(24);
  });

  it('on Tauri, retries through the Rust HTTP plugin when the webview fetch fails (#9057)', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    vi.mocked(tauriFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [[['Некоторые люди думали', 'Some people thought']]],
    } as unknown as Response);

    const { googleProvider } = await import('@/services/translators/providers/google');
    await expect(googleProvider.translate(['Some people thought'], 'auto', 'ru')).resolves.toEqual([
      'Некоторые люди думали',
    ]);
    expect(mockFetch).toHaveBeenCalledOnce();
    expect(vi.mocked(tauriFetch)).toHaveBeenCalledOnce();
  });

  it('on Tauri, reports the status the Rust HTTP plugin got instead of "Failed to fetch"', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    vi.mocked(tauriFetch).mockResolvedValue({ ok: false, status: 429 } as unknown as Response);

    const { googleProvider } = await import('@/services/translators/providers/google');
    await expect(googleProvider.translate(['Hello'], 'en', 'ru')).rejects.toThrow(
      'Translation failed with status 429',
    );
  });

  it('on the web, has no second route: the webview error stands', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'));

    const { googleProvider } = await import('@/services/translators/providers/google');
    await expect(googleProvider.translate(['Hello'], 'en', 'ru')).rejects.toThrow(
      'Failed to fetch',
    );
    expect(vi.mocked(tauriFetch)).not.toHaveBeenCalled();
  });

  it('has correct provider metadata and needs no account', async () => {
    const { googleProvider } = await import('@/services/translators/providers/google');
    expect(googleProvider.name).toBe('google');
    expect(googleProvider.label).toBe('Google Translate');
    expect(googleProvider.preservesMarkup).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Yandex Translate Provider
// ---------------------------------------------------------------------------
describe('yandexProvider', () => {
  const mockTauriFetch = vi.mocked(tauriFetch);

  const sessionResponse = () => ({
    ok: true,
    status: 200,
    url: 'https://translate.yandex.ru/props/api/v1.0/sessions',
    json: async () => ({
      session: {
        id: 'test-session-id',
        creationTimestamp: Math.floor(Date.now() / 1000),
        maxAge: 604800,
      },
    }),
  });

  const translateCalls = () =>
    mockTauriFetch.mock.calls.filter(([url]) => String(url).includes('/tr.json/translate'));
  const sessionCalls = () =>
    mockTauriFetch.mock.calls.filter(([url]) => String(url).includes('/sessions'));

  function mockYandexFlow(translateJson: (text: string) => unknown) {
    mockTauriFetch.mockImplementation(async (url, init) => {
      if (String(url).includes('/sessions')) return sessionResponse() as unknown as Response;
      const text = new URLSearchParams((init?.body as string) ?? '').get('text') ?? '';
      return {
        ok: true,
        status: 200,
        json: async () => translateJson(text),
      } as unknown as Response;
    });
  }

  beforeEach(() => {
    mockTauriFetch.mockReset();
    mockFetch.mockReset();
    vi.mocked(initSimpleCC).mockClear();
    vi.mocked(runSimpleCC).mockClear();
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    // Reset the module-level session cache between tests by re-importing.
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('returns empty array for empty input', async () => {
    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    expect(await yandexProvider.translate([], 'en', 'fr')).toEqual([]);
    expect(mockTauriFetch).not.toHaveBeenCalled();
  });

  it('is disabled and refuses to run on the web, while needing no Readest token on Tauri', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(false);
    const web = (await import('@/services/translators/providers/yandex')).yandexProvider;
    expect(web.disabled).toBe(true);
    await expect(web.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'Yandex Translate requires the native app',
    );
    expect(mockTauriFetch).not.toHaveBeenCalled();

    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.resetModules();
    const native = (await import('@/services/translators/providers/yandex')).yandexProvider;
    expect(native.disabled).toBe(false);
    mockYandexFlow(() => ({ code: 200, lang: 'en-fr', text: ['Bonjour'] }));
    expect(await native.translate(['Hello'], 'en', 'fr')).toEqual(['Bonjour']);
  });

  it('translates directly through the Yandex session and translate APIs', async () => {
    mockYandexFlow(() => ({ code: 200, lang: 'en-fr', text: ['Bonjour'] }));

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    const result = await yandexProvider.translate(['Hello'], 'en', 'fr');
    expect(result).toEqual(['Bonjour']);

    expect(sessionCalls()).toHaveLength(1);
    expect(String(sessionCalls()[0]![0])).toContain('https://translate.yandex.ru/');

    expect(translateCalls()).toHaveLength(1);
    const [url, opts] = translateCalls()[0]!;
    expect(String(url)).toContain('https://translate.yandex.net/api/v1/tr.json/translate');
    const query = new URLSearchParams(String(url).split('?')[1]);
    expect(query.get('source_lang')).toBe('en');
    expect(query.get('target_lang')).toBe('fr');
    expect(query.get('sid')).toBe('test-session-id-5-0');
    expect(opts?.method).toBe('POST');
    expect((opts?.headers as Record<string, string>)['Authorization']).toBeUndefined();
    const body = new URLSearchParams(opts?.body as string);
    expect(body.get('text')).toBe('Hello');
  });

  it('does not abort completed native requests when the caller cancels later', async () => {
    mockYandexFlow(() => ({ code: 200, text: ['Bonjour'] }));
    const caller = new AbortController();
    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await yandexProvider.translate(['Hello'], 'en', 'fr', null, false, caller.signal);
    caller.abort();
    expect(mockTauriFetch.mock.calls.map(([, init]) => init?.signal?.aborted)).toEqual([
      false,
      false,
    ]);
  });

  it('omits source_lang for automatic detection when source language is AUTO', async () => {
    mockYandexFlow(() => ({ code: 200, lang: 'en-fr', text: ['Bonjour'] }));

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await yandexProvider.translate(['Hello'], 'AUTO', 'fr');

    const query = new URLSearchParams(String(translateCalls()[0]![0]).split('?')[1]);
    expect(query.has('source_lang')).toBe(false);
  });

  it.each(['zh-Hans', 'zh-Hant'])('normalizes Chinese locale %s to zh', async (targetLang) => {
    mockYandexFlow(() => ({ code: 200, text: ['你好'] }));

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await yandexProvider.translate(['Hello'], 'en', targetLang);

    const query = new URLSearchParams(String(translateCalls()[0]![0]).split('?')[1]);
    expect(query.get('target_lang')).toBe('zh');
  });

  it('converts Traditional Chinese replies locally', async () => {
    mockYandexFlow(() => ({ code: 200, text: ['那只敏捷的棕色狐狸。'] }));

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    const [text] = await yandexProvider.translate(['Hello'], 'en', 'zh-TW');
    expect(text).toBe('那隻敏捷的棕色狐狸。');
    expect(initSimpleCC).toHaveBeenCalled();
  });

  it('reuses the yandex session across calls', async () => {
    mockYandexFlow(() => ({ code: 200, lang: 'en-fr', text: ['Bonjour'] }));

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await yandexProvider.translate(['Hello'], 'en', 'fr');
    await yandexProvider.translate(['World'], 'en', 'fr');

    expect(sessionCalls()).toHaveLength(1);
    expect(translateCalls()).toHaveLength(2);
  });

  it('throws when the session request fails', async () => {
    mockTauriFetch.mockResolvedValue(new Response('Forbidden', { status: 403 }));

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await expect(yandexProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'yandex session request failed with status 403',
    );
  });

  it('rejects a session response with an invalid lifetime', async () => {
    mockTauriFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ session: { id: 'test-session-id' } }),
    } as unknown as Response);

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await expect(yandexProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'yandex session request failed: malformed response',
    );
  });

  it('retries once with a fresh session after a session-specific error', async () => {
    let sessionNumber = 0;
    mockTauriFetch.mockImplementation(async (url) => {
      if (String(url).includes('/sessions')) {
        sessionNumber++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            session: {
              id: `test-session-${sessionNumber}`,
              creationTimestamp: Math.floor(Date.now() / 1000),
              maxAge: 604800,
            },
          }),
        } as unknown as Response;
      }
      if (translateCalls().length === 1) {
        return {
          ok: false,
          status: 403,
          json: async () => ({ code: 403, message: 'Invalid session' }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: 200, text: ['Bonjour'] }),
      } as unknown as Response;
    });

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await expect(yandexProvider.translate(['Hello'], 'en', 'fr')).resolves.toEqual(['Bonjour']);
    expect(sessionCalls()).toHaveLength(2);
    expect(translateCalls()).toHaveLength(2);
  });

  it('throws on non-session translate errors without dropping the session', async () => {
    mockTauriFetch.mockImplementation(async (url) => {
      if (String(url).includes('/sessions')) return sessionResponse() as unknown as Response;
      return { ok: false, status: 500, json: async () => ({}) } as unknown as Response;
    });

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await expect(yandexProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'yandex translate failed with status 500',
    );

    mockYandexFlow(() => ({ code: 200, lang: 'en-fr', text: ['Bonjour'] }));
    const result = await yandexProvider.translate(['Hello'], 'en', 'fr');
    expect(result).toEqual(['Bonjour']);
    expect(sessionCalls()).toHaveLength(1);
  });

  it('throws when the translate response shape is unexpected', async () => {
    mockYandexFlow(() => ({ code: 200, text: 'Bonjour' }));

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await expect(yandexProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'yandex translate failed: malformed response',
    );
  });

  it('throws a malformed-response error for a 200 non-JSON response', async () => {
    mockTauriFetch.mockImplementation(async (url) => {
      if (String(url).includes('/sessions')) return sessionResponse() as unknown as Response;
      return {
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      } as unknown as Response;
    });

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    await expect(yandexProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'yandex translate failed: malformed response',
    );
  });

  it('splits long texts into chunks under the request limit and rejoins them', async () => {
    const sent: string[] = [];
    mockYandexFlow((text) => {
      sent.push(text);
      return { code: 200, text: [text] };
    });

    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    const sentence = 'The quick brown fox jumps over the lazy dog. ';
    const long = sentence.repeat(20);
    const [result] = await yandexProvider.translate([long], 'en', 'fr');

    expect(sent.length).toBeGreaterThan(1);
    expect(sent.every((text) => text.length <= 600)).toBe(true);
    expect(sent.join('')).toBe(long);
    expect(result).toBe(long);
  });

  it('has correct provider metadata', async () => {
    const { yandexProvider } = await import('@/services/translators/providers/yandex');
    expect(yandexProvider.name).toBe('yandex');
    expect(yandexProvider.label).toBe('Yandex Translate');
  });
});

// ---------------------------------------------------------------------------
// Bing auth page parsing
// ---------------------------------------------------------------------------
const BING_PAGE = `
  <html><script>var IG:"01CE353230DE4BFD8A44466FDD91401A";</script>
  <div data-iid="translator.5025"></div>
  <script>var params_AbusePreventionHelper = [1786092445798,"page-token",3600000];</script>
  </html>
`;

describe('parseBingAuthParams', () => {
  it('extracts the auth material from the translator page', async () => {
    const { parseBingAuthParams } = await import('@/services/translators/providers/azureShared');
    const params = parseBingAuthParams(BING_PAGE, 1_000_000);
    expect(params.ig).toBe('01CE353230DE4BFD8A44466FDD91401A');
    expect(params.iid).toBe('translator.5025');
    expect(params.key).toBe('1786092445798');
    expect(params.token).toBe('page-token');
    expect(params.expiresAt).toBe(1_000_000 + 3_600_000 - 60_000);
  });

  it('stamps expiry against the supplied clock, not the page timestamp', async () => {
    const { parseBingAuthParams } = await import('@/services/translators/providers/azureShared');
    expect(parseBingAuthParams(BING_PAGE, 5_000).expiresAt).toBe(5_000 + 3_600_000 - 60_000);
  });

  it('throws when the page markup no longer carries the auth params', async () => {
    const { parseBingAuthParams } = await import('@/services/translators/providers/azureShared');
    expect(() => parseBingAuthParams('<html>nothing here</html>', 0)).toThrow(
      'could not parse the translator page',
    );
  });
});

// ---------------------------------------------------------------------------
// Azure Translator Provider (backed by the Bing Translator web API)
// ---------------------------------------------------------------------------
describe('azureProvider', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(tauriFetch).mockReset();
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const translationBody = (text: string) => ({
    ok: true,
    status: 200,
    json: async () => [{ translations: [{ text }] }],
  });

  const pageResponse = (url = 'https://www.bing.com/translator') => ({
    ok: true,
    status: 200,
    url,
    text: async () => BING_PAGE,
  });

  it('returns empty array for empty input', async () => {
    const { azureProvider } = await import('@/services/translators/providers/azure');
    const result = await azureProvider.translate([], 'en', 'fr');
    expect(result).toEqual([]);
    expect(tauriFetch).not.toHaveBeenCalled();
  });

  it('is disabled and refuses to run on the web, while working on Tauri with no account', async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(false);
    const web = (await import('@/services/translators/providers/azure')).azureProvider;
    expect(web.disabled).toBe(true);
    await expect(web.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'Azure Translator requires the native app',
    );
    expect(tauriFetch).not.toHaveBeenCalled();

    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.resetModules();
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce(translationBody('Bonjour') as unknown as Response);
    const native = (await import('@/services/translators/providers/azure')).azureProvider;
    expect(native.disabled).toBe(false);
    expect(await native.translate(['Hello'], 'en', 'fr')).toEqual(['Bonjour']);
  });

  it('scrapes bing directly on Tauri', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce(translationBody('Bonjour') as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    const result = await azureProvider.translate(['Hello'], 'en', 'fr');
    expect(result).toEqual(['Bonjour']);

    const urls = vi.mocked(tauriFetch).mock.calls.map((call) => String(call[0]));
    expect(urls[0]).toBe('https://www.bing.com/translator');
    expect(urls[1]).toContain('https://www.bing.com/ttranslatev3');
    expect(urls[1]).toContain('IG=01CE353230DE4BFD8A44466FDD91401A');
    expect(urls[1]).toContain('IID=translator.5025');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('splits texts over the 1000 character limit and rejoins them', async () => {
    const sentTexts: string[] = [];
    vi.mocked(tauriFetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/translator')) return pageResponse() as unknown as Response;
      const text = new URLSearchParams(init?.body as string).get('text')!;
      sentTexts.push(text);
      return {
        ok: true,
        status: 200,
        json: async () => [{ translations: [{ text: `<${text}>` }] }],
      } as unknown as Response;
    });

    const sentence = 'The quick brown fox jumps over the lazy dog. ';
    const long = sentence.repeat(60);
    const { azureProvider } = await import('@/services/translators/providers/azure');
    const [result] = await azureProvider.translate([long], 'en', 'fr');

    expect(sentTexts.length).toBeGreaterThan(1);
    expect(sentTexts.every((text) => text.length <= 1000)).toBe(true);
    expect(sentTexts.join('')).toBe(long);
    expect(result).toBe(sentTexts.map((text) => `<${text}>`).join(''));
  });

  it('cuts a long text between sentences, not at the A. of A. D. (#8462)', async () => {
    const sentTexts: string[] = [];
    vi.mocked(tauriFetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/translator')) return pageResponse() as unknown as Response;
      sentTexts.push(new URLSearchParams(init?.body as string).get('text')!);
      return {
        ok: true,
        status: 200,
        json: async () => [{ translations: [{ text: 'x' }] }],
      } as unknown as Response;
    });

    const filler = 'The quick brown fox jumps over the lazy dog. '.repeat(17);
    const sentence =
      'There has been greater agreement as to the probability that the third portion of the Hebrew Bible, the Writings, did not attain to full canonicity prior to the end of the first century A. D., though it is not clear whether this occurred at the rabbinic Council of Jamnia (A. D. 90).';
    const { azureProvider } = await import('@/services/translators/providers/azure');
    await azureProvider.translate([filler + sentence], 'en', 'fr');

    expect(sentTexts).toEqual([filler, sentence]);
  });

  it('sends Bing language codes rather than maximized culture codes', async () => {
    const sentBodies: URLSearchParams[] = [];
    vi.mocked(tauriFetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/translator')) return pageResponse() as unknown as Response;
      sentBodies.push(new URLSearchParams(String(init?.body ?? '')));
      return translationBody('translated') as unknown as Response;
    });

    const { azureProvider } = await import('@/services/translators/providers/azure');
    await azureProvider.translate(['Hello'], 'AUTO', 'en');
    await azureProvider.translate(['Hello'], 'en', 'zh-CN');

    expect(sentBodies[0]!.get('fromLang')).toBe('auto-detect');
    expect(sentBodies[0]!.get('to')).toBe('en');
    expect(sentBodies[1]!.get('fromLang')).toBe('en');
    expect(sentBodies[1]!.get('to')).toBe('zh-Hans');
  });

  it('reuses cached auth params across calls', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce(translationBody('Bonjour') as unknown as Response)
      .mockResolvedValueOnce(translationBody('Monde') as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    await azureProvider.translate(['Hello'], 'en', 'fr');
    await azureProvider.translate(['World'], 'en', 'fr');

    const pageCalls = vi
      .mocked(tauriFetch)
      .mock.calls.filter((call) => String(call[0]).includes('/translator'));
    expect(pageCalls).toHaveLength(1);
  });

  it('re-authenticates once when the token is rejected with statusCode 205', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ statusCode: 205 }),
      } as unknown as Response)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce(translationBody('Bonjour') as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    const result = await azureProvider.translate(['Hello'], 'en', 'fr');
    expect(result).toEqual(['Bonjour']);

    const pageCalls = vi
      .mocked(tauriFetch)
      .mock.calls.filter((call) => String(call[0]).includes('/translator'));
    expect(pageCalls).toHaveLength(2);
  });

  it('throws rather than looping when re-authentication still fails', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ statusCode: 205 }),
      } as unknown as Response)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ statusCode: 205 }),
      } as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    await expect(azureProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'bing translate failed with status 205',
    );
  });

  it('posts translations to the bing host that served the translator page', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse('https://cn.bing.com/translator') as unknown as Response)
      .mockResolvedValueOnce(translationBody('你好') as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    const result = await azureProvider.translate(['Hello'], 'en', 'zh-CN');
    expect(result).toEqual(['你好']);

    const urls = vi.mocked(tauriFetch).mock.calls.map((call) => String(call[0]));
    expect(urls[0]).toBe('https://www.bing.com/translator');
    expect(urls[1]).toMatch(/^https:\/\/cn\.bing\.com\/ttranslatev3\?/);
  });

  it('throws a malformed-response error for a 200 non-JSON translate body', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected end of JSON input');
        },
      } as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    await expect(azureProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'bing translate failed: malformed response',
    );
  });

  it('preserves empty strings', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce(translationBody('Monde') as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    const result = await azureProvider.translate(['', 'World'], 'en', 'fr');
    expect(result[0]).toBe('');
    expect(result[1]).toBe('Monde');
  });

  it('throws when the auth request fails', async () => {
    vi.mocked(tauriFetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => '',
    } as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    await expect(azureProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'bing translate auth failed with status 403',
    );
  });

  it('throws when the translation request fails', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce({ ok: false, status: 500 } as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    await expect(azureProvider.translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'bing translate failed with status 500',
    );
  });

  it('falls back to original text when the response format is unexpected', async () => {
    vi.mocked(tauriFetch)
      .mockResolvedValueOnce(pageResponse() as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as unknown as Response);

    const { azureProvider } = await import('@/services/translators/providers/azure');
    const result = await azureProvider.translate(['Hello'], 'en', 'fr');
    expect(result).toEqual(['Hello']);
  });

  it('has correct provider metadata', async () => {
    const { azureProvider } = await import('@/services/translators/providers/azure');
    expect(azureProvider.name).toBe('azure');
    expect(azureProvider.label).toBe('Azure Translator');
    expect(azureProvider.preservesMarkup).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Custom DeepL Translator (BYOK, no account or premium gate)
// ---------------------------------------------------------------------------
describe('custom DeepL translator', () => {
  const config = {
    id: 'dl',
    type: 'deepl' as const,
    name: 'My DeepL',
    apiKey: 'k:fx',
    addedAt: 1,
    updatedAt: 1,
  };

  const ok = (...texts: string[]) => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => ({ translations: texts.map((text) => ({ text })) }),
  });

  beforeEach(() => {
    h.aiFetch.mockReset();
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const sentBody = () => JSON.parse(String(h.aiFetch.mock.calls[0]![1].body));

  it('posts to the DeepL API with the configured key', async () => {
    h.aiFetch.mockResolvedValue(ok('Bonjour', 'Monde'));

    const { createDeepLTranslator } = await import('@/services/translators/custom/deepl');
    const provider = createDeepLTranslator(config);
    const result = await provider.translate(['Hello', '', 'World'], 'en', 'fr');

    expect(provider.name).toBe('custom:dl');
    expect(provider.label).toBe('My DeepL');
    expect(result).toEqual(['Bonjour', '', 'Monde']);
    expect(String(h.aiFetch.mock.calls[0]![0])).toBe('https://api-free.deepl.com/v2/translate');
    const init = h.aiFetch.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)['Authorization']).toBe('DeepL-Auth-Key k:fx');
    expect(sentBody()).toMatchObject({ text: ['Hello', 'World'], target_lang: 'FR' });
  });

  it('sends the script subtag in canonical case, not upper-cased', async () => {
    h.aiFetch.mockResolvedValue(ok('那隻敏捷的棕色狐狸。'));

    const { createDeepLTranslator } = await import('@/services/translators/custom/deepl');
    await createDeepLTranslator(config).translate(['The quick brown fox.'], 'en', 'zh-TW');
    expect(sentBody().target_lang).toBe('ZH-Hant');
  });

  it('keeps the simplified target working', async () => {
    h.aiFetch.mockResolvedValue(ok('那只敏捷的棕色狐狸。'));

    const { createDeepLTranslator } = await import('@/services/translators/custom/deepl');
    await createDeepLTranslator(config).translate(['The quick brown fox.'], 'en', 'zh-CN');
    expect(sentBody().target_lang).toBe('ZH-Hans');
  });

  it('applies the same casing to a Chinese source language', async () => {
    h.aiFetch.mockResolvedValue(ok('The quick brown fox.'));

    const { createDeepLTranslator } = await import('@/services/translators/custom/deepl');
    await createDeepLTranslator(config).translate(['那隻敏捷的棕色狐狸。'], 'zh-TW', 'en');
    expect(sentBody().source_lang).toBe('ZH-Hant');
    expect(sentBody().target_lang).toBe('EN');
  });

  it('uses the pro endpoint for a non-free key and omits source_lang for AUTO', async () => {
    h.aiFetch.mockResolvedValue(ok('The quick brown fox.'));

    const { createDeepLTranslator } = await import('@/services/translators/custom/deepl');
    await createDeepLTranslator({ ...config, apiKey: 'pro-key' }).translate(
      ['The quick brown fox.'],
      'AUTO',
      'de',
    );
    expect(String(h.aiFetch.mock.calls[0]![0])).toBe('https://api.deepl.com/v2/translate');
    expect(sentBody()).not.toHaveProperty('source_lang');
  });

  it('maps auth failures and quota errors', async () => {
    h.aiFetch.mockResolvedValueOnce({ ...ok(''), ok: false, status: 403 });
    const { createDeepLTranslator } = await import('@/services/translators/custom/deepl');
    await expect(createDeepLTranslator(config).translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'Unauthorized',
    );

    h.aiFetch.mockResolvedValueOnce({ ...ok(''), ok: false, status: 456 });
    await expect(createDeepLTranslator(config).translate(['Hello'], 'en', 'fr')).rejects.toThrow(
      'DeepL quota exceeded for My DeepL',
    );
  });
});

// ---------------------------------------------------------------------------
// Registry and custom OpenAI-compatible translators (no account/premium gate)
// ---------------------------------------------------------------------------
describe('provider registry availability handling', () => {
  const llmConfig = {
    id: 'llm',
    type: 'openai-compatible' as const,
    name: 'My LLM',
    baseUrl: 'https://llm.example/v1',
    model: 'm1',
    addedAt: 1,
    updatedAt: 1,
  };
  const deeplConfig = {
    id: 'dl',
    type: 'deepl' as const,
    name: 'My DeepL',
    apiKey: 'k:fx',
    addedAt: 1,
    updatedAt: 1,
  };

  beforeEach(async () => {
    vi.mocked(isTauriAppPlatform).mockReturnValue(false);
    // The custom translator registry reads the store's saved configs.
    const { useCustomTranslatorStore } = await import('@/store/customTranslatorStore');
    useCustomTranslatorStore.setState({ translators: [], prompts: [], loaded: true });
  });

  it('keeps yandex in getTranslators() so the UI can render it', async () => {
    const { getTranslators } = await import('@/services/translators/providers');
    const names = getTranslators().map((t) => t.name);
    expect(names).toContain('yandex');
    expect(names).toContain('google');
    expect(names).toContain('azure');
  });

  it('isTranslatorAvailable only checks disabled and quota, never an account or plan', async () => {
    const { isTranslatorAvailable } = await import('@/services/translators/providers');
    const healthy = { name: 'x', label: 'X', translate: async () => [] };
    expect(isTranslatorAvailable(healthy)).toBe(true);

    const disabled = { ...healthy, disabled: true };
    expect(isTranslatorAvailable(disabled)).toBe(false);

    const exhausted = { ...healthy, quotaExceeded: true };
    expect(isTranslatorAvailable(exhausted)).toBe(false);
  });

  it('lists custom translators after the built-ins', async () => {
    const { useCustomTranslatorStore } = await import('@/store/customTranslatorStore');
    useCustomTranslatorStore.setState({
      translators: [llmConfig, deeplConfig],
      prompts: [],
      loaded: true,
    });
    const { getTranslators } = await import('@/services/translators/providers');
    const names = getTranslators().map((t) => t.name);
    expect(names.slice(-2)).toEqual(['custom:llm', 'custom:dl']);
  });

  it('offers custom LLM translation with no account or premium gate', async () => {
    const { useCustomTranslatorStore } = await import('@/store/customTranslatorStore');
    useCustomTranslatorStore.setState({
      translators: [llmConfig],
      prompts: [],
      loaded: true,
    });
    const { getTranslator, isTranslatorAvailable } = await import(
      '@/services/translators/providers'
    );
    const custom = getTranslator('custom:llm')!;
    expect(custom).toBeDefined();
    expect(custom.getCacheKey?.('en', 'fr', { bookTitle: 'Candide' })).toMatch(/^custom:llm#/);
    expect(isTranslatorAvailable(custom)).toBe(true);
    expect('premiumRequired' in custom).toBe(false);
    expect('authRequired' in custom).toBe(false);
  });

  it('greys out custom DeepL on the web (CORS) and enables it in the app', async () => {
    const { useCustomTranslatorStore } = await import('@/store/customTranslatorStore');
    useCustomTranslatorStore.setState({ translators: [deeplConfig], prompts: [], loaded: true });
    const { getTranslator, getTranslatorDisplayLabel, isTranslatorAvailable } = await import(
      '@/services/translators/providers'
    );
    const web = getTranslator('custom:dl')!;
    expect(web.disabled).toBe(true);
    expect(getTranslatorDisplayLabel(web, (s: string) => s)).toBe('My DeepL (App only)');
    expect(isTranslatorAvailable(web)).toBe(false);

    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.resetModules();
    const { useCustomTranslatorStore: refreshedStore } = await import(
      '@/store/customTranslatorStore'
    );
    refreshedStore.setState({ translators: [deeplConfig], prompts: [], loaded: true });
    const { getTranslator: getNative } = await import('@/services/translators/providers');
    const native = getNative('custom:dl')!;
    expect(native.disabled).toBe(false);
    expect(isTranslatorAvailable(native)).toBe(true);
  });

  it('getTranslatorDisplayLabel returns the plain label for healthy providers', async () => {
    const { getTranslator, getTranslatorDisplayLabel } = await import(
      '@/services/translators/providers'
    );
    const google = getTranslator('google')!;
    expect(getTranslatorDisplayLabel(google, (s: string) => s)).toBe('Google Translate');
  });
});

// ---------------------------------------------------------------------------
// Inline-markup capability (#1582)
// ---------------------------------------------------------------------------
describe('preservesMarkup capability', () => {
  it('is enabled only for providers verified against their live API', async () => {
    const { getTranslators } = await import('@/services/translators');
    const capable = getTranslators()
      .filter((translator) => translator.preservesMarkup)
      .map((translator) => translator.name)
      .sort();
    expect(capable).toEqual(['azure', 'google']);
  });
});

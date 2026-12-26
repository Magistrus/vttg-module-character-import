import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSiteAccount,
  parseSiteTicket,
  readSiteLogin,
  SiteLoginExpiredError,
  startSiteLogin,
} from './siteLogin';

const WORLD = 'http://192.168.1.10:30501';

/**
 * Справка сайта без настоящей подписи: модуль её не проверяет.
 *
 * @param lifetimeSeconds - через сколько истекает
 * @returns справка
 */
function makeTicket(lifetimeSeconds = 600): string {
  const payload = {
    username: 'Игрок',
    exp: Math.floor(Date.now() / 1000) + lifetimeSeconds,
  };

  return `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
}

/** Каналы, открытые модулем */
let channels: Array<{
  onmessage: ((event: { data: unknown }) => void) | null;
  close: ReturnType<typeof vi.fn>;
}>;

let openWindow: ReturnType<typeof vi.fn>;

beforeEach(() => {
  channels = [];
  openWindow = vi.fn(() => ({}));

  const storage = new Map<string, string>();

  vi.stubGlobal('window', { location: { origin: WORLD }, open: openWindow });

  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });

  vi.stubGlobal(
    'BroadcastChannel',
    class {
      onmessage = null;
      close = vi.fn();
      constructor() {
        channels.push(this);
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Метка запроса из адреса открытого окна */
function openedUrl(): URL {
  return new URL(String(openWindow.mock.calls[0]?.[0]));
}

describe('вход в TTG Club из мастера', () => {
  it('просит только чтение листов для адреса мира и запоминает вход', () => {
    const onFinish = vi.fn();

    startSiteLogin('user-1', onFinish);

    const url = openedUrl();

    expect(url.origin + url.pathname).toBe('https://new.ttg.club/vttg/authorize');
    expect(url.searchParams.get('world')).toBe(WORLD);
    expect(url.searchParams.get('purpose')).toBe('sheets-read');

    const answer = new URLSearchParams({
      'ttg-ticket': makeTicket(),
      'ttg-state': url.searchParams.get('state') ?? '',
    });

    channels[0]?.onmessage?.({ data: answer.toString() });

    expect(onFinish).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'Игрок' }),
    );

    expect(readSiteLogin('user-1')?.username).toBe('Игрок');
    // Другому участнику мира в той же вкладке чужой вход не достаётся.
    expect(readSiteLogin('user-2')).toBeNull();
  });

  it('ответ на чужой запрос не принимает', () => {
    const onFinish = vi.fn();

    startSiteLogin('user-1', onFinish);

    channels[0]?.onmessage?.({
      data: `ttg-ticket=${makeTicket()}&ttg-state=чужая`,
    });

    channels[0]?.onmessage?.({ data: { state: 1 } });

    expect(onFinish).not.toHaveBeenCalled();
    expect(readSiteLogin('user-1')).toBeNull();
  });

  it('отказ на сайте — без входа', () => {
    const onFinish = vi.fn();

    startSiteLogin('user-1', onFinish);

    channels[0]?.onmessage?.({
      data: `ttg-denied=1&ttg-state=${openedUrl().searchParams.get('state')}`,
    });

    expect(onFinish).toHaveBeenCalledWith(null);
    expect(channels[0]?.close).toHaveBeenCalled();
  });

  it('браузер не открыл окно — ждать нечего', () => {
    openWindow.mockReturnValue(null);

    expect(startSiteLogin('user-1', vi.fn())).toBeNull();
    expect(channels).toHaveLength(0);
  });

  it('истёкшая и нечитаемая справки не подходят', () => {
    expect(parseSiteTicket(makeTicket(-10))).toBeNull();
    expect(parseSiteTicket('мусор')).toBeNull();
  });
});

describe('листы по входу из мастера', () => {
  const login = { ticket: 't.t.t', username: 'Игрок', expiresAt: Date.now() + 600_000 };

  it('ходит на сайт со справкой', async () => {
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(createSiteAccount(login).listCharacterSheets()).resolves.toEqual([]);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.ttg.club/api/v2/vttg/character-sheets',
      expect.objectContaining({
        credentials: 'omit',
        headers: expect.objectContaining({ Authorization: 'Bearer t.t.t' }),
      }),
    );
  });

  it('401 — войти заново, 403 — нет доступа к листу, 503 — сайт недоступен', async () => {
    const answer = (status: number): Promise<unknown> => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status })));

      return createSiteAccount(login).getCharacterSheet('id');
    };

    await expect(answer(401)).rejects.toBeInstanceOf(SiteLoginExpiredError);
    await expect(answer(403)).rejects.toThrow('нет доступа');
    await expect(answer(503)).rejects.toThrow('недоступен');
  });

  it('с истёкшим входом на сайт не ходит', async () => {
    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      createSiteAccount({ ...login, expiresAt: Date.now() }).listCharacterSheets(),
    ).rejects.toBeInstanceOf(SiteLoginExpiredError);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

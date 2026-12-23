/**
 * Вход в TTG Club прямо из мастера импорта — для тех, у кого сервер мира не
 * может сходить на сайт: игроков, вошедших паролем мира или через сайт.
 *
 * Пароль вводится только на сайте. Модуль открывает его страницу согласия, а
 * сайт возвращает игрока на страничку модуля `site-login.html` в этом же мире;
 * та передаёт справку сюда через `BroadcastChannel` (окно сайта связь с
 * открывшей вкладкой теряет). Справка разрешает только читать листы персонажа и
 * живёт одну игровую сессию.
 *
 * Дальше листы запрашиваются у сайта напрямую из браузера игрока: сервер мира
 * справки не видит.
 *
 * @module site/siteLogin
 */

import type { VttgAccountApi } from '@/types/vttg';

import { z } from 'zod';

/** Сайт со страницей согласия; для стенда задаётся при сборке */
const SITE_URL = import.meta.env.VITE_TTG_SITE_URL ?? 'https://new.ttg.club';

/** API сайта с листами персонажа; для стенда задаётся при сборке */
const SITE_API_URL = import.meta.env.VITE_TTG_API_URL ?? 'https://api.ttg.club';

/** Путь страницы согласия */
const AUTHORIZE_PATH = '/vttg/authorize';

/** Назначение справки: только чтение листов */
const TICKET_PURPOSE = 'sheets-read';

/** Путь листов персонажа в API сайта */
const SHEETS_PATH = '/api/v2/vttg/character-sheets';

/** Канал, по которому `site-login.html` передаёт ответ сайта */
const LOGIN_CHANNEL = 'character-import:site-login';

/** Ключ справки в хранилище вкладки */
const TICKET_STORAGE_KEY = 'character-import:site-ticket';

/** Запас до истечения: справка не должна кончиться по дороге к сайту */
const EXPIRY_MARGIN_MS = 30_000;

const MILLISECONDS_IN_SECOND = 1000;
const STATE_BYTES = 16;
const SITE_REQUEST_TIMEOUT_MS = 20_000;

/** Что сказать, когда браузер не открыл окно сайта */
export const LOGIN_WINDOW_BLOCKED_MESSAGE =
  'Не удалось открыть окно входа. Разрешите всплывающие окна для этого мира и '
  + 'попробуйте снова; если мир открыт в приложении, откройте его в браузере.';

/** Что сказать, когда вход истёк */
export const LOGIN_EXPIRED_MESSAGE =
  'Вход в TTG Club истёк — войдите снова, чтобы получить листы.';

/** Что сказать, когда сайт не ответил */
const SITE_UNAVAILABLE_MESSAGE = 'Сайт TTG Club сейчас недоступен.';

/** Что сказать, когда лист удалён или доступ к нему отозвали */
const SHEET_NOT_FOUND_MESSAGE = 'Лист не найден или к нему нет доступа.';

/** Сайт больше не принимает вход */
export class SiteLoginExpiredError extends Error {
  constructor() {
    super(LOGIN_EXPIRED_MESSAGE);
    this.name = 'SiteLoginExpiredError';
  }
}

/** Вход в TTG Club, выполненный из модуля */
export interface SiteLogin {
  /** Справка на чтение листов */
  ticket: string;
  /** Ник аккаунта */
  username: string;
  /** Когда справка истекает (Unix, мс) */
  expiresAt: number;
}

/** Поля справки, нужные модулю; подпись проверяет сайт */
const ticketPayloadSchema = z.object({
  username: z.string().min(1),
  exp: z.number().positive(),
});

/** Справка в хранилище вкладки */
const storedTicketSchema = z.object({
  ticket: z.string().min(1),
  userId: z.string().nullable(),
});

/**
 * Читает из справки ник и срок.
 *
 * @param ticket - справка с сайта
 * @param now - текущее время (Unix, мс)
 * @returns вход или null, если справка не читается или истекла
 */
export function parseSiteTicket(
  ticket: string,
  now: number = Date.now(),
): SiteLogin | null {
  try {
    const encoded = (ticket.split('.')[1] ?? '')
      .replace(/-/g, '+')
      .replace(/_/g, '/');

    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));

    const { username, exp } = ticketPayloadSchema.parse(
      JSON.parse(new TextDecoder().decode(bytes)),
    );

    const expiresAt = exp * MILLISECONDS_IN_SECOND;

    return expiresAt - EXPIRY_MARGIN_MS > now
      ? { ticket, username, expiresAt }
      : null;
  } catch {
    return null;
  }
}

/**
 * Вход, сохранённый в этой вкладке. Вход другого участника мира не подходит:
 * в той же вкладке мог до этого играть кто-то ещё.
 *
 * @param userId - id участника мира
 * @returns действующий вход или null
 */
export function readSiteLogin(userId: string | null): SiteLogin | null {
  try {
    const stored = storedTicketSchema.parse(
      JSON.parse(sessionStorage.getItem(TICKET_STORAGE_KEY) ?? 'null'),
    );

    return stored.userId === userId ? parseSiteTicket(stored.ticket) : null;
  } catch {
    return null;
  }
}

/** Забывает вход этой вкладки. */
export function forgetSiteLogin(): void {
  sessionStorage.removeItem(TICKET_STORAGE_KEY);
}

/**
 * Случайная метка запроса. `crypto.randomUUID` в мире по http из локальной сети
 * недоступен, а `getRandomValues` есть везде.
 *
 * @returns метка
 */
function createState(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(STATE_BYTES)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Начатый вход: окно сайта открыто, модуль ждёт ответа */
export interface PendingSiteLogin {
  /** Перестать ждать */
  cancel: () => void;
}

/**
 * Открывает страницу согласия сайта и ждёт, когда игрок вернётся.
 *
 * Вызывать прямо в обработчике клика: после ожидания браузер заблокировал бы
 * новое окно. Чужой ответ отсеивает метка запроса.
 *
 * @param userId - id участника мира, за которым запомнить вход
 * @param onFinish - итог: вход или null, если игрок отказал
 * @returns начатый вход или null, если окно не открылось
 */
export function startSiteLogin(
  userId: string | null,
  onFinish: (login: SiteLogin | null) => void,
): PendingSiteLogin | null {
  const state = createState();

  const query = new URLSearchParams({
    world: window.location.origin,
    purpose: TICKET_PURPOSE,
    state,
  });

  const opened = window.open(
    `${SITE_URL}${AUTHORIZE_PATH}?${query.toString()}`,
    '_blank',
  );

  if (!opened) {
    return null;
  }

  const channel = new BroadcastChannel(LOGIN_CHANNEL);

  channel.onmessage = (event: MessageEvent<unknown>) => {
    const params = new URLSearchParams(
      typeof event.data === 'string' ? event.data : '',
    );

    if (params.get('ttg-state') !== state) {
      return;
    }

    channel.close();

    const ticket = params.get('ttg-ticket');
    const login = ticket ? parseSiteTicket(ticket) : null;

    if (login) {
      sessionStorage.setItem(
        TICKET_STORAGE_KEY,
        JSON.stringify({ ticket: login.ticket, userId }),
      );
    }

    onFinish(login);
  };

  return { cancel: () => channel.close() };
}

/**
 * Запрос листов у сайта от имени игрока.
 *
 * @param login - вход из модуля
 * @param path - путь после списка листов
 * @returns тело ответа — разбирает его `site/account`
 * @throws SiteLoginExpiredError если сайт больше не принимает вход
 */
async function fetchSheets(login: SiteLogin, path: string): Promise<unknown> {
  if (login.expiresAt - EXPIRY_MARGIN_MS <= Date.now()) {
    throw new SiteLoginExpiredError();
  }

  let response: Response;

  try {
    response = await fetch(`${SITE_API_URL}${SHEETS_PATH}${path}`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${login.ticket}`,
      },
      credentials: 'omit',
      signal: AbortSignal.timeout(SITE_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error(SITE_UNAVAILABLE_MESSAGE);
  }

  if (response.status === 401) {
    throw new SiteLoginExpiredError();
  }

  if (response.status === 403 || response.status === 404) {
    throw new Error(SHEET_NOT_FOUND_MESSAGE);
  }

  if (!response.ok) {
    throw new Error(SITE_UNAVAILABLE_MESSAGE);
  }

  const body: unknown = await response.json();

  return body;
}

/**
 * Аккаунт поверх входа из модуля: те же методы, что у `api.account` хоста,
 * поэтому список, импорт и обновление работают одинаково.
 *
 * @param login - вход из модуля
 * @returns источник листов
 */
export function createSiteAccount(
  login: SiteLogin,
): Pick<VttgAccountApi, 'listCharacterSheets' | 'getCharacterSheet'> {
  return {
    listCharacterSheets: () => fetchSheets(login, ''),
    getCharacterSheet: (sheetId) =>
      fetchSheets(login, `/${encodeURIComponent(sheetId)}`),
  };
}

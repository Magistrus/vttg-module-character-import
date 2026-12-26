/**
 * Листы персонажа с сайта TTG Club.
 *
 * Источников два, методы у них одинаковые. Мастеру, вошедшему в аккаунт в
 * панели VTTG, листы запрашивает сервер мира (`api.account`): токена модуль не
 * видит. Остальные входят на сайт из мастера импорта (`site/siteLogin`). Ответы сайта (`/api/v2/vttg/
 * character-sheets`) разбираются здесь схемами: всё, что пришло извне, —
 * `unknown`, пока его не проверили.
 *
 * Лист для импорта приходит вместе с каталожными заклинаниями и предметами в
 * форме компендиума VTTG. Они кладутся в лист полями `vttgSpells`/`vttgItems`,
 * и дальше работает тот же конвейер, что у листа из файла. Подписку проверил
 * сайт: без неё у контента вне SRD эффекты вырезаны и в записях, и в самом
 * листе.
 *
 * @module site/account
 */

import type { CharacterSheet } from '@/sheet/schema';
import type {
  VttgAccountApi,
  VttgAccountState,
  VttgAccountStatus,
  VttgModuleApi,
} from '@/types/vttg';

import { z } from 'zod';

import { parseSheetData } from '@/sheet/parse';

/** Откуда берутся листы: аккаунт хоста или вход из модуля */
export type SiteSheetSource = Pick<
  VttgAccountApi,
  'listCharacterSheets' | 'getCharacterSheet'
>;

/** Что сказать, если в приложении нет секции аккаунта */
export const ACCOUNT_UNSUPPORTED_MESSAGE =
  'Это приложение не даёт модулям доступ к аккаунту TTG Club (секция '
  + '«api.account», разрешение ttg-account): лист с сайта взять нечем. Нужна '
  + 'сборка VTTG, где она уже есть.';

/** Класс персонажа в списке листов */
const sheetClassSchema = z.object({
  name: z.string(),
  subclass: z.string().nullable(),
  level: z.number().int(),
});

/** Лист в списке для выбора */
const sheetSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  level: z.number().int().nullable(),
  species: z.string().nullable(),
  classes: z.array(sheetClassSchema),
  avatarUrl: z.string().nullable(),
  // Версия растёт с каждым сохранением: по ней видно, что актёр мира отстал.
  version: z.number(),
  updatedAt: z.string().nullable(),
  // Свой лист, чужой с правом правки или присланный ссылкой «поделиться»:
  // игроки присылают мастеру листы, и он импортирует их в мир сам.
  access: z.enum(['owner', 'editor', 'shared']),
});

/** Лист персонажа в списке для выбора */
export type SiteSheetSummary = z.infer<typeof sheetSummarySchema>;

/** Почему лист доступен пользователю */
export type SiteSheetAccess = SiteSheetSummary['access'];

/**
 * Пометка чужого листа в списке; у своего пометки нет.
 */
export const SITE_SHEET_ACCESS_LABELS: Readonly<Record<SiteSheetAccess, string | null>> = {
  owner: null,
  editor: 'прислан, можно править',
  shared: 'прислан ссылкой',
};

/** Лист для импорта: документ и каталожный контент в форме VTTG */
const siteSheetSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  version: z.number(),
  updatedAt: z.string().nullable(),
  automation: z.boolean(),
  sheet: z.record(z.string(), z.unknown()),
  spells: z.array(z.unknown()),
  items: z.array(z.unknown()),
});

/** Лист, загруженный с сайта */
export interface SiteSheet {
  /** id листа на сайте */
  id: string;
  /** Разобранный лист со вложенными заклинаниями и предметами */
  sheet: CharacterSheet;
  /** Отдал ли сайт эффекты контента вне SRD (есть подписка) */
  automation: boolean;
  /** Версия листа на сайте */
  version: number;
  /** Когда лист сохраняли на сайте */
  updatedAt: string | null;
}

/**
 * Секция аккаунта хоста, если приложение её даёт.
 *
 * @param api - API модуля от хоста
 * @returns секция или null
 */
export function getAccountApi(api: VttgModuleApi): VttgAccountApi | null {
  return typeof api.account?.getStatus === 'function' ? api.account : null;
}

/**
 * Состояние входа в аккаунт. Сбой запроса — «не вошёл»: мастер покажет экран
 * входа, а не сломается.
 *
 * @param account - секция аккаунта
 * @returns статус входа
 */
export async function readAccountStatus(
  account: VttgAccountApi,
): Promise<VttgAccountStatus> {
  try {
    return await account.getStatus();
  } catch {
    return { state: 'no-account', account: null };
  }
}

/**
 * Свои листы персонажа на сайте. Запись, которая не похожа на лист,
 * пропускается — одна странная запись не прячет остальные.
 *
 * @param account - источник листов
 * @returns листы, новые первыми
 * @throws Error если сайт не ответил списком
 */
export async function listSiteSheets(
  account: SiteSheetSource,
): Promise<SiteSheetSummary[]> {
  const response = await account.listCharacterSheets();

  if (!Array.isArray(response)) {
    throw new TypeError('Сайт не отдал список листов');
  }

  return response.flatMap((entry) => {
    const parsed = sheetSummarySchema.safeParse(entry);

    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Загружает лист для импорта.
 *
 * @param account - источник листов
 * @param sheetId - id листа на сайте
 * @returns разобранный лист
 * @throws Error если ответ сайта не похож на лист
 */
export async function loadSiteSheet(
  account: SiteSheetSource,
  sheetId: string,
): Promise<SiteSheet> {
  const parsed = siteSheetSchema.safeParse(
    await account.getCharacterSheet(sheetId),
  );

  if (!parsed.success) {
    throw new TypeError('Сайт отдал лист в незнакомом виде');
  }

  const { sheet, spells, items, automation, id, version, updatedAt } =
    parsed.data;

  return {
    id,
    automation,
    version,
    updatedAt,
    sheet: parseSheetData({ ...sheet, vttgSpells: spells, vttgItems: items }),
  };
}

/**
 * Подпись листа в списке: уровень, вид и классы.
 *
 * @param summary - лист в списке
 * @returns подпись, пустая — если на листе ничего не выбрано
 */
export function describeSiteSheet(summary: SiteSheetSummary): string {
  const classes = summary.classes
    .map((entry) =>
      [entry.name, entry.subclass ? `(${entry.subclass})` : '', entry.level]
        .filter((part) => part !== '')
        .join(' '),
    )
    .join(' / ');

  return [
    summary.level === null ? '' : `${summary.level} ур.`,
    summary.species ?? '',
    classes,
  ]
    .filter((part) => part.length > 0)
    .join(', ');
}

/** Что сказать пользователю, который не может взять лист с сайта, — по состоянию входа */
export const ACCOUNT_LOGIN_HINTS: Readonly<
  Record<Exclude<VttgAccountState, 'ready'>, string>
> = {
  'no-account':
    'Войдите в TTG Club, чтобы взять ваши листы персонажа с сайта. Пароль '
    + 'вводится только на сайте, мир получит доступ лишь на чтение листов.',
  'no-token':
    'Вход в аккаунт TTG Club устарел. Откройте панель управления VTTG — вход '
    + 'обновится сам, — и проверьте снова. Или войдите в TTG Club отсюда.',
  'via-site':
    'Вход в мир через сайт не открывает ваши листы персонажа. Разрешите их '
    + 'прочитать: откроется сайт, вернётесь сюда сами. Изменить листы мир не '
    + 'сможет.',
  disabled:
    'Вход через аккаунт TTG Club на этой установке выключен — листы с сайта '
    + 'взять нечем.',
};

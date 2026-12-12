/**
 * Связь актёра мира с листом персонажа на сайте.
 *
 * При импорте модуль кладёт на актёра пометку (корневое поле
 * `ttgCharacterSheet`): какой лист, какой его версии, с какими настройками и
 * какие записи актёра положил сам модуль. По ней мастер импорта видит, что лист
 * на сайте изменился, и обновляет актёра, а не создаёт второго.
 *
 * Обновление заменяет только записи модуля. Что добавили уже в VTTG —
 * найденный предмет, наложенное состояние, выученное в игре заклинание, —
 * остаётся: в пометке этих id нет.
 *
 * Ядро VTTG хранит актёра целиком (`JSON` в файле актёра) и пропускает
 * корневые поля как есть, поэтому отдельного места под данные модуля не нужно.
 *
 * @module link/sheetLink
 */

import type { ImportOptions } from '@/convert/actor';
import type { VttgModuleApi } from '@/types/vttg';

import { z } from 'zod';

/** Корневое поле актёра с пометкой о листе */
export const SHEET_LINK_FIELD = 'ttgCharacterSheet';

/** Коллекции актёра, записи которых кладёт модуль */
export const OWNED_COLLECTIONS = [
  'features',
  'equipment',
  'spells',
  'activeEffects',
] as const;

/** Коллекция актёра, которую ведёт модуль */
export type OwnedCollection = (typeof OWNED_COLLECTIONS)[number];

/** Настройки импорта, которые повторяет обновление (имя у актёра своё) */
const linkOptionsSchema = z.object({
  importFeatures: z.boolean(),
  importInventory: z.boolean(),
  importPersonality: z.boolean(),
  importNotes: z.boolean(),
  assignOwner: z.boolean(),
  isPublic: z.boolean(),
});

/** Настройки импорта в пометке */
export type LinkOptions = z.infer<typeof linkOptionsSchema>;

/** Пометка о листе на актёре */
const sheetLinkSchema = z.object({
  sheetId: z.string().min(1),
  version: z.number(),
  updatedAt: z.string().nullable(),
  importedAt: z.string(),
  // Отпечаток картинки листа: не изменилась — не перекладываем её в файлы мира.
  avatarSource: z.string().nullable(),
  options: linkOptionsSchema,
  owned: z.object({
    features: z.array(z.string()),
    equipment: z.array(z.string()),
    spells: z.array(z.string()),
    activeEffects: z.array(z.string()),
  }),
});

/** Пометка о листе на актёре */
export type SheetLink = z.infer<typeof sheetLinkSchema>;

/** Актёр мира в том объёме, который нужен для обновления */
const linkedActorSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    ownerIds: z.array(z.string()).optional(),
    avatar: z.string().optional(),
    token: z.record(z.string(), z.unknown()).optional(),
    system: z.record(z.string(), z.unknown()),
    features: z.array(z.unknown()).optional(),
    equipment: z.array(z.unknown()).optional(),
    spells: z.array(z.unknown()).optional(),
    activeEffects: z.array(z.unknown()).optional(),
    [SHEET_LINK_FIELD]: sheetLinkSchema,
  })
  .passthrough();

/** Актёр мира, импортированный с листа сайта */
export type LinkedActor = z.infer<typeof linkedActorSchema>;

/** Запись коллекции с опознаваемым id */
const entryWithIdSchema = z.object({ id: z.string().min(1) }).passthrough();

/** Что нужно знать о листе, чтобы пометить актёра */
export interface SheetSource {
  /** id листа на сайте */
  sheetId: string;
  /** Версия листа */
  version: number;
  /** Когда лист сохраняли на сайте */
  updatedAt: string | null;
  /** Картинка листа (`avatarUrl`) */
  avatarUrl: string | null | undefined;
}

/**
 * FNV-1a — короткий отпечаток строки. Встроенная картинка весит сотни
 * килобайт: хранить её в пометке ради сравнения незачем.
 *
 * @param value - строка
 * @returns 32-битный отпечаток в шестнадцатеричном виде
 */
function fingerprint(value: string): string {
  let hash = 0x811c9dc5;

  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return hash.toString(16).padStart(8, '0');
}

/**
 * Отпечаток картинки листа: ссылка — как есть, встроенная — длиной и хешем.
 *
 * @param avatarUrl - картинка листа
 * @returns отпечаток или null, если картинки нет
 */
export function toAvatarSource(avatarUrl: string | null | undefined): string | null {
  if (!avatarUrl) {
    return null;
  }

  return avatarUrl.startsWith('data:')
    ? `data:${avatarUrl.length}:${fingerprint(avatarUrl)}`
    : avatarUrl;
}

/**
 * id записей коллекции.
 *
 * @param entries - записи
 * @returns id тех, у кого он есть
 */
function collectIds(entries: ReadonlyArray<unknown>): string[] {
  return entries.flatMap((entry) => {
    const parsed = entryWithIdSchema.safeParse(entry);

    return parsed.success ? [parsed.data.id] : [];
  });
}

/**
 * Собирает пометку для актёра, которого модуль только что собрал.
 *
 * @param source - лист на сайте
 * @param options - настройки импорта
 * @param collections - коллекции собранного актёра
 * @returns пометка
 */
export function buildSheetLink(
  source: SheetSource,
  options: ImportOptions,
  collections: Readonly<Record<OwnedCollection, ReadonlyArray<unknown>>>,
): SheetLink {
  return {
    sheetId: source.sheetId,
    version: source.version,
    updatedAt: source.updatedAt,
    importedAt: new Date().toISOString(),
    avatarSource: toAvatarSource(source.avatarUrl),
    options: {
      importFeatures: options.importFeatures,
      importInventory: options.importInventory,
      importPersonality: options.importPersonality,
      importNotes: options.importNotes,
      assignOwner: options.assignOwner,
      isPublic: options.isPublic,
    },
    owned: {
      features: collectIds(collections.features),
      equipment: collectIds(collections.equipment),
      spells: collectIds(collections.spells),
      activeEffects: collectIds(collections.activeEffects),
    },
  };
}

/**
 * Сливает коллекцию актёра со свежей сборкой: записи модуля заменяются,
 * добавленные в VTTG остаются после них. Запись VTTG с тем же id, что у
 * свежей, уступает свежей — иначе на листе было бы две одинаковых.
 *
 * @param current - коллекция актёра сейчас
 * @param previouslyOwned - id, которые модуль положил прошлый раз
 * @param fresh - свежая сборка модуля
 * @returns новая коллекция
 */
export function mergeOwnedCollection(
  current: ReadonlyArray<unknown>,
  previouslyOwned: ReadonlyArray<string>,
  fresh: ReadonlyArray<unknown>,
): unknown[] {
  const replaced = new Set([...previouslyOwned, ...collectIds(fresh)]);
  const kept = current.filter((entry) => {
    const parsed = entryWithIdSchema.safeParse(entry);

    return !parsed.success || !replaced.has(parsed.data.id);
  });

  return [...fresh, ...kept];
}

/**
 * Может ли текущий пользователь править актёра: мастер или владелец. Чужого
 * хост править не даст — и предлагать незачем.
 *
 * @param api - API модуля от хоста
 * @param actor - актёр
 * @returns true — можно обновить
 */
function canUpdate(api: VttgModuleApi, actor: LinkedActor): boolean {
  if (api.scene.isGM()) {
    return true;
  }

  const userId = api.scene.getLoggedUserId();

  return userId !== null && (actor.ownerIds ?? []).includes(userId);
}

/**
 * Актёры мира, импортированные с листов сайта, которые пользователь может
 * обновить. Актёр без пометки или с пометкой не того вида пропускается.
 *
 * @param api - API модуля от хоста
 * @returns актёры с пометкой
 */
export function findLinkedActors(api: VttgModuleApi): LinkedActor[] {
  const actors = api.scene.getAllActors?.() ?? [];

  return actors.flatMap((entry) => {
    const parsed = linkedActorSchema.safeParse(entry);

    return parsed.success && canUpdate(api, parsed.data) ? [parsed.data] : [];
  });
}

/**
 * Изменился ли лист на сайте после импорта в актёра.
 *
 * @param actor - актёр с пометкой
 * @param version - текущая версия листа на сайте
 * @returns true — есть что обновить
 */
export function isActorOutdated(actor: LinkedActor, version: number): boolean {
  return actor[SHEET_LINK_FIELD].version < version;
}

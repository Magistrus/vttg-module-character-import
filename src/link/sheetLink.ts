/**
 * Связь актёра мира с листом персонажа на сайте.
 *
 * При импорте модуль кладёт на актёра пометку — в данные модуля
 * (`moduleData[moduleId].sheet`, раздел `api.moduleData`): какой лист, какой
 * его версии, с какими настройками и какие записи актёра положил сам модуль. По ней мастер импорта видит, что лист
 * на сайте изменился, и обновляет актёра, а не создаёт второго.
 *
 * Обновление заменяет только записи модуля. Что добавили уже в VTTG —
 * найденный предмет, наложенное состояние, выученное в игре заклинание, —
 * остаётся: в пометке этих id нет.
 *
 * Данные модуля ядро хранит рядом с актёром и не толкует: лист персонажа и
 * другие записи актёра их не затирают, а новый актёр может прийти с ними сразу
 * (`moduleData` в черновике `api.actors.create`).
 *
 * @module link/sheetLink
 */

import type { ImportOptions } from '@/convert/actor';
import type { VttgModuleApi, VttgModuleDataTarget } from '@/types/vttg';

import { z } from 'zod';

/** Ключ пометки о листе в данных модуля на актёре */
export const SHEET_LINK_KEY = 'sheet';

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
  // Отпечаток заметок, которые модуль положил в актёра: совпадают с тем, что
  // в мире, — их не правили в VTTG, и обновление может их заменить.
  notesSource: z.string().nullable().optional(),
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
const worldActorSchema = z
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
    notes: z.string().optional(),
  })
  .passthrough();

/** Актёр мира в том объёме, который нужен для обновления */
export type WorldActor = z.infer<typeof worldActorSchema>;

/** Актёр мира, импортированный с листа сайта, и его пометка */
export interface LinkedActor {
  /** Актёр */
  actor: WorldActor;
  /** Пометка о листе */
  link: SheetLink;
}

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
 * Отпечаток заметок актёра для пометки.
 *
 * @param notes - заметки актёра
 * @returns отпечаток (у пустых заметок — тоже: пустые можно заменять)
 */
export function toNotesSource(notes: string | undefined): string {
  return fingerprint(notes ?? '');
}

/**
 * Собирает пометку для актёра, которого модуль только что собрал.
 *
 * @param source - лист на сайте
 * @param options - настройки импорта
 * @param collections - коллекции собранного актёра
 * @param notesSource - отпечаток заметок, которые модуль считает своими
 * @returns пометка
 */
export function buildSheetLink(
  source: SheetSource,
  options: ImportOptions,
  collections: Readonly<Record<OwnedCollection, ReadonlyArray<unknown>>>,
  notesSource: string | null = null,
): SheetLink {
  return {
    sheetId: source.sheetId,
    version: source.version,
    updatedAt: source.updatedAt,
    importedAt: new Date().toISOString(),
    avatarSource: toAvatarSource(source.avatarUrl),
    notesSource,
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
 * Цель данных модуля для актёра.
 *
 * @param actorId - id актёра
 * @returns цель `api.moduleData`
 */
export function toActorTarget(actorId: string): VttgModuleDataTarget {
  return { kind: 'actor', id: actorId };
}

/**
 * Поле `moduleData` для черновика нового актёра: актёр приходит в мир сразу с
 * пометкой, отдельной записи не нужно.
 *
 * @param moduleId - id модуля
 * @param link - пометка о листе
 * @returns поле черновика
 */
export function toModuleDataField(
  moduleId: string,
  link: SheetLink,
): { moduleData: Record<string, Record<string, SheetLink>> } {
  return { moduleData: { [moduleId]: { [SHEET_LINK_KEY]: link } } };
}

/**
 * Записывает новую пометку на актёра.
 *
 * @param api - API модуля от хоста
 * @param actorId - id актёра
 * @param link - пометка о листе
 * @throws Error если сервер отказал (нет прав, предел размера)
 */
export async function writeSheetLink(
  api: VttgModuleApi,
  actorId: string,
  link: SheetLink,
): Promise<void> {
  await api.moduleData.set(toActorTarget(actorId), SHEET_LINK_KEY, link);
}

/**
 * Может ли текущий пользователь править актёра: мастер или владелец. Чужого
 * хост править не даст — и предлагать незачем.
 *
 * @param api - API модуля от хоста
 * @param actor - актёр
 * @returns true — можно обновить
 */
function canUpdate(api: VttgModuleApi, actor: WorldActor): boolean {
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
    const actor = worldActorSchema.safeParse(entry);

    if (!actor.success || !canUpdate(api, actor.data)) {
      return [];
    }

    const link = sheetLinkSchema.safeParse(
      api.moduleData.get(toActorTarget(actor.data.id), SHEET_LINK_KEY),
    );

    return link.success ? [{ actor: actor.data, link: link.data }] : [];
  });
}

/**
 * Изменился ли лист на сайте после импорта в актёра.
 *
 * @param linked - актёр с пометкой
 * @param version - текущая версия листа на сайте
 * @returns true — есть что обновить
 */
export function isActorOutdated(linked: LinkedActor, version: number): boolean {
  return linked.link.version < version;
}

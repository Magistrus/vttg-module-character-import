/**
 * Сценарий обновления: свежий лист с сайта → уже импортированный актёр мира.
 *
 * Актёр собирается заново теми же настройками, что при импорте (они лежат в
 * пометке, см. `link/sheetLink`), и сливается с тем, что есть в мире:
 * - записи модуля (черты, предметы, заклинания, эффекты) заменяются свежими,
 *   а добавленные в VTTG остаются;
 * - имя, владельцы, видимость, заметки VTTG и вид фишки не трогаются — их
 *   задают в мире;
 * - хиты по желанию остаются из VTTG: сайт ведёт их тоже, но в игре они
 *   меняются чаще, чем лист.
 *
 * @module import/runUpdate
 */

import type { ImportOptions } from '@/convert/actor';
import type { LinkedActor, SheetSource } from '@/link/sheetLink';
import type { CharacterSheet } from '@/sheet/schema';
import type { DndActorSystem } from '@/types/dnd5e';
import type { VttgModuleApi } from '@/types/vttg';

import { z } from 'zod';

import { buildActorDraft } from '@/convert/actor';
import {
  buildSheetLink,
  mergeOwnedCollection,
  OWNED_COLLECTIONS,
  toAvatarSource,
  writeSheetLink,
} from '@/link/sheetLink';

import { importAvatar } from './avatar';
import { HOST_TOO_OLD_MESSAGE } from './runImport';
import { importSpells } from './spells';

/** Хиты актёра в мире */
const hitPointsSchema = z.object({
  current: z.number(),
  temp: z.number(),
});

/** Настройки обновления */
export interface UpdateOptions {
  /** Оставить текущие и временные хиты из VTTG */
  keepHitPoints: boolean;
}

/** Итог обновления */
export interface UpdateResult {
  /** Имя обновлённого актёра */
  actorName: string;
  /** Сколько черт положил модуль */
  featureCount: number;
  /** Сколько предметов положил модуль */
  itemCount: number;
  /** Сколько заклинаний положил модуль */
  spellCount: number;
  /** Что не поехало вместе с листом */
  warnings: string[];
}

/**
 * Хиты свежей сборки с хитами из VTTG: текущие не больше нового максимума.
 *
 * @param fresh - системная часть свежей сборки
 * @param current - системная часть актёра в мире
 * @returns системная часть с хитами из VTTG
 */
function keepWorldHitPoints(
  fresh: DndActorSystem,
  current: Readonly<Record<string, unknown>>,
): DndActorSystem {
  const parsed = hitPointsSchema.safeParse(current.hitPoints);

  if (!parsed.success) {
    return fresh;
  }

  return {
    ...fresh,
    hitPoints: {
      ...fresh.hitPoints,
      current: Math.min(parsed.data.current, fresh.hitPoints.max),
      temp: parsed.data.temp,
    },
  };
}

/**
 * Картинка для обновления: та же, что при импорте, — остаётся файл мира; новая
 * переносится заново.
 *
 * @param api - API модуля от хоста
 * @param linked - актёр в мире с пометкой
 * @param sheet - свежий лист
 * @returns путь к картинке (`undefined` — оставить как есть) и предупреждение
 */
async function resolveAvatar(
  api: VttgModuleApi,
  linked: LinkedActor,
  sheet: CharacterSheet,
): Promise<{ path: string | null | undefined; warning?: string }> {
  const source = toAvatarSource(sheet.avatarUrl);

  if (source === linked.link.avatarSource) {
    return { path: undefined };
  }

  return importAvatar(api, sheet.avatarUrl, linked.actor.name);
}

/**
 * Обновляет актёра мира по свежему листу с сайта.
 *
 * Правка актёра у хоста без подтверждения (`api.actors.update`): отказ
 * сервера, если он будет, придёт молча — права на правку проверены заранее
 * (`findLinkedActors` отдаёт только актёров мастера и владельца). Новая пометка
 * пишется следом через `api.moduleData` — эта запись подтверждается, и её
 * отказ доходит до пользователя.
 *
 * @param api - API модуля от хоста
 * @param linked - актёр в мире с пометкой о листе
 * @param sheet - свежий лист
 * @param source - лист на сайте (версия для новой пометки)
 * @param options - настройки обновления
 * @returns итог обновления
 * @throws Error если хост не умеет править актёров или не записал пометку
 */
export async function runUpdate(
  api: VttgModuleApi,
  linked: LinkedActor,
  sheet: CharacterSheet,
  source: SheetSource,
  options: UpdateOptions,
): Promise<UpdateResult> {
  const actors = api.actors;

  if (!actors) {
    throw new Error(HOST_TOO_OLD_MESSAGE);
  }

  const { actor, link } = linked;
  const importOptions: ImportOptions = { ...link.options, name: actor.name };
  const avatar = await resolveAvatar(api, linked, sheet);
  const spellImport = await importSpells(api, sheet);
  const keepsPicture = avatar.path === undefined;

  const { actor: draft, warnings } = buildActorDraft(sheet, importOptions, {
    avatar: keepsPicture ? (actor.avatar ?? null) : avatar.path,
    spellImport,
  });

  const collections = Object.fromEntries(
    OWNED_COLLECTIONS.map((collection) => [
      collection,
      mergeOwnedCollection(
        actor[collection] ?? [],
        link.owned[collection],
        draft[collection],
      ),
    ]),
  );

  // Вид фишки (рамка, размер, подпись) настраивают в мире; с листа — только
  // картинка и зрение.
  const token = {
    ...actor.token,
    ...(draft.token?.imageUrl ? { imageUrl: draft.token.imageUrl } : {}),
    ...(draft.token?.vision ? { vision: draft.token.vision } : {}),
  };

  actors.update(actor.id, {
    ...(draft.avatar ? { avatar: draft.avatar } : {}),
    description: draft.description ?? '',
    token,
    system: options.keepHitPoints
      ? keepWorldHitPoints(draft.system, actor.system)
      : draft.system,
    ...collections,
  });

  await writeSheetLink(api, actor.id, buildSheetLink(source, importOptions, draft));

  return {
    actorName: actor.name,
    featureCount: draft.features.length,
    itemCount: draft.equipment.length,
    spellCount: draft.spells.length,
    warnings: avatar.warning ? [...warnings, avatar.warning] : warnings,
  };
}

/**
 * Сценарий импорта: лист персонажа → актёр мира.
 *
 * Шаг ровно один — создание актёра, но он асинхронный и может быть отклонён
 * сервером (нет права на создание персонажей), поэтому вынесен отдельно от UI:
 * мастеру импорта остаётся показать результат.
 *
 * @module import/runImport
 */

import type { CharacterSheet } from '@/sheet/schema';
import type { ImportOptions } from '@/convert/actor';
import type { SheetSource } from '@/link/sheetLink';
import type { VttgModuleApi } from '@/types/vttg';

import { buildActorDraft } from '@/convert/actor';
import { buildSheetLink, toModuleDataField, toNotesSource } from '@/link/sheetLink';

import { importAvatar } from './avatar';
import { importSpells } from './spells';

/** Система мира, для которой собирается актёр */
export const TARGET_SYSTEM_ID = 'dnd5e-2024';

/** Что сказать, если приложение старое и записи актёров в нём ещё нет */
export const HOST_TOO_OLD_MESSAGE =
  'Это приложение не умеет создавать персонажей из модуля: в его API модулей '
  + 'нет секции «api.actors» (разрешение actor-write). Нужна сборка VTTG, где '
  + 'она уже есть.';

/**
 * Проверяет, умеет ли хост создавать актёров.
 *
 * @param api - API модуля от хоста
 * @returns true, если секция записи актёров на месте
 */
export function isActorWriteSupported(api: VttgModuleApi): boolean {
  return typeof api.actors?.create === 'function';
}

/** Итог импорта — то, что показывается пользователю после создания */
export interface ImportResult {
  /** ID созданного актёра */
  actorId: string;
  /** Имя созданного актёра */
  actorName: string;
  /** Сколько черт перенесено */
  featureCount: number;
  /** Сколько предметов перенесено */
  itemCount: number;
  /** Сколько заклинаний легло на лист */
  spellCount: number;
  /** Что не поехало вместе с листом */
  warnings: string[];
}

/**
 * Создаёт актёра мира по листу персонажа.
 *
 * @param api - API модуля от хоста
 * @param sheet - разобранный лист персонажа
 * @param options - настройки импорта
 * @param source - лист на сайте: актёр получает о нём пометку, по которой его
 *   потом можно обновить (см. `link/sheetLink`)
 * @returns итог импорта
 * @throws Error если хост не поддерживает запись актёров или сервер не
 *   подтвердил создание
 */
export async function runImport(
  api: VttgModuleApi,
  sheet: CharacterSheet,
  options: ImportOptions,
  source: SheetSource,
): Promise<ImportResult> {
  const actors = api.actors;

  if (!actors) {
    throw new Error(HOST_TOO_OLD_MESSAGE);
  }

  const ownerId = api.scene.getLoggedUserId();
  const actorName = options.name.trim() || sheet.name;
  const avatar = await importAvatar(api, sheet.avatarUrl, actorName);

  // Заклинания — до актёра: что сайт отдал записью, ложится как есть,
  // недостающие заводятся в «Мастерской», и на лист ложатся уже готовые записи.
  // Если актёра потом не примут, заведённые заклинания останутся в мире и
  // следующий импорт найдёт их, а не продублирует.
  const spellImport = await importSpells(api, sheet);

  const { actor, warnings } = buildActorDraft(sheet, options, {
    ownerId,
    avatar: avatar.path,
    spellImport,
  });

  const link = buildSheetLink(source, options, actor, toNotesSource(actor.notes));
  const created = await actors.create({
    ...actor,
    ...toModuleDataField(api.moduleId, link),
  });

  return {
    actorId: created.id,
    actorName: created.name,
    featureCount: actor.features.length,
    itemCount: actor.equipment.length,
    spellCount: actor.spells.length,
    warnings: avatar.warning ? [...warnings, avatar.warning] : warnings,
  };
}

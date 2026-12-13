/**
 * Заклинания листа в форме компендиума VTTG: `vttgSpells` листа, загруженного
 * с сайта (`site/account`).
 *
 * Сайт отдаёт каталожные заклинания персонажа целиком, в той же форме, что у
 * компендиума VTTG (сервер собирает их тем же маппером). Такое заклинание
 * ложится на лист актёра как есть — компендиум мира для него не нужен.
 *
 * Без подписки сайт вырезает у заклинаний вне SRD активные эффекты и ставит
 * метку `automation: false`. Если обязательных полей механики системы у записи
 * не окажется, они получают значения «механики нет» — как у заклинания,
 * которое мастер завёл вручную и ещё не настроил.
 *
 * Заклинание, которого сайт не отдал (скрыто, удалено), ищется в компендиуме,
 * как раньше.
 *
 * @module spells/embedded
 */

import type { CharacterSheet } from '@/sheet/schema';

import { z } from 'zod';

/** Метка, которой сайт отмечает заклинание без эффектов */
const AUTOMATION_FIELD = 'automation';

/** Опознавательные поля заклинания; остальное переносится как есть */
const embeddedSpellSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    level: z.number().int().min(0).max(9),
  })
  .passthrough();

/** Обязательные поля механики системы — значения «механики нет» */
const NO_MECHANICS_DEFAULTS: Readonly<Record<string, unknown>> = {
  targetType: 'none',
  deliveryType: 'none',
  saveType: 'none',
};

/** Заклинание в форме компендиума VTTG */
export interface EmbeddedSpell {
  /** Запись заклинания в форме системы — она и ложится на лист */
  record: Record<string, unknown>;
  /** Пришло ли без эффектов (у пользователя нет подписки) */
  isCardOnly: boolean;
}

/**
 * Приводит запись с сайта к форме заклинания системы: недостающие
 * обязательные поля механики получают значения по умолчанию, метка сайта
 * снимается — системе она не нужна.
 *
 * @param record - запись с сайта
 * @returns запись для листа актёра
 */
function toSystemRecord(record: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(record).filter(
    ([field]) => field !== AUTOMATION_FIELD,
  );

  return { ...NO_MECHANICS_DEFAULTS, ...Object.fromEntries(entries) };
}

/**
 * Читает заклинания листа в форме компендиума VTTG.
 *
 * Запись, которая не похожа на заклинание, пропускается: такое заклинание
 * найдётся в компендиуме.
 *
 * @param sheet - лист персонажа
 * @returns заклинания по ссылке сайта (она же `id` записи)
 */
export function readEmbeddedSpells(
  sheet: CharacterSheet,
): ReadonlyMap<string, EmbeddedSpell> {
  const spells = new Map<string, EmbeddedSpell>();

  for (const entry of sheet.vttgSpells ?? []) {
    const parsed = embeddedSpellSchema.safeParse(entry);

    if (!parsed.success || spells.has(parsed.data.id)) {
      continue;
    }

    spells.set(parsed.data.id, {
      record: toSystemRecord(parsed.data),
      isCardOnly: parsed.data[AUTOMATION_FIELD] === false,
    });
  }

  return spells;
}

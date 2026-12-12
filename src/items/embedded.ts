/**
 * Предметы листа в форме компендиума VTTG: `vttgItems` листа, загруженного с
 * сайта (`site/account`).
 *
 * Сайт отдаёт каталожные предметы и магические предметы инвентаря целиком, в
 * той же форме, что у компендиума VTTG (сервер собирает их тем же маппером).
 * Запись несёт раздел сайта и ссылку листа: `id` записи VTTG со ссылкой сайта
 * совпадает не всегда, а сопоставить её надо с предметом инвентаря.
 *
 * Без подписки сайт вырезает у предметов вне SRD активные эффекты и ставит
 * метку `automation: false`; параметры самого предмета остаются.
 *
 * Предмет без записи (свой, скрытый на сайте) собирается из полей листа, как
 * раньше.
 *
 * @module items/embedded
 */

import type { CharacterSheet, SheetInventoryItem } from '@/sheet/schema';

import { z } from 'zod';

/** Метка, которой сайт отмечает предмет без эффектов */
const AUTOMATION_FIELD = 'automation';

/** Категория магического предмета на листе */
const MAGIC_ITEM_CATEGORY = 'MAGIC_ITEM';

/** Раздел сайта, из которого предмет попал в инвентарь */
const itemOriginSchema = z.enum(['item', 'magic-item']);

/** Раздел сайта предмета */
type ItemOrigin = z.infer<typeof itemOriginSchema>;

/** Опознавательные поля предмета; остальное переносится как есть */
const embeddedItemSchema = z.object({
  origin: itemOriginSchema,
  url: z.string().min(1),
  item: z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      type: z.enum(['weapon', 'equipment', 'tool']),
    })
    .passthrough(),
});

/** Предмет в форме компендиума VTTG */
export interface EmbeddedItem {
  /** Запись предмета в форме системы, без метки сайта */
  record: Readonly<Record<string, unknown>>;
  /** Тип предмета системы */
  type: 'weapon' | 'equipment' | 'tool';
  /** Пришёл ли без эффектов (у пользователя нет подписки) */
  isCardOnly: boolean;
}

/** Предметы по разделу и ссылке листа */
export type EmbeddedItems = ReadonlyMap<string, EmbeddedItem>;

/**
 * Ключ предмета: раздел сайта и ссылка. У обычного и магического предмета
 * ссылки могут совпасть — разделы у них разные.
 *
 * @param origin - раздел сайта
 * @param url - ссылка предмета на сайте
 * @returns ключ
 */
function toItemKey(origin: ItemOrigin, url: string): string {
  return `${origin}:${url}`;
}

/**
 * Читает предметы листа в форме компендиума VTTG.
 *
 * Запись, которая не похожа на предмет, пропускается: такой предмет
 * соберётся из полей листа.
 *
 * @param sheet - лист персонажа
 * @returns предметы по разделу и ссылке листа
 */
export function readEmbeddedItems(sheet: CharacterSheet): EmbeddedItems {
  const items = new Map<string, EmbeddedItem>();

  for (const entry of sheet.vttgItems ?? []) {
    const parsed = embeddedItemSchema.safeParse(entry);

    if (!parsed.success) {
      continue;
    }

    const key = toItemKey(parsed.data.origin, parsed.data.url);

    if (items.has(key)) {
      continue;
    }

    const record = Object.fromEntries(
      Object.entries(parsed.data.item).filter(
        ([field]) => field !== AUTOMATION_FIELD,
      ),
    );

    items.set(key, {
      record,
      type: parsed.data.item.type,
      isCardOnly: parsed.data.item[AUTOMATION_FIELD] === false,
    });
  }

  return items;
}

/**
 * Находит запись для предмета инвентаря.
 *
 * @param items - предметы листа в форме VTTG
 * @param item - предмет с листа
 * @returns запись или undefined — предмет собирается из полей листа
 */
export function findEmbeddedItem(
  items: EmbeddedItems,
  item: SheetInventoryItem,
): EmbeddedItem | undefined {
  if (!item.url) {
    return undefined;
  }

  const origin: ItemOrigin =
    item.category === MAGIC_ITEM_CATEGORY ? 'magic-item' : 'item';

  return items.get(toItemKey(origin, item.url));
}

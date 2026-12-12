/**
 * Инвентарь: лист TTG Club → `actor.equipment`.
 *
 * Каталожный предмет, который сайт отдал записью компендиума VTTG
 * (`vttgItems`, см. `items/embedded`), ложится этой записью как есть: лист даёт
 * ему только своё состояние — количество, экипировку, настройку, остаток
 * зарядов.
 *
 * Остальные предметы (свои, скрытые на сайте) собираются из полей листа по
 * форме предметов системы (`src/engine/srd/*`): id совпадает со слагом сайта
 * (`greatsword-phb`), оружие несёт `damageParts`, доспех —
 * `baseArmorAC`/`maxDexBonus`, магический бонус превращается в активный эффект
 * предмета, который переносится на носителя при экипировке.
 *
 * @module convert/inventory
 */

import type { CharacterSheet, SheetInventoryItem } from '@/sheet/schema';
import type {
  DndDamagePart,
  DndEquipmentCategory,
  DndGameItem,
  DndItemActiveEffect,
  DndItemRarity,
  DndItemType,
  DndWeaponCategory,
} from '@/types/dnd5e';

import type { EmbeddedItem, EmbeddedItems } from '@/items/embedded';

import { z } from 'zod';

import { findEmbeddedItem, readEmbeddedItems } from '@/items/embedded';
import { richTextToMarkdown } from '@/sheet/richText';

import { buildItemSheetEffects } from './effects';
import { isAbilityKey, skillKeyByLabel, toDamageType } from './keys';
import { resolveWeaponBaseType } from './weapons';

/** Категория предмета на листе для магических предметов */
const MAGIC_ITEM_CATEGORY = 'MAGIC_ITEM';

/** Приоритет изменения по умолчанию — как у эффектов самой системы */
const DEFAULT_EFFECT_PRIORITY = 20;

/** Режимы изменения, которые понимает система */
const EFFECT_MODES: ReadonlySet<string> = new Set([
  'add',
  'multiply',
  'override',
  'upgrade',
  'downgrade',
  'custom',
]);

/** Русские названия редкости с листа → ключи редкости системы */
const RARITY_BY_LABEL: ReadonlyArray<[string, DndItemRarity]> = [
  ['очень редк', 'very-rare'],
  ['необычн', 'uncommon'],
  ['обычн', 'common'],
  ['редк', 'rare'],
  ['легендарн', 'legendary'],
  ['артефакт', 'artifact'],
];

/** Редкости системы — для проверки поля записи с сайта */
const ITEM_RARITIES: readonly DndItemRarity[] = [
  'none',
  'common',
  'uncommon',
  'rare',
  'very-rare',
  'legendary',
  'artifact',
];

/** Заряды записи с сайта: остаток на листе переносится поверх них */
const recordUsesSchema = z
  .object({ max: z.number(), current: z.number() })
  .passthrough();

/**
 * Предмет актёра. Запись с сайта несёт и поля, которых модуль не знает
 * (`uses`, `passive`, `container`…): система их понимает, и они переносятся
 * как есть.
 */
export type ActorEquipmentItem = DndGameItem & Readonly<Record<string, unknown>>;

/** Подписи типов доспеха с листа → категории снаряжения системы */
const ARMOR_CATEGORY_BY_LABEL: ReadonlyArray<[string, DndEquipmentCategory]> = [
  ['лёгкий доспех', 'light'],
  ['легкий доспех', 'light'],
  ['средний доспех', 'medium'],
  ['тяжёлый доспех', 'heavy'],
  ['тяжелый доспех', 'heavy'],
  ['щит', 'shield'],
];

/** Ограничение бонуса Ловкости по значению поля `dexterityMod` листа */
const MAX_DEX_BY_MODE: Record<string, number | null> = {
  none: 0,
  limited: 2,
  medium: 2,
  full: null,
};

/**
 * Определяет редкость предмета по подписи типа с листа.
 *
 * @param typesLabel - подпись вида «Чудесный предмет, необычный»
 * @returns редкость предмета
 */
function resolveRarity(typesLabel: string | undefined): DndItemRarity {
  const label = (typesLabel ?? '').toLowerCase();

  for (const [needle, rarity] of RARITY_BY_LABEL) {
    if (label.includes(needle)) {
      return rarity;
    }
  }

  return 'none';
}

/**
 * Определяет категорию оружия.
 *
 * Узнанный вид оружия решает всё: его категория из справочника системы.
 * Поле `weapon.category` на листе не всегда соответствует книге (у двуручного
 * меча там `simple`), поэтому без вида смотрим на подпись типа («Воинское
 * оружие»), и только затем — на само поле.
 *
 * @param item - предмет с листа
 * @returns категория оружия
 */
function resolveWeaponCategory(item: SheetInventoryItem): DndWeaponCategory {
  const baseType = resolveWeaponBaseType(item.url, item.name);

  if (baseType) {
    return baseType.category;
  }

  const label = (item.typesLabel ?? '').toLowerCase();

  if (label.includes('воинско')) {
    return 'martial';
  }

  if (label.includes('простое')) {
    return 'simple';
  }

  return item.weapon?.category === 'martial' ? 'martial' : 'simple';
}

/**
 * Определяет категорию снаряжения (тип доспеха).
 *
 * @param item - предмет с листа
 * @returns категория снаряжения или undefined, если предмет не доспех
 */
function resolveEquipmentCategory(
  item: SheetInventoryItem,
): DndEquipmentCategory | undefined {
  if (item.armor?.shield) {
    return 'shield';
  }

  const label = (item.typesLabel ?? '').toLowerCase();

  for (const [needle, category] of ARMOR_CATEGORY_BY_LABEL) {
    if (label.includes(needle)) {
      return category;
    }
  }

  return item.armor ? 'medium' : undefined;
}

/**
 * Собирает формулу кубиков урона.
 *
 * @param diceCount - количество кубиков
 * @param diceFaces - граней у кубика
 * @param bonus - плоская прибавка
 * @returns формула вида `2к6+1`
 */
function buildDamageFormula(
  diceCount: number,
  diceFaces: number,
  bonus: number,
): string {
  const dice = `${Math.max(1, diceCount)}к${diceFaces}`;

  if (bonus > 0) {
    return `${dice}+${bonus}`;
  }

  if (bonus < 0) {
    return `${dice}${bonus}`;
  }

  return dice;
}

/**
 * Собирает части урона оружия.
 *
 * Модификатор характеристики в формулу НЕ попадает: система добавляет его
 * сама при броске, иначе бонус учёлся бы дважды.
 *
 * @param item - предмет с листа
 * @returns части урона или undefined, если урона на листе нет
 */
function buildDamageParts(
  item: SheetInventoryItem,
): DndDamagePart[] | undefined {
  const damage = item.weapon?.damage;

  if (!damage?.diceFaces) {
    return undefined;
  }

  const versatile = item.weapon?.versatileDamage;

  const part: DndDamagePart = {
    formula: buildDamageFormula(
      damage.diceCount ?? 1,
      damage.diceFaces,
      damage.bonus ?? 0,
    ),
    ...(toDamageType(damage.type) ? { type: toDamageType(damage.type) } : {}),
    ...(versatile?.diceFaces
      ? {
          versatileFormula: buildDamageFormula(
            versatile.diceCount ?? 1,
            versatile.diceFaces,
            versatile.bonus ?? 0,
          ),
        }
      : {}),
  };

  return [part];
}

/**
 * Собирает свойства оружия из флагов листа.
 *
 * @param item - предмет с листа
 * @returns список свойств оружия
 */
function buildWeaponProperties(item: SheetInventoryItem): string[] {
  const properties: string[] = [];

  if (item.weapon?.finesse) {
    properties.push('finesse');
  }

  if (item.weapon?.heavy) {
    properties.push('heavy');
  }

  if (item.weapon?.versatileDamage) {
    properties.push('versatile');
  }

  return properties;
}

/**
 * Переводит бонус предмета в ключ эффекта системы.
 *
 * @param kind - вид бонуса с листа (`ability`, `skill`, `armorClass`)
 * @param key - на что он влияет
 * @returns ключ изменения или null, если бонус незнаком
 */
function resolveEffectKey(
  kind: string | undefined,
  key: string | undefined,
): string | null {
  switch (kind) {
    case 'ability':
      return isAbilityKey(key) ? `ability.${key}` : null;
    case 'save':
    case 'savingThrow':
      return isAbilityKey(key) ? `save.${key}` : null;
    case 'skill': {
      const skillKey = key ? skillKeyByLabel(key) ?? key : null;

      return skillKey ? `skill.${skillKey}` : null;
    }
    case 'armorClass':
    case 'ac':
      return 'armorClass';
    case 'initiative':
      return 'initiative';
    case 'speed':
    case 'movement':
      return key ? `movement.${key}` : 'movement.walk';
    default:
      return null;
  }
}

/**
 * Собирает активные эффекты предмета из его числовых бонусов.
 *
 * Эффект помечен `transfer: true`, поэтому система переносит его на носителя
 * при экипировке — ровно как на листе сайта, где бонус работает у надетого
 * предмета.
 *
 * @param item - предмет с листа
 * @param itemId - идентификатор собранного предмета
 * @returns активные эффекты предмета (пустой список, если бонусов нет)
 */
function buildItemEffects(
  item: SheetInventoryItem,
  itemId: string,
): DndItemActiveEffect[] {
  return (item.bonuses ?? [])
    .map((bonus, index): DndItemActiveEffect | null => {
      const key = resolveEffectKey(bonus.kind, bonus.key);

      if (!key || bonus.value === undefined) {
        return null;
      }

      const mode =
        bonus.mode && EFFECT_MODES.has(bonus.mode) ? bonus.mode : 'add';

      return {
        id: `${itemId}-bonus-${index + 1}`,
        name: item.name,
        description: '',
        disabled: false,
        origin: 'item' as const,
        originId: itemId,
        transfer: true,
        duration: { type: 'permanent' as const },
        changes: [
          {
            key,
            mode,
            value: String(bonus.value),
            priority: bonus.priority ?? DEFAULT_EFFECT_PRIORITY,
          },
        ],
        flags: [],
      };
    })
    .filter((effect): effect is DndItemActiveEffect => effect !== null);
}

/**
 * Собирает описание предмета.
 *
 * У предмета из справочника сайта описания на листе нет — только заметка
 * владельца (`passiveNote`). А у предмета, созданного на сайте (`custom:…`),
 * описание лежит прямо в листе, и кроме как здесь его потом взять неоткуда:
 * в компендиуме мира такого предмета нет.
 *
 * @param item - предмет с листа
 * @returns описание в markdown: своё описание, затем заметка владельца
 */
function buildItemDescription(item: SheetInventoryItem): string {
  return [richTextToMarkdown(item.description), item.passiveNote?.trim() ?? '']
    .filter((part) => part.length > 0)
    .join('\n\n');
}

/**
 * Определяет тип предмета для системы.
 *
 * @param item - предмет с листа
 * @returns тип предмета
 */
function resolveItemType(item: SheetInventoryItem): DndItemType {
  if (item.weapon) {
    return 'weapon';
  }

  const label = (item.typesLabel ?? '').toLowerCase();

  if (label.includes('инструмент')) {
    return 'tool';
  }

  return 'equipment';
}

/**
 * Есть ли у предмета снимок эффектов с сайта.
 *
 * Сайт выводит `bonuses` из числовых изменений тех же эффектов
 * (`toInventoryBonusesFromEffects`), поэтому при снимке бонусы — его копия:
 * перенос обоих задвоил бы, например, +1 к КД у плаща защиты. Снимок полнее —
 * в нём есть флаги и состояния, — и источником служит он; бонусы остаются для
 * предметов без снимка (свои предметы, записи до появления поля).
 *
 * @param item - предмет с листа
 * @returns true, если эффекты предмета лежат на листе
 */
function hasEffectSnapshot(item: SheetInventoryItem): boolean {
  return (item.activeEffects?.length ?? 0) > 0;
}

/**
 * Идентификатор предмета актёра: ссылка справочника, ID записи листа или
 * позиция в инвентаре.
 *
 * @param item - предмет с листа
 * @param index - его позиция в инвентаре
 * @returns идентификатор предмета
 */
function resolveItemId(item: SheetInventoryItem, index: number): string {
  return item.url ?? item.id ?? `sheet-item-${index + 1}`;
}

/**
 * Эффекты предмета из полей листа: снимок эффектов, а без него — числовые
 * бонусы.
 *
 * @param item - предмет с листа
 * @param itemId - идентификатор собранного предмета
 * @returns активные эффекты предмета
 */
function buildSheetItemEffects(
  item: SheetInventoryItem,
  itemId: string,
): DndItemActiveEffect[] {
  return hasEffectSnapshot(item)
    ? buildItemSheetEffects(item.activeEffects, item.name, itemId).effects
    : buildItemEffects(item, itemId);
}

/**
 * Редкость из записи, если это редкость системы.
 *
 * @param value - поле `rarity` записи
 * @returns редкость или undefined
 */
function toItemRarity(value: unknown): DndItemRarity | undefined {
  return ITEM_RARITIES.find((rarity) => rarity === value);
}

/**
 * Заряды записи с остатком с листа: сайт ведёт текущий запас, компендиум
 * знает только полный.
 *
 * @param uses - поле `uses` записи
 * @param item - предмет с листа
 * @returns заряды для предмета актёра или undefined, если их нет
 */
function overlaySheetCharges(
  uses: unknown,
  item: SheetInventoryItem,
): Record<string, unknown> | undefined {
  const parsed = recordUsesSchema.safeParse(uses);

  if (!parsed.success) {
    return undefined;
  }

  const current = item.charges?.current;

  return current === undefined
    ? parsed.data
    : { ...parsed.data, current: Math.min(Math.max(current, 0), parsed.data.max) };
}

/**
 * Собирает предмет из записи компендиума: запись как есть, поверх — состояние
 * с листа.
 *
 * У записи без эффектов (у пользователя нет подписки) эффекты берутся из листа,
 * как при сборке из полей: сайт без подписки вырезает их и там, так что
 * остаются только эффекты своего контента.
 *
 * @param item - предмет с листа
 * @param itemId - идентификатор предмета актёра
 * @param embedded - запись предмета
 * @returns предмет для `actor.equipment`
 */
function buildEmbeddedInventoryItem(
  item: SheetInventoryItem,
  itemId: string,
  embedded: EmbeddedItem,
): ActorEquipmentItem {
  const { record } = embedded;
  const recordDescription =
    typeof record.description === 'string' ? record.description.trim() : '';
  const description = [recordDescription, item.passiveNote?.trim() ?? '']
    .filter((part) => part.length > 0)
    .join('\n\n');
  const isAttunable =
    record.magicAttunement === 'required' || item.requiresAttunement === true;
  const uses = overlaySheetCharges(record.uses, item);
  const sheetEffects = embedded.isCardOnly
    ? buildSheetItemEffects(item, itemId)
    : [];

  return {
    ...record,
    id: itemId,
    name: item.name,
    description,
    type: embedded.type,
    quantity: item.quantity ?? 1,
    weight: typeof record.weight === 'number' ? record.weight : item.weight ?? 0,
    cost: typeof record.cost === 'string' ? record.cost : item.cost ?? '',
    rarity: toItemRarity(record.rarity) ?? resolveRarity(item.typesLabel),
    equipped: item.equipped ?? false,
    // Запись компендиума только для чтения, а предмет актёра — его собственный.
    isReadOnly: false,
    ...(isAttunable
      ? {
          magicAttunement: 'required' as const,
          isAttuned: item.attuned ?? false,
        }
      : {}),
    ...(uses ? { uses } : {}),
    ...(sheetEffects.length > 0 ? { activeEffects: sheetEffects } : {}),
  };
}

/**
 * Переводит один предмет листа в предмет инвентаря актёра.
 *
 * @param item - предмет с листа
 * @param index - его позиция в инвентаре (запасной источник идентификатора)
 * @param embedded - запись предмета в форме компендиума, если сайт её отдал
 * @returns предмет для `actor.equipment`
 */
export function buildInventoryItem(
  item: SheetInventoryItem,
  index: number,
  embedded?: EmbeddedItem,
): ActorEquipmentItem {
  const itemId = resolveItemId(item, index);

  if (embedded) {
    return buildEmbeddedInventoryItem(item, itemId, embedded);
  }

  const type = resolveItemType(item);
  const isMagical = item.category === MAGIC_ITEM_CATEGORY;
  const equipmentCategory = resolveEquipmentCategory(item);
  const damageParts = buildDamageParts(item);
  const effects = buildSheetItemEffects(item, itemId);
  const dexterityMod = item.armor?.dexterityMod ?? 'full';
  const weaponBaseType =
    type === 'weapon' ? resolveWeaponBaseType(item.url, item.name) : undefined;

  return {
    id: itemId,
    name: item.name,
    description: buildItemDescription(item),
    type,
    ...(item.typesLabel ? { typeLabel: item.typesLabel } : {}),
    quantity: item.quantity ?? 1,
    weight: item.weight ?? 0,
    cost: item.cost ?? '',
    rarity: resolveRarity(item.typesLabel),
    equipped: item.equipped ?? false,
    isReadOnly: false,
    ...(isMagical ? { isMagical: true } : {}),
    ...(item.requiresAttunement
      ? {
          magicAttunement: 'required' as const,
          isAttuned: item.attuned ?? false,
        }
      : {}),
    // --- Оружие ---
    ...(type === 'weapon'
      ? {
          // Без `baseType` система не даёт бонус мастерства к атаке вовсе.
          ...(weaponBaseType ? { baseType: weaponBaseType.key } : {}),
          weaponCategory: resolveWeaponCategory(item),
          rangeType: item.weapon?.ranged ? ('ranged' as const) : ('melee' as const),
          weaponProperties: buildWeaponProperties(item),
          ...(damageParts ? { damageParts } : {}),
          ...(item.weapon?.attackBonus
            ? { attackBonus: item.weapon.attackBonus }
            : {}),
        }
      : {}),
    // --- Доспех ---
    ...(item.armor
      ? {
          baseArmorAC: item.armor.baseArmorClass ?? 10,
          maxDexBonus: MAX_DEX_BY_MODE[dexterityMod] ?? null,
          stealthDisadvantage: item.armor.stealthDisadvantage ?? false,
        }
      : {}),
    ...(equipmentCategory ? { equipmentCategory } : {}),
    ...(effects.length > 0 ? { activeEffects: effects } : {}),
  };
}

/**
 * Переводит инвентарь листа в снаряжение актёра.
 *
 * @param sheet - лист персонажа
 * @returns предметы для `actor.equipment`
 */
export function buildInventory(sheet: CharacterSheet): ActorEquipmentItem[] {
  const embedded = readEmbeddedItems(sheet);

  return (sheet.inventory ?? []).map((item, index) =>
    buildInventoryItem(item, index, findEmbeddedItem(embedded, item)),
  );
}

/**
 * Собирается ли механика предмета из полей листа: свой предмет, предмет без
 * записи или запись без эффектов. Предмет, целиком пришедший записью, листа не
 * читает — о его полях предупреждать не о чем.
 *
 * @param embedded - предметы листа в форме VTTG
 * @param item - предмет с листа
 * @returns true — эффекты и вид оружия берутся с листа
 */
function readsSheetMechanics(
  embedded: EmbeddedItems,
  item: SheetInventoryItem,
): boolean {
  return findEmbeddedItem(embedded, item)?.isCardOnly ?? true;
}

/**
 * Предметы, записи которых пришли без эффектов: у пользователя нет подписки.
 *
 * @param sheet - лист персонажа
 * @returns названия таких предметов
 */
export function collectCardOnlyItems(sheet: CharacterSheet): string[] {
  const embedded = readEmbeddedItems(sheet);

  return (sheet.inventory ?? [])
    .filter((item) => findEmbeddedItem(embedded, item)?.isCardOnly === true)
    .map((item) => item.name);
}

/**
 * Предупреждения об эффектах предметов, которые не перенеслись целиком.
 *
 * @param sheet - лист персонажа
 * @returns предупреждения для мастера импорта
 */
export function collectItemEffectWarnings(sheet: CharacterSheet): string[] {
  const embedded = readEmbeddedItems(sheet);

  return (sheet.inventory ?? []).flatMap((item, index) =>
    readsSheetMechanics(embedded, item)
      ? buildItemSheetEffects(
          item.activeEffects,
          item.name,
          resolveItemId(item, index),
        ).warnings
      : [],
  );
}

/**
 * Называет оружие, вид которого не узнан: система не добавит к его атаке
 * бонус мастерства, пока вид не выбран в карточке оружия.
 *
 * @param sheet - лист персонажа
 * @returns названия такого оружия
 */
export function collectUnknownWeapons(sheet: CharacterSheet): string[] {
  const embedded = readEmbeddedItems(sheet);

  return (sheet.inventory ?? [])
    .filter((item) => {
      // Оружие с записью несёт вид в ней (`baseType`) — угадывать не нужно.
      const record = findEmbeddedItem(embedded, item)?.record;

      if (record) {
        return record.type === 'weapon' && typeof record.baseType !== 'string';
      }

      return (
        resolveItemType(item) === 'weapon'
        && !resolveWeaponBaseType(item.url, item.name)
      );
    })
    .map((item) => item.name);
}

/**
 * Считает предметы, чьи бонусы не удалось перевести в эффекты.
 *
 * @param sheet - лист персонажа
 * @returns названия предметов с непонятыми бонусами
 */
export function collectUnmappedBonusItems(sheet: CharacterSheet): string[] {
  const embedded = readEmbeddedItems(sheet);
  const names: string[] = [];

  for (const item of sheet.inventory ?? []) {
    const bonuses = item.bonuses ?? [];

    // Эффекты такого предмета переносятся снимком, о нём свои предупреждения;
    // у предмета с записью эффекты свои, бонусы листа не читаются.
    if (
      bonuses.length === 0
      || hasEffectSnapshot(item)
      || !readsSheetMechanics(embedded, item)
    ) {
      continue;
    }

    const mapped = bonuses.filter(
      (bonus) => resolveEffectKey(bonus.kind, bonus.key) !== null,
    );

    if (mapped.length < bonuses.length) {
      names.push(item.name);
    }
  }

  return names;
}

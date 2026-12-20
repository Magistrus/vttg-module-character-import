/**
 * Виды оружия: названия с листа TTG Club → ключи базовых типов системы.
 *
 * Система решает, добавить ли бонус мастерства к атаке, только по ключам:
 * у оружия должен быть `baseType` (`longsword`), а во владениях актёра — этот
 * ключ или категория (`simple` / `martial`). Без `baseType` бонуса нет вовсе,
 * даже если категория указана, а русские строки владений («Всё воинское
 * оружие») система не понимает.
 *
 * @module convert/weapons
 */

import type { DndWeaponCategory } from '@/types/dnd5e';

/** Базовый тип оружия системы */
export interface WeaponBaseType {
  /** Ключ системы (`longsword`) */
  key: string;
  /** Русское название, как на сайте */
  name: string;
  /** Категория */
  category: Extract<DndWeaponCategory, 'simple' | 'martial'>;
}

/**
 * Базовые типы оружия — копия `src/engine/weapon-base-types.json` системы
 * `dnd5e-2024`. Модулю справочник системы недоступен, поэтому он здесь.
 */
export const WEAPON_BASE_TYPES: readonly WeaponBaseType[] = [
  { key: 'club', name: 'Дубинка', category: 'simple' },
  { key: 'dagger', name: 'Кинжал', category: 'simple' },
  { key: 'greatclub', name: 'Палица', category: 'simple' },
  { key: 'handaxe', name: 'Ручной топор', category: 'simple' },
  { key: 'javelin', name: 'Метательное копьё', category: 'simple' },
  { key: 'light-hammer', name: 'Лёгкий молот', category: 'simple' },
  { key: 'mace', name: 'Булава', category: 'simple' },
  { key: 'quarterstaff', name: 'Боевой посох', category: 'simple' },
  { key: 'sickle', name: 'Серп', category: 'simple' },
  { key: 'spear', name: 'Копьё', category: 'simple' },
  { key: 'dart', name: 'Дротик', category: 'simple' },
  { key: 'shortbow', name: 'Короткий лук', category: 'simple' },
  { key: 'light-crossbow', name: 'Лёгкий арбалет', category: 'simple' },
  { key: 'sling', name: 'Праща', category: 'simple' },
  { key: 'battleaxe', name: 'Боевой топор', category: 'martial' },
  { key: 'flail', name: 'Цеп', category: 'martial' },
  { key: 'glaive', name: 'Глефа', category: 'martial' },
  { key: 'greataxe', name: 'Секира', category: 'martial' },
  { key: 'greatsword', name: 'Двуручный меч', category: 'martial' },
  { key: 'halberd', name: 'Алебарда', category: 'martial' },
  { key: 'lance', name: 'Длинное копьё', category: 'martial' },
  { key: 'longsword', name: 'Длинный меч', category: 'martial' },
  { key: 'maul', name: 'Молот', category: 'martial' },
  { key: 'morningstar', name: 'Моргенштерн', category: 'martial' },
  { key: 'pike', name: 'Пика', category: 'martial' },
  { key: 'rapier', name: 'Рапира', category: 'martial' },
  { key: 'scimitar', name: 'Скимитар', category: 'martial' },
  { key: 'shortsword', name: 'Короткий меч', category: 'martial' },
  { key: 'trident', name: 'Трезубец', category: 'martial' },
  { key: 'war-pick', name: 'Боевой клевец', category: 'martial' },
  { key: 'warhammer', name: 'Боевой молот', category: 'martial' },
  { key: 'whip', name: 'Кнут', category: 'martial' },
  { key: 'blowgun', name: 'Духовая трубка', category: 'martial' },
  { key: 'hand-crossbow', name: 'Ручной арбалет', category: 'martial' },
  { key: 'heavy-crossbow', name: 'Тяжёлый арбалет', category: 'martial' },
  { key: 'longbow', name: 'Длинный лук', category: 'martial' },
  { key: 'musket', name: 'Мушкет', category: 'martial' },
  { key: 'pistol', name: 'Пистоль', category: 'martial' },
];

/** Владения листа целой категорией (после нормализации) → категория */
const CATEGORY_BY_PROFICIENCY: ReadonlyMap<string, WeaponBaseType['category']> =
  new Map([
    ['все простое оружие', 'simple'],
    ['простое оружие', 'simple'],
    ['все воинское оружие', 'martial'],
    ['воинское оружие', 'martial'],
  ]);

/** Слаг справочника сайта: `item:` в начале и `-<источник>` в конце */
const SLUG_PREFIX_REGEX = /^[a-z]+:/i;
const SLUG_SOURCE_SUFFIX_REGEX = /-[a-z0-9]+$/i;

/**
 * Приводит русское название к виду для сравнения.
 *
 * @param label - название с листа
 * @returns строка в нижнем регистре, с «е» вместо «ё» и одиночными пробелами
 */
export function normalizeLabel(label: string): string {
  return label.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
}

/**
 * Другие названия видов оружия на сайте: каталог владений листа зовёт боевой
 * клевец «Боевой киркой».
 */
const WEAPON_NAME_ALIASES: ReadonlyArray<[string, string]> = [
  ['боевая кирка', 'war-pick'],
];

/** Базовые типы по нормализованному названию */
const BASE_TYPE_BY_NAME: ReadonlyMap<string, WeaponBaseType> = new Map([
  ...WEAPON_BASE_TYPES.map((baseType): [string, WeaponBaseType] => [
    normalizeLabel(baseType.name),
    baseType,
  ]),
  ...WEAPON_NAME_ALIASES.flatMap(([alias, key]): Array<[string, WeaponBaseType]> => {
    const baseType = WEAPON_BASE_TYPES.find((entry) => entry.key === key);

    return baseType ? [[alias, baseType]] : [];
  }),
]);

/** Базовые типы по ключу */
const BASE_TYPE_BY_KEY: ReadonlyMap<string, WeaponBaseType> = new Map(
  WEAPON_BASE_TYPES.map((baseType) => [baseType.key, baseType]),
);

/** Базовые типы от длинного названия к короткому: «Боевой молот» раньше «Молот» */
const BASE_TYPES_BY_NAME_LENGTH: readonly WeaponBaseType[] = [
  ...WEAPON_BASE_TYPES,
].sort((left, right) => right.name.length - left.name.length);

/**
 * Ищет базовый тип по слагу справочника сайта (`light-crossbow-phb`).
 *
 * @param slug - `url` предмета с листа
 * @returns базовый тип или undefined
 */
function findBaseTypeBySlug(slug: string): WeaponBaseType | undefined {
  const withoutPrefix = slug.trim().toLowerCase().replace(SLUG_PREFIX_REGEX, '');

  return (
    BASE_TYPE_BY_KEY.get(withoutPrefix)
    ?? BASE_TYPE_BY_KEY.get(withoutPrefix.replace(SLUG_SOURCE_SUFFIX_REGEX, ''))
  );
}

/**
 * Ищет базовый тип, название которого стоит в названии предмета отдельными
 * словами: «Длинный меч +1», «Кинжал яда». Берётся самое длинное совпадение,
 * чтобы «Боевой молот» не стал просто «Молотом».
 *
 * @param itemName - название предмета
 * @returns базовый тип или undefined
 */
function findBaseTypeInName(itemName: string): WeaponBaseType | undefined {
  const normalized = ` ${normalizeLabel(itemName).replace(/[^a-zа-я0-9]+/g, ' ')} `;

  return BASE_TYPES_BY_NAME_LENGTH.find((baseType) =>
    normalized.includes(` ${normalizeLabel(baseType.name)} `),
  );
}

/**
 * Определяет базовый тип оружия с листа: сначала по слагу справочника, затем
 * по точному названию и, наконец, по названию внутри имени предмета.
 *
 * @param slug - `url` предмета (может отсутствовать у самодельного)
 * @param itemName - название предмета
 * @returns базовый тип или undefined, если вид оружия не узнан
 */
export function resolveWeaponBaseType(
  slug: string | null | undefined,
  itemName: string,
): WeaponBaseType | undefined {
  return (
    (slug ? findBaseTypeBySlug(slug) : undefined)
    ?? BASE_TYPE_BY_NAME.get(normalizeLabel(itemName))
    ?? findBaseTypeInName(itemName)
  );
}

/**
 * Переводит владения оружием с листа в ключи системы.
 *
 * Категория разворачивается в ключи всех её видов — так же делает мастер
 * классов системы, и лист показывает бейдж «Всё простое». Вид оружия
 * становится своим ключом. Что не узнано («Воинское оружие со свойством
 * Лёгкое»), остаётся строкой: мастер правит это руками, а молча терять
 * владение нельзя.
 *
 * @param names - названия владений с листа
 * @returns ключи и неузнанные строки без повторов
 */
export function toWeaponProficiencyKeys(names: readonly string[]): string[] {
  const keys = names.flatMap((name) => {
    const normalized = normalizeLabel(name);
    const category = CATEGORY_BY_PROFICIENCY.get(normalized);

    if (category) {
      return WEAPON_BASE_TYPES.filter(
        (baseType) => baseType.category === category,
      ).map((baseType) => baseType.key);
    }

    return [BASE_TYPE_BY_NAME.get(normalized)?.key ?? name];
  });

  return [...new Set(keys)];
}

/**
 * Переводит оружейные приёмы с листа (названия видов оружия) в ключи системы.
 *
 * @param names - названия видов оружия с листа
 * @returns ключи и неузнанные строки без повторов
 */
export function toWeaponMasteryKeys(names: readonly string[]): string[] {
  const keys = names.map(
    (name) => BASE_TYPE_BY_NAME.get(normalizeLabel(name))?.key ?? name,
  );

  return [...new Set(keys)];
}

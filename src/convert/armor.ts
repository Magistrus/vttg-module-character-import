/**
 * Владения доспехами: названия с листа TTG Club → ключи базовых типов системы.
 *
 * Система хранит в `system.proficiencies.armor` ключи видов доспехов
 * (`padded`, `chain-mail`, `shield`): по ним она рисует бейджи «Вся лёгкая» и
 * решает, есть ли помеха за надетый доспех без владения. Русские строки
 * («Вся лёгкая броня») она не узнаёт и не показывает вовсе.
 *
 * @module convert/armor
 */

import { normalizeLabel } from './weapons';

/** Категория доспеха в системе */
type ArmorCategory = 'light' | 'medium' | 'heavy' | 'shield';

/** Базовый тип доспеха системы */
interface ArmorBaseType {
  /** Ключ системы (`chain-mail`) */
  key: string;
  /** Русское название, как на сайте */
  name: string;
  /** Категория */
  category: ArmorCategory;
}

/**
 * Базовые типы доспехов — копия `src/engine/armor-base-types.json` системы
 * `dnd5e-2024`. Модулю справочник системы недоступен, поэтому он здесь.
 */
const ARMOR_BASE_TYPES: readonly ArmorBaseType[] = [
  { key: 'padded', name: 'Стёганый доспех', category: 'light' },
  { key: 'leather', name: 'Кожаный доспех', category: 'light' },
  { key: 'studded-leather', name: 'Проклёпанный кожаный доспех', category: 'light' },
  { key: 'hide', name: 'Шкурный доспех', category: 'medium' },
  { key: 'chain-shirt', name: 'Кольчужная рубаха', category: 'medium' },
  { key: 'scale-mail', name: 'Чешуйчатый доспех', category: 'medium' },
  { key: 'breastplate', name: 'Нагрудник', category: 'medium' },
  { key: 'half-plate', name: 'Полулатный доспех', category: 'medium' },
  { key: 'ring-mail', name: 'Колечный доспех', category: 'heavy' },
  { key: 'chain-mail', name: 'Кольчуга', category: 'heavy' },
  { key: 'splint', name: 'Наборный доспех', category: 'heavy' },
  { key: 'plate', name: 'Латный доспех', category: 'heavy' },
  { key: 'shield', name: 'Щит', category: 'shield' },
];

/**
 * Владения листа целой категорией (после нормализации) → категория. Каталог
 * листа пишет «Вся лёгкая броня», проза класса — «Лёгкие доспехи».
 */
const CATEGORY_BY_PROFICIENCY: ReadonlyMap<string, ArmorCategory> = new Map([
  ['вся легкая броня', 'light'],
  ['легкая броня', 'light'],
  ['легкие доспехи', 'light'],
  ['вся средняя броня', 'medium'],
  ['средняя броня', 'medium'],
  ['средние доспехи', 'medium'],
  ['вся тяжелая броня', 'heavy'],
  ['тяжелая броня', 'heavy'],
  ['тяжелые доспехи', 'heavy'],
  ['все щиты', 'shield'],
  ['щиты', 'shield'],
]);

/** Другие названия видов доспехов: в системе «Проклёпанный кожаный» без слова «доспех» */
const ARMOR_NAME_ALIASES: ReadonlyArray<[string, string]> = [
  ['проклепанный кожаный', 'studded-leather'],
];

/** Ключи базовых типов по нормализованному названию */
const ARMOR_KEY_BY_NAME: ReadonlyMap<string, string> = new Map([
  ...ARMOR_BASE_TYPES.map((baseType): [string, string] => [
    normalizeLabel(baseType.name),
    baseType.key,
  ]),
  ...ARMOR_NAME_ALIASES,
]);

/**
 * Переводит владения доспехами с листа в ключи системы.
 *
 * Категория разворачивается в ключи всех её видов — так же делает мастер
 * классов системы, и лист показывает бейдж «Вся лёгкая». Вид доспеха
 * становится своим ключом. Что не узнано, остаётся строкой: мастер правит это
 * руками, а молча терять владение нельзя.
 *
 * @param names - названия владений с листа
 * @returns ключи и неузнанные строки без повторов
 */
export function toArmorProficiencyKeys(names: readonly string[]): string[] {
  const keys = names.flatMap((name) => {
    const normalized = normalizeLabel(name);
    const category = CATEGORY_BY_PROFICIENCY.get(normalized);

    if (category) {
      return ARMOR_BASE_TYPES.filter(
        (baseType) => baseType.category === category,
      ).map((baseType) => baseType.key);
    }

    return [ARMOR_KEY_BY_NAME.get(normalized) ?? name];
  });

  return [...new Set(keys)];
}

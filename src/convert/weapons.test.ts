import type { ImportOptions } from './actor';

import { describe, expect, it } from 'vitest';

import { parseSheetText } from '@/sheet/parse';

import { buildActorDraft, collectWarnings } from './actor';
import {
  resolveWeaponBaseType,
  toWeaponMasteryKeys,
  toWeaponProficiencyKeys,
  WEAPON_BASE_TYPES,
} from './weapons';

/**
 * Бонус мастерства к атаке оружием. Система ставит его, только если у оружия
 * есть `baseType`, а во владениях актёра — этот ключ или категория; раньше
 * модуль не давал ни того, ни другого, и бонус пропадал у всего оружия.
 */

/** Минимальный лист, который принимает схема */
const MINIMAL_SHEET = {
  name: 'Тест',
  abilities: {
    strength: 10,
    dexterity: 10,
    constitution: 10,
    intelligence: 10,
    wisdom: 10,
    charisma: 10,
  },
};

/** Настройки импорта «перенести всё» */
const fullOptions: ImportOptions = {
  name: '',
  importFeatures: true,
  importInventory: true,
  importPersonality: true,
  importNotes: true,
  assignOwner: true,
  isPublic: false,
};

/** Урон, без которого предмет не считается оружием */
const DAMAGE = { damage: { diceCount: 1, diceFaces: 8, type: 'SLASHING' } };

/** Ключи всех простых видов оружия */
const SIMPLE_KEYS = WEAPON_BASE_TYPES.filter(
  (baseType) => baseType.category === 'simple',
).map((baseType) => baseType.key);

/**
 * Разбирает лист из минимального с добавками.
 *
 * @param extra - поля листа поверх минимального
 * @returns разобранный лист
 */
function parseWith(extra: Record<string, unknown>): ReturnType<typeof parseSheetText> {
  return parseSheetText(JSON.stringify({ ...MINIMAL_SHEET, ...extra }));
}

describe('вид оружия', () => {
  it('узнаётся по слагу справочника сайта', () => {
    expect(resolveWeaponBaseType('light-crossbow-phb', 'Что угодно')?.key).toBe(
      'light-crossbow',
    );
  });

  it('узнаётся по названию, в том числе внутри имени магического оружия', () => {
    expect(resolveWeaponBaseType(undefined, 'Метательное копье')?.key).toBe('javelin');
    expect(resolveWeaponBaseType('longsword-plus-one-dmg', 'Длинный меч +1')?.key)
      .toBe('longsword');
    expect(resolveWeaponBaseType(undefined, 'Боевой молот грома')?.key).toBe(
      'warhammer',
    );
  });

  it('не выдумывается для неизвестного оружия', () => {
    expect(resolveWeaponBaseType(undefined, 'Посох пауков')).toBeUndefined();
  });

  it('задаёт baseType и категорию оружия актёра', () => {
    const sheet = parseWith({
      inventory: [
        {
          url: 'greatsword-phb',
          name: 'Двуручный меч',
          typesLabel: 'Оружие, Воинское оружие',
          // Сайт отдаёт тут simple даже для воинского оружия.
          weapon: { category: 'simple', ...DAMAGE },
        },
      ],
    });
    const [greatsword] = buildActorDraft(sheet, fullOptions).actor.equipment ?? [];

    expect(greatsword?.baseType).toBe('greatsword');
    expect(greatsword?.weaponCategory).toBe('martial');
  });

  it('неузнанное оружие называется в предупреждениях', () => {
    const sheet = parseWith({
      inventory: [{ name: 'Посох пауков', weapon: DAMAGE }],
    });

    expect(collectWarnings(sheet, 'pending').join('\n')).toContain(
      'Вид оружия не узнан: Посох пауков',
    );
  });
});

describe('владения оружием', () => {
  it('категория разворачивается в ключи всех её видов', () => {
    expect(toWeaponProficiencyKeys(['Всё простое оружие'])).toEqual(SIMPLE_KEYS);
  });

  it('вид оружия становится ключом, неизвестное остаётся строкой', () => {
    expect(
      toWeaponProficiencyKeys([
        'Длинный меч',
        'Воинское оружие со свойством «Лёгкое»',
      ]),
    ).toEqual(['longsword', 'Воинское оружие со свойством «Лёгкое»']);
  });

  it('оружейные приёмы тоже переводятся в ключи', () => {
    expect(toWeaponMasteryKeys(['Кинжал', 'Кинжал'])).toEqual(['dagger']);
  });

  it('владение и вид оружия у актёра сходятся по ключу', () => {
    const sheet = parseWith({
      proficiencies: { weapons: ['Всё воинское оружие'] },
      inventory: [{ url: 'flail-phb', name: 'Цеп', weapon: DAMAGE }],
    });
    const { actor } = buildActorDraft(sheet, fullOptions);
    const [flail] = actor.equipment ?? [];

    expect(flail?.baseType).toBeDefined();
    expect(actor.system.proficiencies.weapons).toContain(flail?.baseType);
  });
});

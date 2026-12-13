import { describe, expect, it } from 'vitest';

import { collectWarnings } from '@/convert/actor';
import { buildInventory } from '@/convert/inventory';
import { parseSheetText } from '@/sheet/parse';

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

/** Кинжал в форме компендиума VTTG, как его отдаёт сайт */
const SITE_DAGGER = {
  origin: 'item',
  url: 'dagger-phb',
  item: {
    id: 'dagger-phb',
    name: 'Кинжал',
    type: 'weapon',
    typeLabel: 'Оружие',
    baseType: 'dagger',
    weaponCategory: 'simple',
    rangeType: 'melee',
    damageParts: [{ formula: '1к4', type: 'piercing' }],
    weaponProperties: ['finesse', 'light', 'thrown'],
    mastery: 'nick',
    description: 'Описание кинжала',
    quantity: 1,
    weight: 1,
    cost: '2 зм',
    rarity: 'none',
    equipped: false,
    isReadOnly: true,
    isSRD: true,
  },
};

/** Жезл с зарядами и эффектом */
const SITE_WAND = {
  origin: 'magic-item',
  url: 'wand-of-fear-dmg',
  item: {
    id: 'wand-of-fear-dmg',
    name: 'Жезл страха',
    type: 'equipment',
    equipmentCategory: 'wand',
    description: 'Описание жезла',
    weight: 1,
    cost: '4000 зм',
    rarity: 'rare',
    magicAttunement: 'required',
    isMagical: true,
    uses: { max: 7, current: 7, recovery: 'dawn', formula: '1к6+1' },
    activeEffects: [{ id: 'wand-effect', name: 'Страх' }],
    isReadOnly: true,
    isSRD: false,
  },
};

/** Плащ без эффектов: у пользователя нет подписки */
const SITE_CLOAK_CARD = {
  origin: 'magic-item',
  url: 'cloak-of-protection-dmg',
  item: {
    id: 'cloak-of-protection-dmg',
    name: 'Плащ защиты',
    type: 'equipment',
    description: 'Описание плаща',
    rarity: 'uncommon',
    magicAttunement: 'required',
    isMagical: true,
    isReadOnly: true,
    isSRD: false,
    automation: false,
  },
};

/**
 * Лист с инвентарём и записями предметов с сайта.
 *
 * @param vttgItems - записи предметов
 * @returns разобранный лист
 */
function sheetWithItems(vttgItems: unknown[] | undefined) {
  return parseSheetText(
    JSON.stringify({
      ...MINIMAL_SHEET,
      inventory: [
        {
          url: 'dagger-phb',
          name: 'Кинжал',
          category: 'WEAPON',
          // Поля листа намеренно беднее записи: вид оружия из них не угадать.
          weapon: { category: 'simple', ranged: false },
          quantity: 3,
          equipped: true,
        },
        {
          url: 'wand-of-fear-dmg',
          name: 'Жезл страха',
          category: 'MAGIC_ITEM',
          requiresAttunement: true,
          attuned: true,
          charges: { current: 2, max: 7 },
          passiveNote: 'Заметка владельца',
        },
        {
          url: 'cloak-of-protection-dmg',
          name: 'Плащ защиты',
          category: 'MAGIC_ITEM',
          requiresAttunement: true,
          attuned: false,
        },
        { url: 'custom:1', name: 'Свой мешок', category: 'ITEM', weight: 2 },
      ],
      ...(vttgItems ? { vttgItems } : {}),
    }),
  );
}

describe('предметы, отданные сайтом', () => {
  it('ложатся записью компендиума с состоянием листа', () => {
    const [dagger, wand] = buildInventory(
      sheetWithItems([SITE_DAGGER, SITE_WAND, SITE_CLOAK_CARD]),
    );

    expect(dagger).toMatchObject({
      id: 'dagger-phb',
      type: 'weapon',
      baseType: 'dagger',
      mastery: 'nick',
      weaponProperties: ['finesse', 'light', 'thrown'],
      quantity: 3,
      equipped: true,
      isReadOnly: false,
      description: 'Описание кинжала',
    });
    expect(wand).toMatchObject({
      rarity: 'rare',
      magicAttunement: 'required',
      isAttuned: true,
      uses: { max: 7, current: 2, recovery: 'dawn' },
      activeEffects: [{ id: 'wand-effect' }],
      description: 'Описание жезла\n\nЗаметка владельца',
    });
  });

  it('запись без эффектов теряет только метку сайта', () => {
    const cloak = buildInventory(
      sheetWithItems([SITE_DAGGER, SITE_WAND, SITE_CLOAK_CARD]),
    )[2];

    expect(cloak).not.toHaveProperty('automation');
    expect(cloak).not.toHaveProperty('activeEffects');
    expect(cloak).toMatchObject({ rarity: 'uncommon', isAttuned: false });
  });

  it('свой предмет и предмет без записи собираются из полей листа', () => {
    const inventory = buildInventory(sheetWithItems([SITE_WAND]));

    expect(inventory[0]).not.toHaveProperty('mastery');
    expect(inventory[3]).toMatchObject({ id: 'custom:1', weight: 2 });
  });

  it('обычный и магический предмет с одной ссылкой не путаются', () => {
    const inventory = buildInventory(
      sheetWithItems([{ ...SITE_WAND, origin: 'item' }]),
    );

    expect(inventory[1]).not.toHaveProperty('uses');
  });

  it('предупреждения: вид оружия из записи, предметы без эффектов названы', () => {
    const withRecords = collectWarnings(
      sheetWithItems([SITE_DAGGER, SITE_WAND, SITE_CLOAK_CARD]),
    );
    const withoutRecords = collectWarnings(sheetWithItems(undefined));

    expect(withRecords.some((warning) => warning.startsWith('Вид оружия'))).toBe(false);
    expect(withRecords).toContainEqual(
      expect.stringContaining('Предметы без активных эффектов (1)'),
    );
    expect(
      withoutRecords.some((warning) => warning.includes('без активных эффектов')),
    ).toBe(false);
  });
});

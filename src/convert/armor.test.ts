import { describe, expect, it } from 'vitest';

import { parseSheetText } from '@/sheet/parse';

import { buildActorDraft } from './actor';
import { toArmorProficiencyKeys } from './armor';
import { toWeaponProficiencyKeys } from './weapons';

/**
 * Владения доспехами и оружием, которые сайт пишет на лист при выборе класса.
 * Система узнаёт только ключи видов: раньше доспехи уходили русскими строками,
 * и лист актёра в VTTG показывал персонажа без владения бронёй.
 */

/** Лист воина: владения так, как их записывает мастер класса на сайте */
const FIGHTER_SHEET = {
  name: 'Воин',
  abilities: {
    strength: 16,
    dexterity: 12,
    constitution: 14,
    intelligence: 10,
    wisdom: 10,
    charisma: 8,
  },
  proficiencies: {
    armor: ['Вся лёгкая броня', 'Вся средняя броня', 'Вся тяжёлая броня', 'Все щиты'],
    weapons: ['Всё простое оружие', 'Всё воинское оружие'],
    weaponMasteries: [],
    tools: [],
    languages: ['Общий'],
  },
};

describe('владения доспехами', () => {
  it('разворачивает категории в ключи всех видов', () => {
    expect(toArmorProficiencyKeys(['Вся лёгкая броня', 'Все щиты'])).toEqual([
      'padded',
      'leather',
      'studded-leather',
      'shield',
    ]);
  });

  it('понимает категории прозой класса', () => {
    expect(toArmorProficiencyKeys(['Лёгкие доспехи', 'Средние доспехи', 'Щиты'])).toEqual([
      'padded',
      'leather',
      'studded-leather',
      'hide',
      'chain-shirt',
      'scale-mail',
      'breastplate',
      'half-plate',
      'shield',
    ]);
  });

  it('переводит отдельные виды и не теряет неузнанное', () => {
    expect(
      toArmorProficiencyKeys(['Кольчуга', 'Проклёпанный кожаный доспех', 'Щит', 'Мифриловая рубаха']),
    ).toEqual(['chain-mail', 'studded-leather', 'shield', 'Мифриловая рубаха']);
  });
});

describe('владения классом на листе актёра', () => {
  const sheet = parseSheetText(JSON.stringify(FIGHTER_SHEET));
  const { actor } = buildActorDraft(sheet, {
    name: '',
    importFeatures: true,
    importInventory: true,
    importPersonality: true,
    importNotes: true,
    assignOwner: true,
    isPublic: false,
  });
  const { system } = actor;

  it('переносит все доспехи и щиты ключами системы', () => {
    expect(system.proficiencies.armor).toHaveLength(13);
    expect(system.proficiencies.armor).toEqual(
      expect.arrayContaining(['padded', 'half-plate', 'plate', 'shield']),
    );
  });

  it('переносит всё простое и воинское оружие ключами системы', () => {
    expect(system.proficiencies.weapons).toHaveLength(38);
    expect(system.proficiencies.weapons).toEqual(
      expect.arrayContaining(['club', 'longsword', 'war-pick', 'pistol']),
    );
  });

  it('узнаёт боевой клевец под названием каталога сайта', () => {
    expect(toWeaponProficiencyKeys(['Боевая кирка'])).toEqual(['war-pick']);
  });
});

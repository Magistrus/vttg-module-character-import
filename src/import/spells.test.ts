import type { VttgItemCreateInput, VttgModuleApi } from '@/types/vttg';

import { describe, expect, it, vi } from 'vitest';

import { collectWarnings } from '@/convert/actor';
import { parseSheetText } from '@/sheet/parse';
import { loadLocalSheet } from '@/testing/localSheet';

import { importSpells, isSpellTransferSupported } from './spells';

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

/** Компендиум мира: «Порча» и «Мистический заряд» */
const COMPENDIUM = [
  { type: 'spell', id: 'bane-phb', name: 'Порча', level: 1 },
  { type: 'spell', id: 'eldritch-blast-phb', name: 'Мистический заряд', level: 0 },
  { type: 'spell', id: 'tasha-s-hideous-laughter-phb', name: 'Жуткий смех Таши', level: 1 },
];

/**
 * Собирает заглушку хоста с компендиумом и «Мастерской».
 *
 * @param workshop - записи «Мастерской» мира
 * @returns заглушка API и шпион на создании записи
 */
function createApiStub(workshop: unknown[] = []): {
  api: VttgModuleApi;
  create: ReturnType<typeof vi.fn>;
} {
  const create = vi.fn(async (input: VttgItemCreateInput) => ({
    id: 'item_1',
    name: input.name,
    type: input.type,
  }));

  const api = {
    scene: { isGM: () => true, getLoggedUserId: () => 'user-7' },
    modals: { open: vi.fn(), close: vi.fn(), closeAll: vi.fn() },
    notifications: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() },
    settings: { get: vi.fn(), set: vi.fn() },
    extensions: { register: vi.fn(), unregister: vi.fn() },
    system: { getActiveSystemId: () => 'dnd5e-2024' },
    compendium: { getEntries: vi.fn(async () => COMPENDIUM) },
    items: { list: vi.fn(async () => workshop), create },
  } satisfies VttgModuleApi;

  return { api, create };
}

/**
 * Лист с тремя заклинаниями: книжное, копия с сайта и придуманное.
 *
 * @returns разобранный лист
 */
function sheetWithSpells(): ReturnType<typeof parseSheetText> {
  return parseSheetText(
    JSON.stringify({
      ...MINIMAL_SHEET,
      spells: [
        { url: 'eldritch-blast-phb', name: 'Мистический заряд', level: 0, prepared: false },
        { url: 'custom:aa', name: 'Порча', level: 1, prepared: true },
        {
          url: 'custom:bb',
          name: 'Песнь болота',
          level: 2,
          school: 'Иллюзия',
          range: '60 футов',
          description: ['Существо совершает спасбросок Мудрости.'],
        },
      ],
    }),
  );
}

describe('перенос заклинаний', () => {
  it('без компендиума книжное без файла не переносит, а свои заводит', async () => {
    const { api, create } = createApiStub();

    delete api.compendium;

    const result = await importSpells(api, sheetWithSpells());

    expect(isSpellTransferSupported(api)).toBe(false);
    expect(result.failed.map((failed) => failed.name)).toEqual(['Мистический заряд']);
    expect(result.failed[0]?.reason).toContain('скачайте JSON');
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('берёт из компендиума найденное и заводит в «Мастерской» только остальное', async () => {
    const { api, create } = createApiStub();

    const result = await importSpells(api, sheetWithSpells());

    expect(result.matchedCount).toBe(2);
    expect(result.createdInWorkshop).toEqual(['Песнь болота']);
    expect(result.failed).toEqual([]);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        name: 'Песнь болота',
        type: 'spell',
        spellData: expect.objectContaining({ level: 2, school: 'illusion', saveType: 'wisdom' }),
      }),
    );

    expect(result.spells.map((spell) => spell.name)).toEqual([
      'Мистический заряд',
      'Порча',
      'Песнь болота',
    ]);

    expect(new Set(result.spells.map((spell) => spell.id)).size).toBe(3);
  });

  it('не заводит повторно то, что уже лежит в «Мастерской»', async () => {
    const { api, create } = createApiStub([
      { type: 'spell', spellData: { type: 'spell', id: 'spell_old', name: 'Песнь болота', level: 2 } },
    ]);

    const result = await importSpells(api, sheetWithSpells());

    expect(create).not.toHaveBeenCalled();
    expect(result.matchedCount).toBe(3);
  });

  it('отказ сервера не срывает перенос остальных', async () => {
    const { api, create } = createApiStub();

    create.mockRejectedValue(new Error('Нет права создавать предметы'));

    const result = await importSpells(api, sheetWithSpells());

    expect(result.spells).toHaveLength(2);
    expect(result.failed).toEqual([
      { name: 'Песнь болота', reason: 'Нет права создавать предметы' },
    ]);
  });

  it('без «Мастерской» называет причину, а найденное переносит', async () => {
    const { api } = createApiStub();

    delete api.items;

    const result = await importSpells(api, sheetWithSpells());

    expect(result.matchedCount).toBe(2);
    expect(result.failed[0]?.reason).toContain('item-write');
  });
});

/** «Мистический заряд» из файла листа — целиком, как его кладёт экспорт сайта */
const EMBEDDED_ELDRITCH_BLAST = {
  id: 'eldritch-blast-phb',
  name: 'Мистический заряд',
  level: 0,
  school: 'evocation',
  castingTimeValue: 1,
  castingTimeUnit: 'action',
  range: 120,
  rangeUnit: 'ft',
  targetType: 'creature',
  deliveryType: 'ranged',
  saveType: 'none',
  damageParts: [{ formula: '1к10@dmg.force', target: 'selected' }],
  description: 'Луч потрескивающей энергии.',
  isSRD: true,
  type: 'spell',
};

/** «Порча» без подписки: только карточка */
const EMBEDDED_BANE_CARD = {
  id: 'bane-phb',
  name: 'Порча',
  level: 1,
  school: 'enchantment',
  description: 'До трёх существ совершают спасбросок Харизмы.',
  isSRD: false,
  automation: false,
};

/**
 * Лист, который несёт заклинания целиком (свежий экспорт сайта).
 *
 * @returns разобранный лист
 */
function sheetWithEmbeddedSpells(): ReturnType<typeof parseSheetText> {
  return parseSheetText(
    JSON.stringify({
      ...MINIMAL_SHEET,
      spells: [
        { url: 'eldritch-blast-phb', name: 'Мистический заряд', level: 0, prepared: false },
        { url: 'bane-phb', name: 'Порча', level: 1, prepared: true },
        { url: 'tasha-s-hideous-laughter-phb', name: 'Жуткий смех Таши', level: 1 },
      ],
      vttgSpells: [EMBEDDED_ELDRITCH_BLAST, EMBEDDED_BANE_CARD, { id: 'broken' }],
    }),
  );
}

describe('заклинания из файла листа', () => {
  it('ложатся на лист целиком, без компендиума', async () => {
    const { api } = createApiStub();
    const getEntries = vi.fn(async () => COMPENDIUM);

    api.compendium = { getEntries };

    const sheet = parseSheetText(
      JSON.stringify({
        ...MINIMAL_SHEET,
        spells: [{ url: 'eldritch-blast-phb', name: 'Мистический заряд', level: 0 }],
        vttgSpells: [EMBEDDED_ELDRITCH_BLAST],
      }),
    );

    const result = await importSpells(api, sheet);
    const [spell] = result.spells;

    expect(getEntries).not.toHaveBeenCalled();
    expect(result.fromFileCount).toBe(1);
    expect(spell?.damageParts).toEqual(EMBEDDED_ELDRITCH_BLAST.damageParts);
    expect(spell?.deliveryType).toBe('ranged');
    // Заговор книги — выучен, свой id на листе.
    expect(spell?.prepared).toBe(true);
    expect(spell?.id).not.toBe('eldritch-blast-phb');
  });

  it('карточка без механики получает «механики нет» и попадает в итог', async () => {
    const { api } = createApiStub();
    const result = await importSpells(api, sheetWithEmbeddedSpells());
    const bane = result.spells.find((spell) => spell.name === 'Порча');

    expect(bane).toEqual(
      expect.objectContaining({ targetType: 'none', deliveryType: 'none', saveType: 'none' }),
    );
    expect(bane).not.toHaveProperty('automation');
    expect(result.cardOnly).toEqual(['Порча']);
  });

  it('чего нет в файле, ищется в компендиуме — порядок листа сохраняется', async () => {
    const { api } = createApiStub();
    const result = await importSpells(api, sheetWithEmbeddedSpells());

    expect(result.fromFileCount).toBe(2);
    expect(result.matchedCount).toBe(1);
    expect(result.spells.map((spell) => spell.name)).toEqual([
      'Мистический заряд',
      'Порча',
      'Жуткий смех Таши',
    ]);
  });

  it('до импорта предупреждает о карточках без механики', () => {
    const warnings = collectWarnings(sheetWithEmbeddedSpells(), 'pending');

    expect(warnings).toContainEqual(
      expect.stringMatching(/^Заклинания без механики и эффектов \(1\).*Порча/),
    );
    expect(warnings).toContainEqual(expect.stringContaining('Заклинаний (1) нет в файле'));
  });

  it('без компендиума переносится всё, что есть в файле', async () => {
    const { api } = createApiStub();

    delete api.compendium;

    const result = await importSpells(api, sheetWithEmbeddedSpells());

    expect(result.fromFileCount).toBe(2);
    expect(result.failed.map((failed) => failed.name)).toEqual(['Жуткий смех Таши']);
  });
});

const warlock = loadLocalSheet('human-warlock.json');

describe.skipIf(!warlock.available)('лист колдуна', () => {
  it('находит копии с сайта в компендиуме по названию', async () => {
    const { api } = createApiStub();
    const result = await importSpells(api, parseSheetText(JSON.stringify(warlock.sheet)));
    const ids = result.spells.map((spell) => spell.name) ?? [];

    expect(ids).toContain('Порча');
    expect(ids).toContain('Жуткий смех Таши');
    expect(result.createdInWorkshop).not.toContain('Порча');
    expect(result.createdInWorkshop).not.toContain('Жуткий смех Таши');
  });
});

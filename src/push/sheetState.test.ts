import type { LinkedActor } from '@/link/sheetLink';
import type { SiteSheet } from '@/site/account';
import type { VttgAccountApi } from '@/types/vttg';

import { describe, expect, it, vi } from 'vitest';

import { buildSheetLink } from '@/link/sheetLink';
import { parseSheetText } from '@/sheet/parse';
import { createHostApi } from '@/testing/apiStub';

import { runPush } from './runPush';
import { buildStatePush } from './sheetState';

/** Лист колдуна-жреца с ресурсами, ячейками и костями хитов */
const SHEET = parseSheetText(
  JSON.stringify({
    name: 'Марта',
    abilities: {
      strength: 10,
      dexterity: 10,
      constitution: 14,
      intelligence: 10,
      wisdom: 16,
      charisma: 12,
    },
    health: { current: 45, max: 45, temporary: 0 },
    experience: { current: 23000 },
    inspiration: false,
    currency: { copper: 1, silver: 2, electrum: 0, gold: 30, platinum: 0 },
    spellSlots: [{ level: 1, used: 1, kind: 'standard' }],
    hitDice: [
      { die: 8, current: 5, max: 5 },
      { die: 10, current: 2, max: 2 },
    ],
    classResources: [
      { id: 'class:res:cleric:channel-divinity', name: 'Канал божественности', current: 2, max: 2 },
      { id: 'feat:res:feat:lucky-phb:luck-points', name: 'Удача', current: 3, max: 3 },
    ],
  }),
);

/** Состояние актёра после боя */
const ACTOR_SYSTEM = {
  hitPoints: { current: 28, max: 45, temp: 5 },
  experience: 23000,
  inspiration: true,
  currency: { cp: 1, sp: 2, ep: 0, gp: 12, pp: 1 },
  spellSlotsUsed: [2, 0, 0, 0, 0, 0, 0, 0, 0],
  pactSlotsUsed: 1,
  classes: [
    { classKey: 'cleric', level: 5, hitDie: 8, hitDiceUsed: 3 },
    { classKey: 'warlock', level: 2, hitDie: 10, hitDiceUsed: 0 },
  ],
  classCounters: [
    { counterKey: 'channel-divinity', classKey: 'cleric', current: 0, max: 2 },
    { counterKey: 'luck-points', classKey: 'cleric', current: 3, max: 3 },
  ],
};

describe('buildStatePush', () => {
  it('отправляет только изменившиеся поля и показывает «было → станет»', () => {
    const push = buildStatePush(SHEET, ACTOR_SYSTEM, 3, 'owner');

    expect(push.update).toEqual({
      version: 3,
      hitPoints: { current: 28, temporary: 5 },
      inspiration: true,
      currency: { copper: 1, silver: 2, electrum: 0, gold: 12, platinum: 1 },
      spellSlots: [
        { level: 1, used: 2, kind: 'standard' },
        { level: 1, used: 1, kind: 'pact' },
      ],
      hitDice: [{ die: 8, current: 2 }],
      classResources: [{ id: 'class:res:cleric:channel-divinity', current: 0 }],
    });

    expect(push.changes).toContainEqual({ label: 'Хиты', from: '45', to: '28' });
    expect(push.changes).toContainEqual({ label: 'Золото', from: '30', to: '12' });
    expect(push.changes).toContainEqual({ label: 'Кости хитов к8', from: '5', to: '2' });
    expect(push.changes).toContainEqual({ label: 'Канал божественности', from: '2', to: '0' });
    expect(push.changes.some((change) => change.label === 'Опыт')).toBe(false);
    expect(push.blocked).toEqual([]);
  });

  it('с присланного ссылкой листа уходят только хиты', () => {
    const push = buildStatePush(SHEET, ACTOR_SYSTEM, 3, 'shared');

    expect(push.update).toEqual({ version: 3, hitPoints: { current: 28, temporary: 5 } });
    expect(push.blocked).toContainEqual({ label: 'Золото', from: '30', to: '12' });
  });

  it('без изменений отправлять нечего', () => {
    const push = buildStatePush(
      SHEET,
      {
        hitPoints: { current: 45, temp: 0 },
        experience: 23000,
        inspiration: false,
        currency: { cp: 1, sp: 2, ep: 0, gp: 30, pp: 0 },
        spellSlotsUsed: [1],
        pactSlotsUsed: 0,
      },
      3,
      'owner',
    );

    expect(push.changes).toEqual([]);
    expect(push.update).toEqual({ version: 3 });
  });

  it('непонятное поле актёра не отправляется, остальное — да', () => {
    const push = buildStatePush(
      SHEET,
      { hitPoints: { current: 10 }, currency: { gp: 'много' } },
      3,
      'owner',
    );

    expect(push.update).toEqual({ version: 3, hitPoints: { current: 10, temporary: 0 } });
  });

  it('несколько счётчиков с одним ключом — ресурс не угадывается', () => {
    const push = buildStatePush(
      SHEET,
      {
        classCounters: [
          { counterKey: 'luck-points', current: 0 },
          { counterKey: 'luck-points', current: 1 },
        ],
      },
      3,
      'owner',
    );

    expect(push.update.classResources).toBeUndefined();
    expect(push.warnings[0]).toMatch(/Удача/);
  });
});

/** Лист, загруженный с сайта */
const LOADED: SiteSheet = {
  id: 'sheet-1',
  sheet: SHEET,
  automation: true,
  version: 3,
  updatedAt: null,
};

/**
 * Актёр с пометкой о листе.
 *
 * @param linkedVersion - версия листа, с которой актёра импортировали
 * @returns актёр с пометкой
 */
function linkedActor(linkedVersion: number): LinkedActor {
  return {
    actor: { id: 'actor-1', name: 'Марта', system: ACTOR_SYSTEM },
    link: buildSheetLink(
      { sheetId: 'sheet-1', version: linkedVersion, updatedAt: null, avatarUrl: null },
      {
        name: 'Марта',
        importFeatures: true,
        importInventory: true,
        importPersonality: true,
        importNotes: true,
        assignOwner: true,
        isPublic: false,
      },
      { features: [], equipment: [], spells: [], activeEffects: [] },
    ),
  };
}

/**
 * Секция аккаунта, которая принимает запись.
 *
 * @returns секция и шпион записи
 */
function accountWithWrite(): VttgAccountApi {
  return {
    getStatus: vi.fn(),
    listCharacterSheets: vi.fn(),
    getCharacterSheet: vi.fn(),
    requestLogin: vi.fn(),
    updateCharacterSheetState: vi.fn(async () => ({ version: 4, updatedAt: '2026-12-16T10:00:00Z' })),
  };
}

describe('runPush', () => {
  it('пишет на сайт и переносит актёра на новую версию листа', async () => {
    const api = createHostApi();
    const account = accountWithWrite();

    const result = await runPush(api, account, linkedActor(3), LOADED, 'owner');

    expect(result.version).toBe(4);
    expect(account.updateCharacterSheetState).toHaveBeenCalledWith(
      'sheet-1',
      expect.objectContaining({ version: 3, hitPoints: { current: 28, temporary: 5 } }),
    );
    expect(api.moduleData.set).toHaveBeenCalledWith(
      { kind: 'actor', id: 'actor-1' },
      'sheet',
      expect.objectContaining({ version: 4, updatedAt: '2026-12-16T10:00:00Z' }),
    );
  });

  it('отставший актёр остаётся отставшим: правки сайта ещё не в мире', async () => {
    const api = createHostApi();

    await runPush(api, accountWithWrite(), linkedActor(2), LOADED, 'owner');

    expect(api.moduleData.set).not.toHaveBeenCalled();
  });

  it('без метода записи в приложении — понятная ошибка', async () => {
    const account = { ...accountWithWrite(), updateCharacterSheetState: undefined };

    await expect(
      runPush(createHostApi(), account, linkedActor(3), LOADED, 'owner'),
    ).rejects.toThrow(/обновите приложение/);
  });
});

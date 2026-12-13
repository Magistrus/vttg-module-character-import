import type { VttgAccountApi, VttgModuleApi } from '@/types/vttg';

import { describe, expect, it, vi } from 'vitest';

import {
  describeSiteSheet,
  getAccountApi,
  listSiteSheets,
  loadSiteSheet,
  readAccountStatus,
} from './account';

/** Минимальный документ листа, который принимает схема */
const MINIMAL_SHEET = {
  name: 'Ариэль',
  abilities: {
    strength: 10,
    dexterity: 10,
    constitution: 10,
    intelligence: 10,
    wisdom: 10,
    charisma: 10,
  },
};

/** Лист в списке, как его отдаёт сайт */
const SUMMARY = {
  id: '6d1c3c2e-0000-4000-8000-000000000001',
  name: 'Ариэль',
  level: 5,
  species: 'Эльф',
  classes: [
    { name: 'Волшебник', subclass: 'Школа воплощения', level: 4 },
    { name: 'Жрец', subclass: null, level: 1 },
  ],
  avatarUrl: null,
  version: 4,
  updatedAt: '2026-12-01T10:00:00Z',
  access: 'owner' as const,
};

/**
 * Секция аккаунта с подменёнными ответами сайта.
 *
 * @param overrides - что подменить
 * @returns секция аккаунта
 */
function fakeAccount(overrides: Partial<VttgAccountApi> = {}): VttgAccountApi {
  return {
    getStatus: vi.fn(async () => ({ state: 'ready' as const, account: 'ariel' })),
    listCharacterSheets: vi.fn(async () => [SUMMARY]),
    getCharacterSheet: vi.fn(async () => ({})),
    requestLogin: vi.fn(),
    ...overrides,
  };
}

describe('листы с сайта', () => {
  it('секции аккаунта нет в старом приложении', () => {
    expect(getAccountApi({} as unknown as VttgModuleApi)).toBeNull();
  });

  it('сбой статуса — «не вошёл», а не поломка мастера', async () => {
    const account = fakeAccount({
      getStatus: vi.fn(async () => {
        throw new Error('сеть');
      }),
    });

    await expect(readAccountStatus(account)).resolves.toEqual({
      state: 'no-account',
      account: null,
    });
  });

  it('список пропускает записи, не похожие на лист', async () => {
    const account = fakeAccount({
      listCharacterSheets: vi.fn(async () => [SUMMARY, { id: 1 }, null]),
    });

    await expect(listSiteSheets(account)).resolves.toEqual([SUMMARY]);
  });

  it('в списке и присланные листы — с пометкой доступа', async () => {
    const shared = { ...SUMMARY, id: 'shared-1', access: 'shared' };
    const editable = { ...SUMMARY, id: 'editor-1', access: 'editor' };
    const account = fakeAccount({
      listCharacterSheets: vi.fn(async () => [SUMMARY, editable, shared]),
    });

    const sheets = await listSiteSheets(account);

    expect(sheets.map((sheet) => sheet.access)).toEqual(['owner', 'editor', 'shared']);
  });

  it('не список — ошибка', async () => {
    const account = fakeAccount({ listCharacterSheets: vi.fn(async () => ({})) });

    await expect(listSiteSheets(account)).rejects.toThrow('Сайт не отдал список листов');
  });

  it('лист приходит вместе с заклинаниями и предметами', async () => {
    const spell = { id: 'magic-missile-phb', name: 'Волшебная стрела', level: 1 };
    const item = { origin: 'item', url: 'dagger-phb', item: { id: 'dagger-phb' } };
    const account = fakeAccount({
      getCharacterSheet: vi.fn(async () => ({
        id: SUMMARY.id,
        name: 'Ариэль',
        version: 3,
        updatedAt: SUMMARY.updatedAt,
        automation: false,
        sheet: MINIMAL_SHEET,
        spells: [spell],
        items: [item],
      })),
    });

    const loaded = await loadSiteSheet(account, SUMMARY.id);

    expect(account.getCharacterSheet).toHaveBeenCalledWith(SUMMARY.id);
    expect(loaded.automation).toBe(false);
    expect(loaded.version).toBe(3);
    expect(loaded.sheet.name).toBe('Ариэль');
    expect(loaded.sheet.vttgSpells).toEqual([spell]);
    expect(loaded.sheet.vttgItems).toEqual([item]);
  });

  it('ответ не того вида — ошибка', async () => {
    const account = fakeAccount({ getCharacterSheet: vi.fn(async () => ({ id: 'x' })) });

    await expect(loadSiteSheet(account, 'x')).rejects.toThrow('в незнакомом виде');
  });

  it('подпись листа: уровень, вид, классы', () => {
    expect(describeSiteSheet(SUMMARY)).toBe(
      '5 ур., Эльф, Волшебник (Школа воплощения) 4 / Жрец 1',
    );
    expect(
      describeSiteSheet({ ...SUMMARY, level: null, species: null, classes: [] }),
    ).toBe('');
  });
});

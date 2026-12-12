import type { VttgModuleApi } from '@/types/vttg';

import { describe, expect, it, vi } from 'vitest';

import {
  buildSheetLink,
  findLinkedActors,
  isActorOutdated,
  mergeOwnedCollection,
  SHEET_LINK_FIELD,
  toAvatarSource,
} from './sheetLink';

/** Настройки импорта «перенести всё» */
const OPTIONS = {
  name: 'Ариэль',
  importFeatures: true,
  importInventory: true,
  importPersonality: true,
  importNotes: true,
  assignOwner: true,
  isPublic: false,
};

/** Пометка актёра, импортированного с листа версии 3 */
const LINK = buildSheetLink(
  { sheetId: 'sheet-1', version: 3, updatedAt: null, avatarUrl: null },
  OPTIONS,
  {
    features: [{ id: 'feature-1' }],
    equipment: [{ id: 'dagger-phb' }, { name: 'без id' }],
    spells: [],
    activeEffects: [],
  },
);

/**
 * Заглушка API с актёрами мира.
 *
 * @param actors - актёры мира
 * @param isGM - мастер ли пользователь
 * @returns заглушка
 */
function apiWithActors(actors: unknown[], isGM: boolean): VttgModuleApi {
  return {
    scene: {
      isGM: () => isGM,
      getLoggedUserId: () => 'user-7',
      getAllActors: () => actors,
    },
    modals: { open: vi.fn(), close: vi.fn(), closeAll: vi.fn() },
    notifications: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() },
    settings: { get: vi.fn(), set: vi.fn() },
    extensions: { register: vi.fn(), unregister: vi.fn() },
    system: { getActiveSystemId: () => 'dnd5e-2024' },
  };
}

describe('связь актёра с листом', () => {
  it('пометка помнит лист, настройки и id своих записей', () => {
    expect(LINK).toMatchObject({
      sheetId: 'sheet-1',
      version: 3,
      options: { importFeatures: true, isPublic: false },
      owned: { features: ['feature-1'], equipment: ['dagger-phb'] },
    });
    expect(LINK.options).not.toHaveProperty('name');
  });

  it('записи модуля заменяются, добавленные в VTTG остаются', () => {
    const merged = mergeOwnedCollection(
      [
        { id: 'dagger-phb', quantity: 1 },
        { id: 'loot-ring', name: 'Кольцо из подземелья' },
        { id: 'rope', name: 'Верёвка из VTTG' },
        { name: 'Без id' },
      ],
      ['dagger-phb', 'old-shield'],
      [{ id: 'dagger-phb', quantity: 2 }, { id: 'rope', name: 'Верёвка с сайта' }],
    );

    expect(merged).toEqual([
      { id: 'dagger-phb', quantity: 2 },
      { id: 'rope', name: 'Верёвка с сайта' },
      { id: 'loot-ring', name: 'Кольцо из подземелья' },
      { name: 'Без id' },
    ]);
  });

  it('встроенная картинка — отпечатком, ссылка — как есть', () => {
    const picture = `data:image/png;base64,${'A'.repeat(1000)}`;

    expect(toAvatarSource(picture)).toMatch(/^data:1022:[0-9a-f]{8}$/);
    expect(toAvatarSource(picture)).toBe(toAvatarSource(picture));
    expect(toAvatarSource(`${picture}B`)).not.toBe(toAvatarSource(picture));
    expect(toAvatarSource('https://img/a.webp')).toBe('https://img/a.webp');
    expect(toAvatarSource(null)).toBeNull();
  });

  it('находит актёров с пометкой, которых пользователь может править', () => {
    const actor = { id: 'a1', name: 'Ариэль', system: {}, [SHEET_LINK_FIELD]: LINK };
    const own = { ...actor, id: 'a2', ownerIds: ['user-7'] };
    const plain = { id: 'a3', name: 'Без пометки', system: {} };
    const broken = { ...actor, id: 'a4', [SHEET_LINK_FIELD]: { sheetId: 1 } };

    expect(findLinkedActors(apiWithActors([actor, own, plain, broken], true)).map(
      (entry) => entry.id,
    )).toEqual(['a1', 'a2']);
    expect(findLinkedActors(apiWithActors([actor, own], false)).map(
      (entry) => entry.id,
    )).toEqual(['a2']);
  });

  it('актёр отстал, если версия листа на сайте выше', () => {
    const actor = { id: 'a1', name: 'Ариэль', system: {}, [SHEET_LINK_FIELD]: LINK };

    expect(isActorOutdated(actor, 4)).toBe(true);
    expect(isActorOutdated(actor, 3)).toBe(false);
  });
});

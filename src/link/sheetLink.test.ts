import type { VttgModuleApi, VttgModuleDataTarget } from '@/types/vttg';

import { describe, expect, it } from 'vitest';

import { createHostApi } from '@/testing/apiStub';

import {
  buildSheetLink,
  findLinkedActors,
  isActorOutdated,
  mergeOwnedCollection,
  SHEET_LINK_KEY,
  toAvatarSource,
  toModuleDataField,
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
 * Заглушка API с актёрами мира и данными модуля на них.
 *
 * @param actors - актёры мира
 * @param links - пометки по id актёра
 * @param isGM - мастер ли пользователь
 * @returns заглушка
 */
function apiWithActors(
  actors: unknown[],
  links: Record<string, unknown>,
  isGM: boolean,
): VttgModuleApi {
  return createHostApi({
    scene: {
      isGM: () => isGM,
      getLoggedUserId: () => 'user-7',
      getAllActors: () => actors,
    },
    moduleData: {
      get: (target: VttgModuleDataTarget, key: string) =>
        key === SHEET_LINK_KEY ? links[target.id] : undefined,
      set: async () => true,
    },
  });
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
    const actor = { id: 'a1', name: 'Ариэль', system: {} };
    const own = { ...actor, id: 'a2', ownerIds: ['user-7'] };
    const plain = { ...actor, id: 'a3' };
    const broken = { ...actor, id: 'a4' };
    const links = { a1: LINK, a2: LINK, a4: { sheetId: 1 } };

    expect(
      findLinkedActors(apiWithActors([actor, own, plain, broken], links, true)).map(
        (linked) => linked.actor.id,
      ),
    ).toEqual(['a1', 'a2']);
    expect(
      findLinkedActors(apiWithActors([actor, own], links, false)).map(
        (linked) => linked.actor.id,
      ),
    ).toEqual(['a2']);
  });

  it('новый актёр приходит в мир сразу с пометкой', () => {
    expect(toModuleDataField('character-import', LINK)).toEqual({
      moduleData: { 'character-import': { sheet: LINK } },
    });
  });

  it('актёр отстал, если версия листа на сайте выше', () => {
    const linked = { actor: { id: 'a1', name: 'Ариэль', system: {} }, link: LINK };

    expect(isActorOutdated(linked, 4)).toBe(true);
    expect(isActorOutdated(linked, 3)).toBe(false);
  });
});

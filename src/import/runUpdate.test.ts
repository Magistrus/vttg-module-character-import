import type { LinkedActor } from '@/link/sheetLink';
import type { VttgModuleApi } from '@/types/vttg';

import { describe, expect, it, vi } from 'vitest';

import { buildActorDraft } from '@/convert/actor';
import { buildSheetLink, toNotesSource } from '@/link/sheetLink';
import { parseSheetText } from '@/sheet/parse';
import { createHostApi } from '@/testing/apiStub';

import { runUpdate } from './runUpdate';

/** Настройки, с которыми актёра импортировали */
const OPTIONS = {
  name: 'Ариэль',
  importFeatures: true,
  importInventory: true,
  importPersonality: true,
  importNotes: true,
  assignOwner: true,
  isPublic: false,
};

/**
 * Лист с хитами и предметами.
 *
 * @param maxHitPoints - максимум хитов
 * @param inventory - инвентарь
 * @returns разобранный лист
 */
function sheetWith(maxHitPoints: number, inventory: unknown[]) {
  return parseSheetText(
    JSON.stringify({
      name: 'Ариэль',
      abilities: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 10,
        wisdom: 10,
        charisma: 10,
      },
      health: { current: maxHitPoints, max: maxHitPoints, temporary: 0 },
      avatarUrl: 'https://img/a.webp',
      inventory,
    }),
  );
}

/** Лист при импорте */
const OLD_SHEET = sheetWith(20, [{ url: 'custom:1', name: 'Мешок', category: 'ITEM' }]);

/** Лист после правок на сайте */
const NEW_SHEET = sheetWith(30, [
  { url: 'custom:1', name: 'Мешок', category: 'ITEM', quantity: 2 },
  { url: 'custom:2', name: 'Фонарь', category: 'ITEM' },
]);

/**
 * Актёр в мире, импортированный со старого листа и поживший в VTTG.
 *
 * @returns актёр с пометкой
 */
function worldActor(): LinkedActor {
  const { actor } = buildActorDraft(OLD_SHEET, OPTIONS, { avatar: '/avatars/a.webp' });
  const link = buildSheetLink(
    { sheetId: 'sheet-1', version: 3, updatedAt: null, avatarUrl: OLD_SHEET.avatarUrl },
    OPTIONS,
    actor,
  );

  return {
    actor: {
      ...actor,
      id: 'actor-1',
      name: 'Ариэль из мира',
      ownerIds: ['user-7'],
      token: { ...actor.token, scale: 2 },
      system: { ...actor.system, hitPoints: { current: 7, max: 20, temp: 3 } },
      equipment: [...actor.equipment, { id: 'loot-ring', name: 'Кольцо' }],
      notes: 'Заметки мастера',
    },
    link,
  };
}

/**
 * Заглушка API: запоминает, что модуль отправил на правку.
 *
 * @returns заглушка и шпион на правке
 */
function createApiStub(): {
  api: VttgModuleApi;
  update: ReturnType<typeof vi.fn>;
  setData: ReturnType<typeof vi.fn>;
} {
  const update = vi.fn();
  const setData = vi.fn(async () => true);

  return {
    update,
    setData,
    api: createHostApi({
      actors: { create: vi.fn(), update },
      moduleData: { get: vi.fn(), set: setData },
    }),
  };
}

/** Лист на сайте после правок */
const SOURCE = {
  sheetId: 'sheet-1',
  version: 4,
  updatedAt: '2026-12-02T10:00:00Z',
  avatarUrl: NEW_SHEET.avatarUrl,
};

describe('обновление актёра с листа', () => {
  it('заменяет своё, оставляет добавленное в VTTG и настройки мира', async () => {
    const { api, update, setData } = createApiStub();

    const result = await runUpdate(api, worldActor(), NEW_SHEET, SOURCE, {
      keepHitPoints: true,
    });

    expect(update).toHaveBeenCalledTimes(1);

    const [actorId, patch] = update.mock.calls[0] as [string, Record<string, unknown>];

    expect(actorId).toBe('actor-1');
    expect(patch).not.toHaveProperty('name');
    expect(patch).not.toHaveProperty('ownerIds');
    expect(patch).not.toHaveProperty('notes');
    expect(patch.avatar).toBe('/avatars/a.webp');
    expect(patch.token).toMatchObject({ scale: 2, imageUrl: '/avatars/a.webp' });
    expect(patch.system).toMatchObject({ hitPoints: { current: 7, max: 30, temp: 3 } });
    expect(patch.equipment).toEqual([
      expect.objectContaining({ name: 'Мешок', quantity: 2 }),
      expect.objectContaining({ name: 'Фонарь' }),
      { id: 'loot-ring', name: 'Кольцо' },
    ]);
    expect(patch).not.toHaveProperty('moduleData');
    expect(setData).toHaveBeenCalledWith(
      { kind: 'actor', id: 'actor-1' },
      'sheet',
      expect.objectContaining({ sheetId: 'sheet-1', version: 4 }),
    );
    expect(result).toMatchObject({ actorName: 'Ариэль из мира', itemCount: 2 });
  });

  it('хиты с сайта, если не оставлять хиты из VTTG', async () => {
    const { api, update } = createApiStub();

    await runUpdate(api, worldActor(), NEW_SHEET, SOURCE, { keepHitPoints: false });

    const [, patch] = update.mock.calls[0] as [string, Record<string, unknown>];

    expect(patch.system).toMatchObject({ hitPoints: { current: 30, max: 30, temp: 0 } });
  });

  it('поля системы, которых нет в сборке с листа, остаются как в мире', async () => {
    const { api, update } = createApiStub();
    const linked = worldActor();

    linked.actor.system = { ...linked.actor.system, worldOnlyField: 'из VTTG' };

    await runUpdate(api, linked, NEW_SHEET, SOURCE, { keepHitPoints: true });

    const [, patch] = update.mock.calls[0] as [string, Record<string, unknown>];

    expect(patch.system).toMatchObject({ worldOnlyField: 'из VTTG' });
  });

  it('заметки, не тронутые в VTTG, заменяет заметками с листа', async () => {
    const { api, update, setData } = createApiStub();
    const linked = worldActor();

    linked.actor.notes = '## Старая\n\nс листа';
    linked.link.notesSource = toNotesSource(linked.actor.notes);

    await runUpdate(api, linked, NEW_SHEET, SOURCE, { keepHitPoints: true });

    const [, patch] = update.mock.calls[0] as [string, Record<string, unknown>];
    const [, , newLink] = setData.mock.calls[0] as [unknown, string, { notesSource: string }];

    expect(patch).toHaveProperty('notes');
    expect(newLink.notesSource).toBe(toNotesSource(String(patch.notes)));
  });

  it('заметки, изменённые в VTTG, оставляет и предупреждает', async () => {
    const { api, update, setData } = createApiStub();
    const linked = worldActor();

    linked.link.notesSource = toNotesSource('## Старая\n\nс листа');
    linked.actor.notes = '## Старая\n\nс листа\n\nДописано мастером';

    const result = await runUpdate(api, linked, NEW_SHEET, SOURCE, { keepHitPoints: true });

    const [, patch] = update.mock.calls[0] as [string, Record<string, unknown>];
    const [, , newLink] = setData.mock.calls[0] as [unknown, string, { notesSource: string }];

    expect(patch).not.toHaveProperty('notes');
    expect(patch).not.toHaveProperty('description');
    expect(newLink.notesSource).toBe(linked.link.notesSource);
    expect(result.warnings).toContain(
      'Заметки актёра изменены в VTTG — оставлены как есть, заметки с листа не перенесены.',
    );
  });

  it('не скрывает отказ записи пометки', async () => {
    const { api, setData } = createApiStub();

    setData.mockRejectedValueOnce(new Error('Недостаточно прав'));

    await expect(
      runUpdate(api, worldActor(), NEW_SHEET, SOURCE, { keepHitPoints: true }),
    ).rejects.toThrowError(/Недостаточно прав/);
  });

  it('объясняет, что приложение старое', async () => {
    const { api } = createApiStub();

    delete api.actors;

    await expect(
      runUpdate(api, worldActor(), NEW_SHEET, SOURCE, { keepHitPoints: true }),
    ).rejects.toThrowError(/нет секции «api\.actors»/);
  });
});

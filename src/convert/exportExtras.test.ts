import type { ImportOptions } from './actor';

import { describe, expect, it } from 'vitest';

import { parseSheetText } from '@/sheet/parse';

import { buildActorDraft, buildNotes, collectWarnings } from './actor';
import { buildInventoryItem } from './inventory';

/**
 * Что экспорт сайта отдаёт сверх прежнего и что теперь доезжает до актёра:
 * встроенная картинка, эффекты самих предметов и заметки листа. Тесты
 * синтетические — работают и без локальных листов.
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

/** Встроенная картинка, как её кладёт экспорт сайта */
const DATA_URL_AVATAR = 'data:image/webp;base64,UklGRg==';

/**
 * Разбирает лист из минимального с добавками.
 *
 * @param extra - поля листа поверх минимального
 * @returns разобранный лист
 */
function parseWith(extra: Record<string, unknown>): ReturnType<typeof parseSheetText> {
  return parseSheetText(JSON.stringify({ ...MINIMAL_SHEET, ...extra }));
}

describe('встроенная картинка', () => {
  it('без итога переноса не попадает в актёра и токен', () => {
    const sheet = parseWith({ avatarUrl: DATA_URL_AVATAR });
    const { actor } = buildActorDraft(sheet, fullOptions);

    expect(actor.avatar).toBeUndefined();
    expect(actor.token?.imageUrl).toBeUndefined();
  });

  it('путь файла мира из переноса идёт и в аватар, и в токен', () => {
    const sheet = parseWith({ avatarUrl: DATA_URL_AVATAR });
    const { actor } = buildActorDraft(sheet, fullOptions, {
      avatar: 'avatars/test.webp',
    });

    expect(actor.avatar).toBe('avatars/test.webp');
    expect(actor.token?.imageUrl).toBe('avatars/test.webp');
  });
});

describe('эффекты самого предмета', () => {
  /** Плащ защиты: эффект на носителя */
  const cloak = {
    url: 'item:cloak-of-protection-dmg',
    name: 'Плащ защиты',
    activeEffects: [
      {
        id: 'cloak',
        name: 'Плащ защиты',
        changes: [
          { key: 'armorClass', mode: 'add', value: 1, priority: 20 },
          { key: 'save.strength', mode: 'add', value: '1' },
        ],
      },
    ],
  };

  it('переносятся на предмет и включаются носителю при экипировке', () => {
    const sheet = parseWith({ inventory: [cloak] });
    const [item] = sheet.inventory ?? [];
    const built = item ? buildInventoryItem(item, 0) : null;
    const [effect] = built?.activeEffects ?? [];

    expect(effect?.transfer).toBe(true);
    expect(effect?.originId).toBe('item:cloak-of-protection-dmg');
    expect(effect?.changes.map((change) => change.key)).toEqual([
      'armorClass',
      'save.strength',
    ]);
    expect(effect?.changes[0]?.value).toBe('1');
  });

  it('бонусы, выведенные сайтом из тех же эффектов, не задваиваются', () => {
    const sheet = parseWith({
      inventory: [
        { ...cloak, bonuses: [{ kind: 'armorClass', value: 1, mode: 'add' }] },
      ],
    });
    const [item] = sheet.inventory ?? [];
    const effects = (item ? buildInventoryItem(item, 0) : null)?.activeEffects ?? [];

    expect(effects).toHaveLength(1);
    expect(effects[0]?.id).toBe('item:cloak-of-protection-dmg-effect-cloak');
  });

  it('эффект «на цель» остаётся у предмета, а не теряется', () => {
    const sheet = parseWith({
      inventory: [
        {
          name: 'Отравленный кинжал',
          weapon: { damage: { diceCount: 1, diceFaces: 4, type: 'piercing' } },
          activeEffects: [
            {
              name: 'Отравление',
              effectTarget: 'target',
              conditionKey: 'poisoned',
              duration: { type: 'rounds', value: 1 },
            },
          ],
        },
      ],
    });
    const [item] = sheet.inventory ?? [];
    const [effect] = (item ? buildInventoryItem(item, 0) : null)?.activeEffects ?? [];

    expect(effect?.effectTarget).toBe('target');
    expect(effect?.transfer).toBe(false);
    expect(effect?.conditionKey).toBe('poisoned');
    expect(effect?.duration).toEqual({ type: 'rounds', value: 1 });
  });

  it('называет в предупреждениях то, чего система не знает', () => {
    const sheet = parseWith({
      inventory: [
        {
          name: 'Шлем',
          activeEffects: [
            { name: 'Чутьё', changes: [{ key: 'sense.tremorsense', value: 10 }] },
          ],
        },
      ],
    });

    expect(collectWarnings(sheet, 'pending')).toContain(
      '«Чутьё» (Шлем): система не знает sense.tremorsense — эффект не перенесён.',
    );
  });
});

describe('заметки листа', () => {
  const notes = [
    { id: '1', title: 'Долги', content: 'Должен {@b 50 зм} гному' },
    { id: '2', title: '', content: 'Без заголовка' },
    { id: '3', title: 'Пустая', content: '' },
  ];

  it('собираются разделами, пустые пропускаются', () => {
    const markdown = buildNotes(parseWith({ notes }));

    expect(markdown).toContain('### Долги');
    expect(markdown).toContain('### Заметка\n\nБез заголовка');
    expect(markdown).not.toContain('Пустая');
  });

  it('уходят в описание актёра под своим заголовком', () => {
    const { actor } = buildActorDraft(parseWith({ notes }), fullOptions);

    expect(actor.description).toContain('## Заметки');
  });

  it('не переносятся, если галочка снята', () => {
    const { actor } = buildActorDraft(parseWith({ notes }), {
      ...fullOptions,
      importNotes: false,
    });

    expect(actor.description).toBeUndefined();
  });
});

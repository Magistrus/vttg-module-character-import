import { describe, expect, it } from 'vitest';

import { parseSheetText } from '@/sheet/parse';

import { buildActorEffects } from './effects';

/** Лист с эффектами умений — формы взяты из экспорта жреца TTG Club */
const sheet = parseSheetText(
  JSON.stringify({
    name: 'Жрец',
    abilities: {
      strength: 10,
      dexterity: 10,
      constitution: 11,
      intelligence: 11,
      wisdom: 11,
      charisma: 10,
    },
    features: [
      {
        id: 'class:cleric-phb:ulucsenie-harakteristik:4',
        name: 'Улучшение характеристик',
        activeEffects: [
          {
            id: 'asi-4',
            name: 'Улучшение характеристик (Мдр, 4 ур.)',
            icon: 'tabler:trending-up',
            disabled: false,
            origin: 'feature',
            transfer: false,
            duration: { type: 'permanent' },
            changes: [
              { key: 'ability.wisdom', mode: 'add', value: '2', priority: 20 },
            ],
            flags: [],
            effectTarget: 'self',
          },
        ],
      },
      {
        id: 'species:Тёмное зрение',
        name: 'Наследие фей',
        activeEffects: [
          {
            id: 'fey-ancestry',
            name: 'Наследие фей',
            description: 'Преимущество на спасброски против состояния Очарованный.',
            disabled: false,
            origin: 'feature',
            duration: { type: 'permanent' },
            changes: [],
            flags: ['save.advantage.vsCharmed', 'save.advantage.wisdom'],
          },
        ],
      },
      {
        id: 'species:Знание камня',
        name: 'Знание камня',
        activeEffects: [
          {
            id: 'stonecunning',
            name: 'Знание камня',
            disabled: true,
            origin: 'feature',
            duration: { type: 'minutes', value: 10 },
            changes: [
              { key: 'sense.tremorsense', mode: 'upgrade', value: '60', priority: 20 },
            ],
            flags: [],
            activation: { mode: 'use', counter: 'stonecunning' },
          },
        ],
      },
      {
        id: 'class:cleric-phb:bozhestvennyj-kanal',
        name: 'Божественный канал',
        activeEffects: [
          {
            id: 'turn-undead',
            name: 'Изгнание нежити',
            disabled: true,
            origin: 'feature',
            duration: { type: 'minutes', value: 1 },
            changes: [],
            flags: ['attack.disadvantage'],
            effectTarget: 'target',
            conditionKey: 'frightened',
          },
        ],
      },
    ],
    activeEffects: [
      {
        name: 'Благословение',
        origin: 'spell',
        duration: { type: 'rounds', value: 10 },
        changes: [{ key: 'attack.melee', mode: 'add', value: '1к4' }],
      },
    ],
  }),
);

describe('перенос эффектов', () => {
  const { effects, warnings } = buildActorEffects(sheet, true);

  it('эффект «на себя» ложится на актёра со ссылкой на умение', () => {
    expect(effects[0]).toEqual({
      id: 'asi-4',
      name: 'Улучшение характеристик (Мдр, 4 ур.)',
      description: '',
      icon: 'tabler:trending-up',
      disabled: false,
      origin: 'feature',
      originId: 'class:cleric-phb:ulucsenie-harakteristik:4',
      transfer: false,
      duration: { type: 'permanent' },
      changes: [{ key: 'ability.wisdom', mode: 'add', value: '2', priority: 20 }],
      flags: [],
    });
  });

  it('незнакомый флаг отбрасывается, знакомые остаются', () => {
    const fey = effects.find((effect) => effect.id === 'fey-ancestry');

    expect(fey?.flags).toEqual(['save.advantage.wisdom']);
    expect(warnings).toContain(
      '«Наследие фей»: перенесён без save.advantage.vsCharmed — этого система не знает.',
    );
  });

  it('эффект без понятных системе изменений переносится с действием, без незнакомого', () => {
    const stonecunning = effects.find((effect) => effect.id === 'stonecunning');

    expect(stonecunning).toMatchObject({
      changes: [],
      activation: { mode: 'use', counter: 'stonecunning' },
      duration: { type: 'minutes', value: 10 },
    });
    expect(warnings).toContain(
      '«Знание камня»: перенесён без sense.tremorsense — этого система не знает.',
    );
  });

  it('эффект на цель ложится на актёра: цель система выберет при применении', () => {
    const turnUndead = effects.find((effect) => effect.id === 'turn-undead');

    expect(turnUndead).toMatchObject({
      effectTarget: 'target',
      conditionKey: 'frightened',
      flags: ['attack.disadvantage'],
      originId: 'class:cleric-phb:bozhestvennyj-kanal',
    });
  });

  it('эффект самого персонажа переносится без ссылки на умение', () => {
    expect(effects.at(-1)).toEqual({
      id: 'sheet-effect-5',
      name: 'Благословение',
      description: '',
      disabled: false,
      origin: 'spell',
      transfer: false,
      duration: { type: 'rounds', value: 10 },
      changes: [{ key: 'attack.melee', mode: 'add', value: '1к4', priority: 20 }],
      flags: [],
    });
  });

  it('без переноса умений эффект на них не ссылается', () => {
    const unlinked = buildActorEffects(sheet, false).effects;

    expect(unlinked.every((effect) => effect.originId === undefined)).toBe(true);
  });
});

describe('поля применения эффекта сайта', () => {
  /** Эффекты «Откровения небес» аасимара — формы из экспорта листа TTG Club */
  const aasimar = parseSheetText(
    JSON.stringify({
      name: 'Марта',
      abilities: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 10,
        wisdom: 10,
        charisma: 10,
      },
      features: [
        {
          id: 'species:Откровение небес',
          name: 'Откровение небес',
          activeEffects: [
            {
              id: 'effect-aasimar-phb-inner-radiance',
              name: 'Сияющая душа',
              description: 'Яркий свет 10 фт.',
              disabled: true,
              origin: 'feature',
              transfer: false,
              duration: { type: 'minutes', value: 1 },
              changes: [],
              flags: [],
              effectTarget: 'self',
              variant: { group: 'celestial-revelation' },
              activation: { mode: 'use', counter: 'celestial-revelation' },
              light: { bright: 2, dim: 4 },
              sourceActorId: 'чужой-актёр',
            },
            {
              id: 'effect-aasimar-phb-celestial-revelation-damage-radiant',
              name: 'Откровение небес: урон (излучение)',
              disabled: true,
              origin: 'feature',
              duration: { type: 'instant' },
              changes: [],
              flags: [],
              effectTarget: 'target',
              damageParts: [{ formula: '@prof', type: 'radiant' }],
              triggers: [{ event: 'hit' }],
            },
          ],
        },
      ],
    }),
  );

  const { effects, warnings } = buildActorEffects(aasimar, true);

  it('эффект из одного описания переносится с вариантом, действием и светом', () => {
    expect(effects[0]).toMatchObject({
      id: 'effect-aasimar-phb-inner-radiance',
      changes: [],
      variant: { group: 'celestial-revelation' },
      activation: { mode: 'use', counter: 'celestial-revelation' },
      light: { bright: 2, dim: 4 },
    });
    expect(effects[0]).not.toHaveProperty('effectTarget');
  });

  it('поля состояния наложенного эффекта не переносятся', () => {
    expect(effects[0]).not.toHaveProperty('sourceActorId');
  });

  it('урон «на цель» переносится с формулой и триггером', () => {
    expect(effects[1]).toMatchObject({
      effectTarget: 'target',
      damageParts: [{ formula: '@prof', type: 'radiant' }],
      triggers: [{ event: 'hit' }],
    });
    expect(warnings).toEqual([]);
  });
});

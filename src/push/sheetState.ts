/**
 * Обратная отправка: состояние персонажа из VTTG → лист TTG Club.
 *
 * Отправляется только состояние — хиты, опыт, вдохновение, монеты, потраченные
 * ячейки, кости хитов и заряды ресурсов. Состав персонажа (предметы,
 * заклинания, черты, уровни) обратно не идёт: на листе это ссылки на каталог,
 * в VTTG — записи системы, и однозначно сопоставить их нельзя.
 *
 * Здесь же — сравнение: что на сайте сейчас и что станет. Пользователь видит
 * его до отправки, а запрос несёт только изменившиеся поля.
 *
 * @module push/sheetState
 */

import type { SiteSheetAccess } from '@/site/account';
import type { CharacterSheet } from '@/sheet/schema';
import type { SheetCurrencyUpdate, SheetStateUpdate } from '@/types/vttg';

import { z } from 'zod';

import { resolveCounterKey } from '@/convert/counters';
import { buildUsedSpellSlots } from '@/convert/slots';

/** Одна строка сравнения «на сайте → станет» */
export interface StateChange {
  /** Что меняется */
  label: string;
  /** Значение на сайте */
  from: string;
  /** Значение из VTTG */
  to: string;
}

/** Что отправить на сайт */
export interface StatePush {
  /** Тело запроса: только изменившиеся поля */
  update: SheetStateUpdate;
  /** Изменения, которые уйдут на сайт */
  changes: StateChange[];
  /** Изменения, которые отправить нельзя: лист прислан ссылкой, можно только хиты */
  blocked: StateChange[];
  /** Что не удалось сопоставить */
  warnings: string[];
}

/** Ответ сайта на запись */
const pushResponseSchema = z.object({
  version: z.number(),
  updatedAt: z.string().nullable(),
});

/** Версия листа после записи */
export type PushResponse = z.infer<typeof pushResponseSchema>;

/** Неотрицательное целое из данных актёра */
const countSchema = z.number().int().min(0);

/**
 * Состояние актёра, которое модуль отправляет. Данные мира — внешние: всё
 * проверяется, непонятное поле просто не отправляется.
 */
const actorStateSchema = z
  .object({
    hitPoints: z
      .object({ current: countSchema, temp: countSchema.optional() })
      .passthrough()
      .optional()
      .catch(undefined),
    experience: countSchema.optional().catch(undefined),
    inspiration: z.boolean().optional().catch(undefined),
    currency: z
      .object({
        cp: countSchema,
        sp: countSchema,
        ep: countSchema,
        gp: countSchema,
        pp: countSchema,
      })
      .passthrough()
      .optional()
      .catch(undefined),
    spellSlotsUsed: z.array(countSchema).optional().catch(undefined),
    pactSlotsUsed: countSchema.optional().catch(undefined),
    classes: z
      .array(
        z
          .object({
            classKey: z.string(),
            level: countSchema,
            hitDie: countSchema,
            hitDiceUsed: countSchema,
          })
          .passthrough(),
      )
      .optional()
      .catch(undefined),
    classCounters: z
      .array(
        z.object({ counterKey: z.string(), current: countSchema }).passthrough(),
      )
      .optional()
      .catch(undefined),
  })
  .passthrough();

/** Состояние актёра после проверки */
type ActorState = z.infer<typeof actorStateSchema>;

/** Названия монет в строках сравнения */
const COIN_LABELS: Readonly<Record<keyof SheetCurrencyUpdate, string>> = {
  copper: 'Медь',
  silver: 'Серебро',
  electrum: 'Электрум',
  gold: 'Золото',
  platinum: 'Платина',
};

/** Количество кругов заклинаний */
const SPELL_LEVELS = 9;

/** Признак класса колдуна в ключе класса системы */
const WARLOCK_CLASS_MARK = 'warlock';

/**
 * Круг ячеек магии договора по уровню колдуна (D&D 5e 2024): 1–2 — 1-й,
 * 3–4 — 2-й, 5–6 — 3-й, 7–8 — 4-й, с 9-го — 5-й.
 */
const PACT_SLOT_LEVEL_BY_WARLOCK_LEVEL = [1, 1, 2, 2, 3, 3, 4, 4, 5] as const;

/** Порядок монет в строках сравнения */
const COIN_ORDER: ReadonlyArray<keyof SheetCurrencyUpdate> = [
  'platinum',
  'gold',
  'electrum',
  'silver',
  'copper',
];

/**
 * Подпись вдохновения.
 *
 * @param inspiration - есть ли вдохновение
 * @returns «есть» или «нет»
 */
function describeInspiration(inspiration: boolean): string {
  return inspiration ? 'есть' : 'нет';
}

/** Пустое сравнение одного поля */
interface FieldPush {
  /** Часть тела запроса */
  update: Partial<SheetStateUpdate>;
  /** Строки сравнения */
  changes: StateChange[];
  /** Что не удалось сопоставить */
  warnings: string[];
}

/** Поле без изменений */
const NO_CHANGES: FieldPush = { update: {}, changes: [], warnings: [] };

/**
 * Хиты: текущие и временные.
 *
 * @param sheet - лист с сайта
 * @param state - состояние актёра
 * @returns изменения хитов
 */
function compareHitPoints(sheet: CharacterSheet, state: ActorState): FieldPush {
  if (!state.hitPoints) {
    return NO_CHANGES;
  }

  const siteCurrent = sheet.health?.current ?? sheet.health?.max ?? 0;
  const siteTemporary = sheet.health?.temporary ?? 0;
  const current = state.hitPoints.current;
  const temporary = state.hitPoints.temp ?? 0;

  if (current === siteCurrent && temporary === siteTemporary) {
    return NO_CHANGES;
  }

  return {
    update: { hitPoints: { current, temporary } },
    changes: [
      ...(current === siteCurrent
        ? []
        : [{ label: 'Хиты', from: String(siteCurrent), to: String(current) }]),
      ...(temporary === siteTemporary
        ? []
        : [{ label: 'Временные хиты', from: String(siteTemporary), to: String(temporary) }]),
    ],
    warnings: [],
  };
}

/**
 * Опыт и вдохновение.
 *
 * @param sheet - лист с сайта
 * @param state - состояние актёра
 * @returns изменения опыта и вдохновения
 */
function compareProgress(sheet: CharacterSheet, state: ActorState): FieldPush {
  const siteExperience = sheet.experience?.current ?? 0;
  const siteInspiration = sheet.inspiration ?? false;
  const update: Partial<SheetStateUpdate> = {};
  const changes: StateChange[] = [];

  if (state.experience !== undefined && state.experience !== siteExperience) {
    update.experience = state.experience;
    changes.push({ label: 'Опыт', from: String(siteExperience), to: String(state.experience) });
  }

  if (state.inspiration !== undefined && state.inspiration !== siteInspiration) {
    update.inspiration = state.inspiration;
    changes.push({
      label: 'Вдохновение',
      from: describeInspiration(siteInspiration),
      to: describeInspiration(state.inspiration),
    });
  }

  return { update, changes, warnings: [] };
}

/**
 * Монеты пяти видов.
 *
 * @param sheet - лист с сайта
 * @param state - состояние актёра
 * @returns изменения монет
 */
function compareCurrency(sheet: CharacterSheet, state: ActorState): FieldPush {
  const coins = state.currency;

  if (!coins) {
    return NO_CHANGES;
  }

  const next: SheetCurrencyUpdate = {
    copper: coins.cp,
    silver: coins.sp,
    electrum: coins.ep,
    gold: coins.gp,
    platinum: coins.pp,
  };

  const changes = COIN_ORDER.flatMap((coin) => {
    const siteAmount = sheet.currency?.[coin] ?? 0;

    return siteAmount === next[coin]
      ? []
      : [{ label: COIN_LABELS[coin], from: String(siteAmount), to: String(next[coin]) }];
  });

  return changes.length > 0 ? { update: { currency: next }, changes, warnings: [] } : NO_CHANGES;
}

/**
 * Круг ячеек договора: с листа, а если на листе их нет — по уровню колдуна.
 *
 * @param sheet - лист с сайта
 * @param state - состояние актёра
 * @returns круг ячеек договора или null, если колдуна нет
 */
function resolvePactSlotLevel(sheet: CharacterSheet, state: ActorState): number | null {
  const sitePact = (sheet.spellSlots ?? []).find(
    (entry): entry is { level: number; kind: string } =>
      typeof entry === 'object'
      && entry !== null
      && 'kind' in entry
      && entry.kind === 'pact'
      && 'level' in entry
      && typeof entry.level === 'number',
  );

  if (sitePact) {
    return sitePact.level;
  }

  const warlockLevel = (state.classes ?? [])
    .filter((entry) => entry.classKey.includes(WARLOCK_CLASS_MARK))
    .reduce((total, entry) => total + entry.level, 0);

  if (warlockLevel === 0) {
    return null;
  }

  return PACT_SLOT_LEVEL_BY_WARLOCK_LEVEL[
    Math.min(warlockLevel, PACT_SLOT_LEVEL_BY_WARLOCK_LEVEL.length) - 1
  ] ?? null;
}

/**
 * Потраченные ячейки заклинаний. Меняются — уходит весь список: сайт заменяет
 * его целиком.
 *
 * @param sheet - лист с сайта
 * @param state - состояние актёра
 * @returns изменения ячеек
 */
function compareSpellSlots(sheet: CharacterSheet, state: ActorState): FieldPush {
  if (!state.spellSlotsUsed && state.pactSlotsUsed === undefined) {
    return NO_CHANGES;
  }

  const site = buildUsedSpellSlots(sheet);
  const used = Array.from({ length: SPELL_LEVELS }, (_, index) => state.spellSlotsUsed?.[index] ?? 0);
  const pactUsed = state.pactSlotsUsed ?? 0;

  const changes: StateChange[] = used.flatMap((count, index) => {
    const siteCount = site.spellSlotsUsed[index] ?? 0;

    return count === siteCount
      ? []
      : [{ label: `Потрачено ячеек ${index + 1} круга`, from: String(siteCount), to: String(count) }];
  });

  if (pactUsed !== site.pactSlotsUsed) {
    changes.push({
      label: 'Потрачено ячеек договора',
      from: String(site.pactSlotsUsed),
      to: String(pactUsed),
    });
  }

  if (changes.length === 0) {
    return NO_CHANGES;
  }

  const slots: NonNullable<SheetStateUpdate['spellSlots']> = used.flatMap((count, index) =>
    count > 0 ? [{ level: index + 1, used: count, kind: 'standard' as const }] : [],
  );
  const warnings: string[] = [];

  if (pactUsed > 0) {
    const pactLevel = resolvePactSlotLevel(sheet, state);

    if (pactLevel === null) {
      warnings.push('Ячейки договора не отправятся: на листе не найден их круг.');
    } else {
      slots.push({ level: pactLevel, used: pactUsed, kind: 'pact' });
    }
  }

  return { update: { spellSlots: slots }, changes, warnings };
}

/**
 * Оставшиеся кости хитов. В VTTG потраченные кости хранятся по классам, на
 * листе — остаток по размеру кости, поэтому траты классов с одной костью
 * складываются.
 *
 * @param sheet - лист с сайта
 * @param state - состояние актёра
 * @returns изменения костей хитов
 */
function compareHitDice(sheet: CharacterSheet, state: ActorState): FieldPush {
  if (!state.classes) {
    return NO_CHANGES;
  }

  const usedByDie = new Map<number, { used: number; levels: number }>();

  for (const entry of state.classes) {
    const group = usedByDie.get(entry.hitDie) ?? { used: 0, levels: 0 };

    usedByDie.set(entry.hitDie, {
      used: group.used + entry.hitDiceUsed,
      levels: group.levels + entry.level,
    });
  }

  const changes: StateChange[] = [];
  const hitDice: NonNullable<SheetStateUpdate['hitDice']> = [];

  for (const group of sheet.hitDice ?? []) {
    const fromActor = usedByDie.get(group.die);

    if (!fromActor) {
      continue;
    }

    const max = group.max ?? fromActor.levels;
    const siteCurrent = group.current ?? max;
    const current = Math.max(0, max - fromActor.used);

    if (current !== siteCurrent) {
      hitDice.push({ die: group.die, current });
      changes.push({
        label: `Кости хитов к${group.die}`,
        from: String(siteCurrent),
        to: String(current),
      });
    }
  }

  return hitDice.length > 0 ? { update: { hitDice }, changes, warnings: [] } : NO_CHANGES;
}

/**
 * Заряды ресурсов: ресурс листа ищется среди счётчиков актёра по тому же
 * ключу, что при импорте. Счётчиков с одним ключом несколько — ресурс не
 * отправляется: угадать, какой из них, нельзя.
 *
 * @param sheet - лист с сайта
 * @param state - состояние актёра
 * @returns изменения ресурсов
 */
function compareResources(sheet: CharacterSheet, state: ActorState): FieldPush {
  if (!state.classCounters) {
    return NO_CHANGES;
  }

  const changes: StateChange[] = [];
  const warnings: string[] = [];
  const classResources: NonNullable<SheetStateUpdate['classResources']> = [];

  for (const resource of sheet.classResources ?? []) {
    if (!resource.id) {
      continue;
    }

    const counterKey = resolveCounterKey(resource);
    const counters = state.classCounters.filter((counter) => counter.counterKey === counterKey);
    const label = resource.name || counterKey;

    if (counters.length > 1) {
      warnings.push(`«${label}»: в VTTG несколько счётчиков с этим ключом — не отправится.`);
      continue;
    }

    const counter = counters[0];
    const siteCurrent = resource.current ?? resource.max ?? 0;

    if (counter && counter.current !== siteCurrent) {
      classResources.push({ id: resource.id, current: counter.current });
      changes.push({ label, from: String(siteCurrent), to: String(counter.current) });
    }
  }

  return classResources.length > 0
    ? { update: { classResources }, changes, warnings }
    : { ...NO_CHANGES, warnings };
}

/**
 * Сравнивает состояние актёра с листом и собирает запрос на сайт.
 *
 * @param sheet - лист, только что загруженный с сайта
 * @param actorSystem - `system` актёра мира
 * @param version - версия этого листа на сайте
 * @param access - доступ к листу: присланный ссылкой меняет только хиты
 * @returns запрос, строки сравнения и предупреждения
 */
export function buildStatePush(
  sheet: CharacterSheet,
  actorSystem: unknown,
  version: number,
  access: SiteSheetAccess,
): StatePush {
  const parsed = actorStateSchema.safeParse(actorSystem);

  if (!parsed.success) {
    return {
      update: { version },
      changes: [],
      blocked: [],
      warnings: ['Состояние персонажа в VTTG не прочиталось — отправить нечего.'],
    };
  }

  const state = parsed.data;
  const hitPoints = compareHitPoints(sheet, state);
  const rest = [
    compareProgress(sheet, state),
    compareCurrency(sheet, state),
    compareSpellSlots(sheet, state),
    compareHitDice(sheet, state),
    compareResources(sheet, state),
  ];
  const restChanges = rest.flatMap((field) => field.changes);
  const warnings = [hitPoints, ...rest].flatMap((field) => field.warnings);

  if (access === 'shared') {
    return {
      update: { version, ...hitPoints.update },
      changes: hitPoints.changes,
      blocked: restChanges,
      warnings,
    };
  }

  return {
    update: rest.reduce<SheetStateUpdate>(
      (merged, field) => ({ ...merged, ...field.update }),
      { version, ...hitPoints.update },
    ),
    changes: [...hitPoints.changes, ...restChanges],
    blocked: [],
    warnings,
  };
}

/**
 * Разбирает ответ сайта на запись.
 *
 * @param response - тело ответа
 * @returns новая версия листа
 * @throws TypeError если ответ не похож на итог записи
 */
export function parsePushResponse(response: unknown): PushResponse {
  const parsed = pushResponseSchema.safeParse(response);

  if (!parsed.success) {
    throw new TypeError('Сайт ответил на запись в незнакомом виде');
  }

  return parsed.data;
}

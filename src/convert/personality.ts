/**
 * Личность персонажа с листа → блок `system.personality` системы dnd5e-2024
 * (вкладка «Личность» листа VTTG).
 *
 * Сайт хранит мировоззрение подписью из своего справочника («Законопослушный
 * Добрый»), система — ключом (`lawful-good`). Приметы переносятся как есть,
 * подробное описание — из хранимой формы редактора в markdown.
 *
 * @module convert/personality
 */

import type { CharacterSheet } from '@/sheet/schema';
import type { DndAlignment, DndPersonality } from '@/types/dnd5e';

import { storedMarkupToMarkdown } from '@/sheet/richText';

/** Подпись мировоззрения, если сайт прислал незнакомое */
const ALIGNMENT_LABEL = 'Мировоззрение';

/**
 * Ключ системы по подписи мировоззрения. Подписи — справочника сайта
 * (`/api/v2/dictionaries/alignments`) и самой системы, приведённые
 * `normalizeAlignmentLabel`.
 */
const ALIGNMENT_BY_LABEL: Readonly<Record<string, DndAlignment>> = {
  'законопослушный добрый': 'lawful-good',
  'законное доброе': 'lawful-good',
  'нейтральный добрый': 'neutral-good',
  'нейтральное доброе': 'neutral-good',
  'хаотичный добрый': 'chaotic-good',
  'хаотичное доброе': 'chaotic-good',
  'законопослушный нейтральный': 'lawful-neutral',
  'законное нейтральное': 'lawful-neutral',
  'нейтральный': 'true-neutral',
  'истинно нейтральное': 'true-neutral',
  'хаотично нейтральный': 'chaotic-neutral',
  'хаотичное нейтральное': 'chaotic-neutral',
  'законопослушный злой': 'lawful-evil',
  'законное злое': 'lawful-evil',
  'нейтральный злой': 'neutral-evil',
  'нейтральное злое': 'neutral-evil',
  'хаотичный злой': 'chaotic-evil',
  'хаотичное злое': 'chaotic-evil',
  'без мировоззрения': 'unaligned',
};

/**
 * Приводит подпись мировоззрения к виду ключа таблицы.
 *
 * @param label - подпись с листа
 * @returns подпись в нижнем регистре, `ё` → `е`, пробелы схлопнуты
 */
function normalizeAlignmentLabel(label: string): string {
  return label.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
}

/**
 * Находит ключ мировоззрения системы по подписи с листа.
 *
 * @param label - подпись мировоззрения с листа
 * @returns ключ системы или undefined, если подпись незнакома
 */
export function resolveAlignment(label: string): DndAlignment | undefined {
  return ALIGNMENT_BY_LABEL[normalizeAlignmentLabel(label)];
}

/**
 * Собирает личность персонажа для системы.
 *
 * Незнакомое мировоззрение не теряется: выбрать его в системе нельзя, поэтому
 * оно уходит первой строкой подробного описания.
 *
 * @param sheet - лист персонажа
 * @returns личность или null, если на листе её нет или она пустая
 */
export function buildPersonality(sheet: CharacterSheet): DndPersonality | null {
  const source = sheet.personality;

  if (!source) {
    return null;
  }

  const alignmentLabel = source.alignment?.trim() ?? '';
  const alignment = alignmentLabel ? resolveAlignment(alignmentLabel) : undefined;
  const description = storedMarkupToMarkdown(source.description);

  const unknownAlignment = alignmentLabel && !alignment
    ? `**${ALIGNMENT_LABEL}:** ${alignmentLabel}`
    : '';

  const personality: DndPersonality = {
    alignment: alignment ?? '',
    age: source.age?.trim() ?? '',
    height: source.height?.trim() ?? '',
    weight: source.weight?.trim() ?? '',
    eyes: source.eyes?.trim() ?? '',
    hair: source.hair?.trim() ?? '',
    skin: source.skin?.trim() ?? '',
    description: [unknownAlignment, description]
      .filter((part) => part.length > 0)
      .join('\n\n'),
  };

  const isEmpty = Object.values(personality).every((value) => value === '');

  return isEmpty ? null : personality;
}

/**
 * Перевод форматированного текста листа TTG Club в markdown.
 *
 * На листе описание черты — массив, в котором перемешаны два представления:
 * готовые строки с разметкой сайта (`{@glossary текст|url:ключ}`) и узлы
 * редактора (`{ type: 'list', content: [...] }`). Лист персонажа VTTG хранит
 * описание особенности ОДНОЙ строкой markdown, поэтому оба представления
 * сводятся сюда.
 *
 * Ссылки на справочник сайта не переносятся: в мире их некуда вести — остаётся
 * только текст ссылки.
 *
 * @module sheet/richText
 */

import { richNodeSchema } from './schema';

/** Разметка сайта вида `{@tag текст|url:ключ}` (без вложенных фигурных скобок) */
const SITE_TAG_REGEX = /\{@(\w+)([^{}]*)\}/g;

/** Уровни заголовков markdown, которые мы готовы выдать */
const MIN_HEADING_LEVEL = 1;

/** Максимальный уровень заголовка markdown */
const MAX_HEADING_LEVEL = 6;

/** Типы узлов, которые дают отдельный блок, а не кусок строки */
const BLOCK_NODE_TYPES = new Set([
  'paragraph',
  'heading',
  'list',
  'orderedList',
  'bulletList',
  'quote',
  'blockquote',
  'table',
]);

/** Узел редактора после разбора схемой */
interface RichNode {
  /** Тип узла */
  type?: string;
  /** Текст (для `type: 'text'`) */
  text?: string;
  /** Атрибуты узла (уровень заголовка, url ссылки) */
  attrs?: Record<string, unknown>;
  /** Дети узла */
  content?: unknown[];
  /** Строки таблицы (для `type: 'table'`): ячейки — строки с разметкой сайта */
  rows?: unknown;
  /** Подписи столбцов таблицы */
  colLabels?: unknown;
  /** Название таблицы */
  caption?: unknown;
}

/**
 * Готовит содержимое ячейки таблицы: разметка сайта разворачивается, а то,
 * что ломает строку markdown-таблицы (вертикальная черта, перенос), гасится.
 *
 * @param cell - ячейка с листа
 * @returns текст ячейки в одну строку
 */
function renderTableCell(cell: unknown): string {
  return renderInline(cell)
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

/**
 * Собирает таблицу листа в markdown-таблицу.
 *
 * Таблица на листе — не узел с `content`, а отдельная форма: строки ячеек
 * (`rows`), подписи столбцов (`colLabels`) и название (`caption`). Без своей
 * отрисовки она пропадала из описания целиком — так терялся, например, список
 * «Заклинания Метки письма». Если подписей столбцов нет, заголовком
 * markdown-таблицы становится первая строка (без заголовка таблицы в markdown
 * не бывает).
 *
 * @param node - узел таблицы
 * @returns блоки: название (если есть) и сама таблица
 */
function renderTable(node: RichNode): string[] {
  const rows = (Array.isArray(node.rows) ? node.rows : [])
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => row.map((cell) => renderTableCell(cell)));

  const labels = Array.isArray(node.colLabels)
    ? node.colLabels.map((label) => renderTableCell(label))
    : [];

  const [header = labels, ...body] = labels.length > 0 ? [labels, ...rows] : rows;

  if (header.length === 0) {
    return [];
  }

  const width = Math.max(header.length, ...body.map((row) => row.length));

  /**
   * Собирает строку таблицы нужной ширины.
   *
   * @param cells - ячейки строки
   * @returns строка markdown-таблицы
   */
  const toLine = (cells: readonly string[]): string =>
    `| ${Array.from({ length: width }, (_unused, index) => cells[index] ?? '').join(' | ')} |`;

  const table = [
    toLine(header),
    toLine(Array.from({ length: width }, () => '---')),
    ...body.map((row) => toLine(row)),
  ].join('\n');

  const caption = typeof node.caption === 'string' ? renderInline(node.caption).trim() : '';

  return caption ? [`**${caption}**`, table] : [table];
}

/**
 * Проверяет, что значение — узел редактора.
 *
 * @param value - произвольное значение из описания
 * @returns true, если это объект-узел
 */
function isRichNode(value: unknown): value is RichNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Разворачивает разметку сайта в markdown.
 *
 * `{@b текст}` становится жирным, `{@br}` — переносом строки, у остальных тегов
 * остаётся только видимый текст: подпись до `|url:…` (или до конца тега).
 *
 * Пробелы по краям НЕ срезаются: куски текста внутри одного абзаца разделены
 * именно ими, а лишние пробелы снимает уже сборка блоков.
 *
 * @param source - строка описания с разметкой сайта
 * @returns строка markdown
 */
export function unwrapSiteMarkup(source: string): string {
  return source
    .replace(SITE_TAG_REGEX, (_match, tag: string, rest: string) => {
      const [label = ''] = rest.split('|');
      const text = label.trim();

      if (tag === 'br') {
        return '\n';
      }

      if (tag === 'b' && text) {
        return `**${text}**`;
      }

      if (tag === 'i' && text) {
        return `*${text}*`;
      }

      return text;
    })
    .replace(/[ \t]+\n/g, '\n');
}

/**
 * Собирает уровень заголовка из атрибутов узла.
 *
 * @param attrs - атрибуты узла заголовка
 * @returns уровень от 1 до 6
 */
function resolveHeadingLevel(attrs: Record<string, unknown> | undefined): number {
  const raw = attrs?.level;
  const level = typeof raw === 'string' ? Number.parseInt(raw, 10) : raw;

  if (typeof level !== 'number' || Number.isNaN(level)) {
    return 4;
  }

  return Math.min(MAX_HEADING_LEVEL, Math.max(MIN_HEADING_LEVEL, level));
}

/**
 * Собирает узел в строку без разбиения на блоки (жирный, курсив, ссылки).
 *
 * @param node - узел, строка или массив узлов
 * @returns строка markdown в одну «линию»
 */
function renderInline(node: unknown): string {
  if (typeof node === 'string') {
    return unwrapSiteMarkup(node);
  }

  if (typeof node === 'number' || typeof node === 'boolean') {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map((child) => renderInline(child)).join('');
  }

  if (!isRichNode(node)) {
    return '';
  }

  const children = renderInline(node.content ?? []);
  const own = typeof node.text === 'string' ? unwrapSiteMarkup(node.text) : '';
  const inner = `${own}${children}`;

  if (!inner) {
    return '';
  }

  switch (node.type) {
    case 'bold':
    case 'strong':
      return `**${inner}**`;
    case 'italic':
    case 'em':
      return `*${inner}*`;
    default:
      return inner;
  }
}

/**
 * Собирает узел в набор markdown-блоков.
 *
 * @param node - узел, строка или массив узлов
 * @returns блоки markdown (абзацы, пункты списка, заголовки)
 */
function renderBlocks(node: unknown): string[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => renderBlocks(child));
  }

  if (typeof node === 'string') {
    const text = unwrapSiteMarkup(node).trim();

    return text ? [text] : [];
  }

  if (!isRichNode(node)) {
    const inline = renderInline(node);

    return inline ? [inline] : [];
  }

  if (!node.type || !BLOCK_NODE_TYPES.has(node.type)) {
    const inline = renderInline(node);

    return inline ? [inline] : [];
  }

  switch (node.type) {
    case 'heading': {
      const text = renderInline(node.content ?? []);

      return text
        ? [`${'#'.repeat(resolveHeadingLevel(node.attrs))} ${text}`]
        : [];
    }

    case 'list':
    case 'bulletList':
    case 'orderedList': {
      const items = (node.content ?? [])
        .map((child) => renderInline(isRichNode(child) ? child.content ?? [] : child))
        .filter((item) => item.length > 0)
        .map((item) => `- ${item}`);

      return items.length > 0 ? [items.join('\n')] : [];
    }

    case 'table':
      return renderTable(node);

    case 'quote':
    case 'blockquote': {
      const inner = renderBlocks(node.content ?? []);

      return inner.map((block) =>
        block
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n'),
      );
    }

    default: {
      const inner = renderBlocks(node.content ?? []);

      return inner;
    }
  }
}

/**
 * Переводит описание с листа персонажа в markdown.
 *
 * @param description - массив строк и узлов редактора из листа
 * @returns описание одной markdown-строкой (блоки разделены пустой строкой)
 */
export function richTextToMarkdown(
  description: readonly unknown[] | undefined,
): string {
  if (!description || description.length === 0) {
    return '';
  }

  return renderBlocks([...description])
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .join('\n\n');
}

/**
 * Переводит текст в хранимой форме редактора сайта в markdown.
 *
 * Заметку и описание личности редактор сайта хранит JSON-строкой массива
 * блоков (`["текст {@b жирный}", { type: 'list', … }]`); у старых листов там
 * обычная строка с разметкой. Правило — как у сайта: строку, похожую на JSON
 * (`[` или `{`, но не `{@`), разворачиваем, а если из неё ничего не вышло —
 * это обычный текст, случайно ставший валидным JSON («[15]»), и он остаётся.
 *
 * @param stored - значение поля с листа
 * @returns текст markdown (пустая строка, если текста нет)
 */
export function storedMarkupToMarkdown(stored: string | undefined): string {
  const trimmed = stored?.trim() ?? '';

  if (!trimmed) {
    return '';
  }

  const looksLikeJson =
    (trimmed.startsWith('[') || trimmed.startsWith('{'))
    && !trimmed.startsWith('{@');

  if (looksLikeJson) {
    const blocks = parseStoredBlocks(trimmed);

    if (blocks && blocks.length === 0) {
      return '';
    }

    const markdown = blocks ? richTextToMarkdown(blocks) : '';

    if (markdown) {
      return markdown;
    }
  }

  return richTextToMarkdown([trimmed]);
}

/**
 * Разбирает JSON-строку блоков редактора.
 *
 * @param source - строка, похожая на JSON
 * @returns блоки (одиночный узел — массивом из одного) или null, если это не они
 */
function parseStoredBlocks(source: string): unknown[] | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(source);
  } catch {
    return null;
  }

  const blocks = richNodeSchema.array().safeParse(
    Array.isArray(parsed) ? parsed : [parsed],
  );

  return blocks.success ? blocks.data : null;
}

/**
 * Картинка персонажа: ссылка с сайта → файл мира.
 *
 * Экспорт сайта встраивает картинку в лист `data:`-ссылкой (раньше поле было
 * пустым, у старых файлов оно `null`); обычная ссылка тоже принимается.
 * Картинку пытаемся перенести в файлы мира. При неудаче обычная ссылка
 * остаётся как есть — пустой токен хуже внешней ссылки, — а встроенная
 * картинка нет: строка в сотни килобайт в документе актёра раздувала бы мир
 * и каждую его рассылку.
 *
 * @module import/avatar
 */

import type { VttgModuleApi } from '@/types/vttg';

/** Папка внутри мира, куда складываются портреты импортированных персонажей */
const AVATAR_FOLDER = 'avatars';

/** Имя файла, если из ссылки ничего вменяемого не достать */
const FALLBACK_FILE_NAME = 'avatar.png';

/** Расширение файла по типу встроенной картинки */
const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
};

/** Полная ссылка, которую можно скачать с любого адреса */
const ABSOLUTE_URL_REGEX = /^https?:\/\//i;

/** Начало MIME-типа картинки */
const IMAGE_MIME_PREFIX = 'image/';

/** Тип картинки в начале `data:`-ссылки */
const DATA_URL_MIME_REGEX = /^data:([^;,]+)/i;

/**
 * Проверяет, встроена ли картинка в лист.
 *
 * @param source - значение `avatarUrl` с листа
 * @returns true для `data:`-ссылки
 */
export function isDataUrl(source: string): boolean {
  return source.startsWith('data:');
}

/**
 * Проверяет, можно ли скачать картинку по ссылке с листа.
 *
 * Неполный путь (`/s3/...`) браузер дополнил бы адресом VTTG, а не сайта, и
 * вместо картинки пришла бы страница приложения — такой путь не качаем.
 *
 * @param source - значение `avatarUrl` с листа
 * @returns true для полной http(s)-ссылки и встроенной картинки
 */
export function isFetchableSource(source: string): boolean {
  return isDataUrl(source) || ABSOLUTE_URL_REGEX.test(source);
}

/**
 * Делает из имени персонажа основу имени файла.
 *
 * @param actorName - имя персонажа
 * @returns основа имени (пустая строка, если из имени ничего не осталось)
 */
function slugifyName(actorName: string): string {
  return actorName
    .trim()
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '');
}

/** Итог переноса картинки */
export interface AvatarResult {
  /** Что класть в актёра: путь файла мира или исходная ссылка */
  path: string | null;
  /** Что сказать пользователю, если перенести не вышло */
  warning?: string;
}

/**
 * Придумывает имя файла для картинки.
 *
 * @param source - ссылка на картинку
 * @param actorName - имя персонажа (запасной источник имени)
 * @returns имя файла с расширением
 */
export function buildAvatarFileName(source: string, actorName: string): string {
  const slug = slugifyName(actorName) || 'avatar';

  if (isDataUrl(source)) {
    const mime = DATA_URL_MIME_REGEX.exec(source)?.[1]?.toLowerCase() ?? '';

    return `${slug}.${EXTENSION_BY_MIME[mime] ?? 'png'}`;
  }

  const [withoutQuery = ''] = source.split('?');
  const segments = withoutQuery.split('/').filter((segment) => segment.length > 0);
  const last = segments[segments.length - 1] ?? '';

  if (/\.[a-z0-9]{2,5}$/i.test(last)) {
    return last;
  }

  return slug === 'avatar' ? FALLBACK_FILE_NAME : `${slug}.png`;
}

/**
 * Переносит картинку персонажа в файлы мира.
 *
 * Провал не срывает импорт: возвращается исходная ссылка и предупреждение —
 * причин отказа хватает (сайт не отдал файл из-за CORS, у игрока нет права
 * писать в мир, сервер отверг тип файла).
 *
 * @param api - API модуля от хоста
 * @param source - ссылка на картинку с листа (null — картинки нет)
 * @param actorName - имя персонажа, нужно для имени файла
 * @returns путь к картинке и, при неудаче, объяснение
 */
export async function importAvatar(
  api: VttgModuleApi,
  source: string | null | undefined,
  actorName: string,
): Promise<AvatarResult> {
  if (!source) {
    return { path: null };
  }

  if (!isFetchableSource(source)) {
    return {
      path: null,
      warning: 'Картинка не перенесена: сайт отдал неполную ссылку на неё, '
        + 'открыть её не с чего.',
    };
  }

  const assets = api.assets;
  const fallbackPath = isDataUrl(source) ? null : source;

  if (!assets) {
    return {
      path: fallbackPath,
      warning: fallbackPath === null
        ? 'Картинка не перенесена: приложение не дало модулю доступ к файлам '
          + 'мира (разрешение assets).'
        :
        'Картинка осталась ссылкой на сайт: приложение не дало модулю доступ '
        + 'к файлам мира (разрешение assets).',
    };
  }

  try {
    const response = await fetch(source);

    if (!response.ok) {
      throw new Error(`сайт ответил ${response.status}`);
    }

    const blob = await response.blob();

    // Страница вместо картинки (ошибка, вход, заглушка CDN) пришла бы с кодом
    // 200 и легла бы в мир под именем картинки.
    if (!blob.type.toLowerCase().startsWith(IMAGE_MIME_PREFIX)) {
      throw new Error(`сайт вернул не картинку (${blob.type || 'тип не указан'})`);
    }

    const uploaded = await assets.upload(
      AVATAR_FOLDER,
      buildAvatarFileName(source, actorName),
      blob,
    );

    return {
      path: uploaded.relativePath,
      ...(uploaded.warning ? { warning: uploaded.warning } : {}),
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    return {
      path: fallbackPath,
      warning: fallbackPath === null
        ? `Картинку не удалось положить в файлы мира (${reason}) — персонаж `
          + 'создан без неё.'
        : `Картинку не удалось положить в файлы мира (${reason}) — токен `
          + 'ссылается на сайт и пропадёт, если тот станет недоступен.',
    };
  }
}

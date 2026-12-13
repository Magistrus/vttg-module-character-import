/**
 * Умолчания мастера импорта — личные настройки участника, объявленные в
 * module.json (поле `settings`, `scope: "user"`).
 *
 * Каждый участник видит и меняет свои значения в окне настроек VTTG
 * («Личные → Модули»), а мастер импорта запоминает последний выбор сам. Хост
 * загружает значения до запуска модуля, поэтому чтение синхронное.
 *
 * @module settings/importDefaults
 */

import type { ImportOptions } from '@/convert/actor';
import type { VttgModuleApi } from '@/types/vttg';

/** Умолчания мастера: настройки импорта без имени и выбор при обновлении */
export interface ImportDefaults extends Omit<ImportOptions, 'name'> {
  /** Оставлять хиты из VTTG при обновлении актёра */
  keepHitPoints: boolean;
}

/**
 * Ключи настроек в module.json. Значения по умолчанию здесь и в манифесте
 * должны совпадать: манифест — для окна настроек, здесь — на случай, если хост
 * значения не отдал.
 */
export const IMPORT_DEFAULT_SETTINGS: Readonly<
  Record<keyof ImportDefaults, { key: string; fallback: boolean }>
> = {
  importFeatures: { key: 'import-features', fallback: true },
  importInventory: { key: 'import-inventory', fallback: true },
  importPersonality: { key: 'import-personality', fallback: true },
  importNotes: { key: 'import-notes', fallback: true },
  assignOwner: { key: 'assign-owner', fallback: true },
  isPublic: { key: 'is-public', fallback: false },
  keepHitPoints: { key: 'keep-hit-points', fallback: true },
};

/** Поля умолчаний */
const DEFAULT_FIELDS: ReadonlyArray<keyof ImportDefaults> = [
  'importFeatures',
  'importInventory',
  'importPersonality',
  'importNotes',
  'assignOwner',
  'isPublic',
  'keepHitPoints',
];

/**
 * Читает один флажок участника.
 *
 * @param api - API модуля от хоста
 * @param field - поле умолчаний
 * @returns значение; не того вида или не отдано — умолчание
 */
function readFlag(api: VttgModuleApi, field: keyof ImportDefaults): boolean {
  const { key, fallback } = IMPORT_DEFAULT_SETTINGS[field];
  const value = api.settings.get(key);

  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Читает умолчания участника.
 *
 * @param api - API модуля от хоста
 * @returns умолчания
 */
export function readImportDefaults(api: VttgModuleApi): ImportDefaults {
  return {
    importFeatures: readFlag(api, 'importFeatures'),
    importInventory: readFlag(api, 'importInventory'),
    importPersonality: readFlag(api, 'importPersonality'),
    importNotes: readFlag(api, 'importNotes'),
    assignOwner: readFlag(api, 'assignOwner'),
    isPublic: readFlag(api, 'isPublic'),
    keepHitPoints: readFlag(api, 'keepHitPoints'),
  };
}

/**
 * Запоминает выбор участника. Пишутся только изменившиеся значения; сбой записи
 * не повод портить сообщение об успешном импорте — умолчания лишь удобство.
 *
 * @param api - API модуля от хоста
 * @param defaults - что выбрал участник
 */
export async function saveImportDefaults(
  api: VttgModuleApi,
  defaults: Partial<ImportDefaults>,
): Promise<void> {
  const changes = DEFAULT_FIELDS.flatMap((field) => {
    const value = defaults[field];
    const { key } = IMPORT_DEFAULT_SETTINGS[field];

    return value === undefined || api.settings.get(key) === value
      ? []
      : [api.settings.set(key, value)];
  });

  await Promise.allSettled(changes);
}

import type { VttgSettingValue } from '@/types/vttg';

import { describe, expect, it, vi } from 'vitest';

import { createHostApi } from '@/testing/apiStub';

import manifest from '../../module.json';

import {
  IMPORT_DEFAULT_SETTINGS,
  readImportDefaults,
  saveImportDefaults,
} from './importDefaults';

/**
 * Заглушка API с личными настройками в памяти.
 *
 * @param stored - сохранённые значения
 * @returns заглушка и шпион на записи
 */
function apiWithSettings(stored: Record<string, VttgSettingValue>) {
  const set = vi.fn(async (key: string, value: VttgSettingValue) => {
    stored[key] = value;
  });

  return {
    set,
    api: createHostApi({ settings: { get: (key: string) => stored[key], set } }),
  };
}

describe('умолчания мастера импорта', () => {
  it('каждое объявлено в module.json личной настройкой с тем же умолчанием', () => {
    for (const { key, fallback } of Object.values(IMPORT_DEFAULT_SETTINGS)) {
      expect(manifest.settings).toContainEqual(
        expect.objectContaining({ key, type: 'boolean', default: fallback, scope: 'user' }),
      );
    }
  });

  it('читает сохранённое, а не то — умолчание', () => {
    const { api } = apiWithSettings({ 'import-features': false, 'is-public': 'да' });

    expect(readImportDefaults(api)).toMatchObject({
      importFeatures: false,
      isPublic: false,
      keepHitPoints: true,
    });
  });

  it('пишет только изменившееся', async () => {
    const { api, set } = apiWithSettings({ 'import-features': true });

    await saveImportDefaults(api, { importFeatures: true, keepHitPoints: false });

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith('keep-hit-points', false);
  });

  it('сбой записи не ломает импорт', async () => {
    const api = createHostApi({
      settings: {
        get: () => undefined,
        set: vi.fn(async () => {
          throw new Error('нет связи');
        }),
      },
    });

    await expect(saveImportDefaults(api, { isPublic: true })).resolves.toBeUndefined();
  });
});

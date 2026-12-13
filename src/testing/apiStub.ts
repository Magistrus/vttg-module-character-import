/**
 * Заглушка API модуля версии 2 для тестов: всё, что модуль зовёт, — шпионы
 * `vi.fn`. Тест подменяет нужные разделы своими.
 *
 * @module testing/apiStub
 */

import type { VttgModuleApi } from '@/types/vttg';

import { vi } from 'vitest';

/** ID модуля из module.json */
const MODULE_ID = 'character-import';

/**
 * Собирает заглушку API хоста.
 *
 * @param overrides - разделы, которые тест подменяет своими
 * @returns заглушка API
 */
export function createHostApi(overrides: Partial<VttgModuleApi> = {}): VttgModuleApi {
  return {
    moduleId: MODULE_ID,
    scene: { isGM: () => true, getLoggedUserId: () => 'user-7' },
    modals: { open: vi.fn(), close: vi.fn(), closeAll: vi.fn() },
    notifications: {
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
      success: vi.fn(),
    },
    settings: { get: vi.fn(), set: vi.fn() },
    moduleData: { get: vi.fn(), set: vi.fn(async () => true) },
    extensions: { register: vi.fn(), unregister: vi.fn() },
    system: { getActiveSystemId: () => 'dnd5e-2024' },
    ...overrides,
  };
}

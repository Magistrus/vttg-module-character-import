/**
 * Отправка состояния персонажа из VTTG на лист TTG Club.
 *
 * @module push/runPush
 */

import type { StateChange } from './sheetState';
import type { LinkedActor } from '@/link/sheetLink';
import type { SiteSheet, SiteSheetAccess } from '@/site/account';
import type { VttgAccountApi, VttgModuleApi } from '@/types/vttg';

import { buildStatePush, parsePushResponse } from './sheetState';

import { findLinkedActors, writeSheetLink } from '@/link/sheetLink';

/** Что сказать, если приложение не умеет писать на сайт */
export const PUSH_UNSUPPORTED_MESSAGE =
  'Эта версия VTTG не умеет отправлять состояние персонажа на сайт — обновите приложение.';

/** Итог отправки */
export interface PushResult {
  /** Имя актёра */
  actorName: string;
  /** Что изменилось на сайте */
  changes: StateChange[];
  /** Версия листа после записи */
  version: number;
}

/**
 * Умеет ли приложение писать состояние на лист.
 *
 * @param account - секция аккаунта
 * @returns true — отправка доступна
 */
export function isPushSupported(account: VttgAccountApi | null): boolean {
  return typeof account?.updateCharacterSheetState === 'function';
}

/**
 * Актёр мира в его текущем виде: за время, что окно открыто, в игре могли
 * поменяться хиты.
 *
 * @param api - API модуля от хоста
 * @param target - актёр с пометкой о листе
 * @returns свежий актёр с пометкой
 */
export function readFreshTarget(api: VttgModuleApi, target: LinkedActor): LinkedActor {
  return (
    findLinkedActors(api).find((linked) => linked.actor.id === target.actor.id) ?? target
  );
}

/**
 * Отправляет на сайт изменившееся состояние персонажа.
 *
 * Пометка актёра получает новую версию листа, только если актёр был в ладу с
 * листом: иначе на сайте остались бы правки, которых в мире нет, и актёр
 * перестал бы считаться отставшим.
 *
 * @param api - API модуля от хоста
 * @param account - секция аккаунта
 * @param target - актёр с пометкой о листе
 * @param loaded - лист, только что загруженный с сайта
 * @param access - доступ к листу
 * @returns итог отправки
 * @throws Error если отправлять нечего или сайт отказал
 */
export async function runPush(
  api: VttgModuleApi,
  account: VttgAccountApi,
  target: LinkedActor,
  loaded: SiteSheet,
  access: SiteSheetAccess,
): Promise<PushResult> {
  if (!account.updateCharacterSheetState) {
    throw new Error(PUSH_UNSUPPORTED_MESSAGE);
  }

  const fresh = readFreshTarget(api, target);
  const push = buildStatePush(loaded.sheet, fresh.actor.system, loaded.version, access);

  if (push.changes.length === 0) {
    throw new Error('На сайте уже то же самое — отправлять нечего.');
  }

  const response = parsePushResponse(
    await account.updateCharacterSheetState(loaded.id, push.update),
  );

  if (fresh.link.version === loaded.version) {
    await writeSheetLink(api, fresh.actor.id, {
      ...fresh.link,
      version: response.version,
      updatedAt: response.updatedAt,
    });
  }

  return { actorName: fresh.actor.name, changes: push.changes, version: response.version };
}

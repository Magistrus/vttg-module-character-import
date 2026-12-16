/**
 * Типы хостового API VTTG, которыми пользуется модуль.
 *
 * Хост (репозиторий `vttg`) не публикует пакет с типами для авторов модулей,
 * поэтому здесь описана ровно та часть API модуля **версии 2**
 * (`"apiVersion": 2` в module.json, `BoundClientModuleAPI` хоста), которую
 * модуль действительно вызывает: id модуля в вызовы не передаётся, хост
 * подставляет его сам. Источник правды — `docs/site/modules/` хоста; при
 * расхождении верить документации хоста, а не этому файлу.
 *
 * @module types/vttg
 */

import type { Component } from 'vue';

/** Настройки токена актёра (подмножество `TokenSettings` хоста). */
export interface VttgTokenSettings {
  /** Путь или URL картинки токена */
  imageUrl?: string;
  /** Путь к рамке токена */
  frameUrl?: string;
  /** Показывать ли имя токена на сцене */
  showName?: boolean;
  /** Отношение фишки по умолчанию */
  disposition?: 'friendly' | 'neutral' | 'hostile';
  /** Зрение токена */
  vision?: {
    /** Включено ли зрение */
    enabled: boolean;
    /** Дальность обычного зрения в футах (0 — безграничное) */
    range: number;
    /** Дальность тёмного зрения в футах */
    darkvision: number;
    /** Угол обзора в градусах (360 — круговое) */
    angle: number;
  };
}

/**
 * Черновик актёра для `api.actors.create`.
 *
 * Ядро знает об актёре только нейтральные поля; всё системное лежит в `system`
 * и в КОРНЕВЫХ полях, которыми владеет игровая система мира (у D&D 5e это
 * `features`, `equipment`, `spells`, `notes`). Поэтому индексная сигнатура —
 * часть контракта, а не поблажка типизации.
 */
export interface VttgActorCreateInput {
  /** Имя актёра */
  name: string;
  /** Путь или URL аватара */
  avatar?: string;
  /** Описание (внешность, характер) */
  description?: string;
  /** Настройки токена */
  token?: VttgTokenSettings;
  /** Пользователи, управляющие актёром */
  ownerIds?: string[];
  /** Виден ли актёр всем */
  isPublic?: boolean;
  /** Системные данные — форму задаёт игровая система мира */
  system: Record<string, unknown>;
  /** Системные корневые коллекции (features/equipment/spells/notes у D&D 5e) */
  [key: string]: unknown;
}

/** Актёр в том виде, в каком его возвращает хост (нейтральная часть). */
export interface VttgActor {
  /** Идентификатор актёра */
  id: string;
  /** Имя актёра */
  name: string;
}

/** Секция записи актёров — появилась в хосте вместе с этим модулем */
export interface VttgActorsApi {
  /** Создаёт актёра и ждёт подтверждения сервера */
  create: (input: VttgActorCreateInput) => Promise<VttgActor>;
  /** Обновляет актёра: патч сливается с текущим состоянием */
  update: (actorId: string, patch: Record<string, unknown>) => void;
}

/** Секция чтения компендиума (хост 0.9.6xx+) */
export interface VttgCompendiumApi {
  /** Записи компендиума одного вида по всем пакам */
  getEntries: (dataKind: string) => Promise<ReadonlyArray<unknown>>;
}

/** Черновик записи «Мастерской» */
export interface VttgItemCreateInput {
  /** Название */
  name: string;
  /** Тип записи (`spell`) */
  type: string;
  /** Системные и обобщённые поля записи */
  [key: string]: unknown;
}

/** Созданная запись «Мастерской» (опознавательные поля) */
export interface VttgCreatedItem {
  /** ID, который назначил сервер */
  id: string;
  /** Название */
  name: string;
  /** Тип */
  type: string;
}

/** Секция «Мастерской» (хост 0.9.6xx+) */
export interface VttgItemsApi {
  /** Все записи «Мастерской» мира */
  list: () => Promise<ReadonlyArray<unknown>>;
  /** Создаёт запись и ждёт ответа сервера; 🔒 `item-write` */
  create: (input: VttgItemCreateInput) => Promise<VttgCreatedItem>;
}

/**
 * Состояние входа в аккаунт TTG Club у того, кто открыл мир:
 * - `ready` — вошёл в мир через аккаунт, и у сервера мира есть его свежий токен;
 * - `no-account` — вошёл в мир паролем мира, без аккаунта;
 * - `no-token` — аккаунт известен, но панель VTTG давно не обновляла вход;
 * - `via-site` — вошёл через сайт: токена аккаунта у сервера мира нет;
 * - `disabled` — вход через аккаунт на этой установке выключен.
 */
export type VttgAccountState =
  | 'ready'
  | 'no-account'
  | 'no-token'
  | 'via-site'
  | 'disabled';

/** Статус входа в аккаунт TTG Club */
export interface VttgAccountStatus {
  /** Состояние входа */
  state: VttgAccountState;
  /** Имя аккаунта; null — аккаунт не известен */
  account: string | null;
}

/**
 * Аккаунт TTG Club того, кто открыл мир; 🔒 `ttg-account`.
 *
 * Токен аккаунта модулю не отдаётся: запросы к сайту делает сервер мира от
 * имени владельца сессии и только по белому списку путей хоста. Тела ответов
 * приходят как есть — модуль разбирает их своей схемой.
 */
export interface VttgAccountApi {
  /** Вошёл ли пользователь в аккаунт и можно ли ходить на сайт */
  getStatus: () => Promise<VttgAccountStatus>;
  /** Свои листы персонажа (`GET /api/v2/vttg/character-sheets`) */
  listCharacterSheets: () => Promise<unknown>;
  /** Лист для импорта (`GET /api/v2/vttg/character-sheets/{id}`) */
  getCharacterSheet: (sheetId: string) => Promise<unknown>;
  /**
   * Пишет состояние персонажа на лист
   * (`PATCH /api/v2/vttg/character-sheets/{id}/state`). Необязателен: в
   * приложении без него отправка на сайт недоступна, импорт работает.
   */
  updateCharacterSheetState?: (
    sheetId: string,
    state: SheetStateUpdate,
  ) => Promise<unknown>;
  /** Подсказывает пользователю, как войти, — по текущему состоянию входа */
  requestLogin: () => void;
}

/** Монеты листа по названиям сайта */
export interface SheetCurrencyUpdate {
  /** Медь */
  copper: number;
  /** Серебро */
  silver: number;
  /** Электрум */
  electrum: number;
  /** Золото */
  gold: number;
  /** Платина */
  platinum: number;
}

/**
 * Состояние персонажа для записи на лист — тело
 * `api.account.updateCharacterSheetState`. Не присланное поле на листе не
 * меняется.
 */
export interface SheetStateUpdate {
  /** Версия листа, с которой сравнивали состояние */
  version: number;
  /** Текущие и временные хиты */
  hitPoints?: { current: number; temporary: number };
  /** Опыт */
  experience?: number;
  /** Вдохновение */
  inspiration?: boolean;
  /** Монеты */
  currency?: SheetCurrencyUpdate;
  /** Потраченные ячейки — заменяют список листа целиком */
  spellSlots?: Array<{ level: number; used: number; kind: 'standard' | 'pact' }>;
  /** Оставшиеся кости хитов по размеру кости */
  hitDice?: Array<{ die: number; current: number }>;
  /** Текущие заряды ресурсов по id ресурса на листе */
  classResources?: Array<{ id: string; current: number }>;
}

/** Значение настройки, объявленной в module.json */
export type VttgSettingValue = boolean | number | string;

/** К чему привязаны данные модуля (`api.moduleData`) */
export interface VttgModuleDataTarget {
  /** Вид объекта */
  kind: 'actor';
  /** ID актёра */
  id: string;
}

/** Часть API модуля версии 2, которой пользуется модуль. */
export interface VttgModuleApi {
  /** ID модуля, которому выдан API */
  readonly moduleId: string;

  /**
   * Актёры: запись.
   *
   * Необязательна НАМЕРЕННО: модуль ставят и в старое приложение, где секции
   * ещё нет. Без неё вызов `api.actors.create` дал бы невнятное
   * «Cannot read properties of undefined», поэтому модуль проверяет наличие
   * секции сам и объясняет пользователю, что делать.
   */
  actors?: VttgActorsApi;

  /**
   * Аккаунт TTG Club. Необязательна по той же причине, что и `actors`: без неё
   * лист с сайта взять нечем, и мастер импорта объясняет, какое нужно
   * приложение.
   */
  account?: VttgAccountApi;

  /**
   * Хуки хоста. Модулю нужен только `account:changed` — перерисовать мастер
   * после входа в аккаунт.
   */
  hooks?: {
    /** Подписка на событие; возвращает id подписки */
    on: (event: string, handler: (...args: unknown[]) => void) => number;
    /** Отписка */
    off: (hookId: number) => void;
  };

  /**
   * Компендиум: чтение. Необязательна по той же причине, что и `actors`: в
   * приложении без неё заклинания не переносятся, но импорт остального идёт.
   */
  compendium?: VttgCompendiumApi;

  /**
   * «Мастерская»: чтение и создание записей. Без неё заклинание, которого нет
   * в компендиуме, завести негде — оно остаётся в предупреждениях.
   */
  items?: VttgItemsApi;

  /**
   * Файлы мира.
   *
   * Необязательна по той же причине, что и `actors`: в старом приложении
   * секции может не быть, а без разрешения `assets` её методы бросают отказ.
   * Модуль обращается к ней только ради картинки токена и переживает провал.
   */
  assets?: {
    /** Загружает файл в папку мира */
    upload: (
      folderPath: string,
      fileName: string,
      data: Blob,
    ) => Promise<{ url: string; relativePath: string; warning?: string }>;
    /** Превращает относительный путь файла мира в URL для браузера */
    resolveUrl: (relativePath: string) => string | null;
  };

  /** Сцена и мир: чтение */
  scene: {
    /** Является ли текущий пользователь мастером */
    isGM: () => boolean;
    /** ID текущего пользователя (null — не авторизован) */
    getLoggedUserId: () => string | null;
    /**
     * Все актёры мира, даже не на сцене; форма — по системе мира, поэтому
     * модуль проверяет её сам. Необязательна: в старом приложении её может не
     * быть, тогда обновлять актёров с листа нечем.
     */
    getAllActors?: () => ReadonlyArray<unknown>;
  };

  /** Модальные окна модуля */
  modals: {
    /** Открывает окно; возвращает его ID */
    open: (options: {
      component: Component;
      title?: string;
      props?: Record<string, unknown>;
    }) => string;
    /** Закрывает своё окно по ID */
    close: (modalId: string) => void;
    /** Закрывает все окна модуля */
    closeAll: () => void;
  };

  /** Тост-уведомления */
  notifications: {
    /** Информационное уведомление */
    info: (title: string, description?: string) => void;
    /** Предупреждение */
    warning: (title: string, description?: string) => void;
    /** Ошибка */
    error: (title: string, description?: string) => void;
    /** Успех */
    success: (title: string, description?: string) => void;
  };

  /**
   * Настройки, объявленные в module.json (поле `settings`). Значения хост
   * загружает до запуска модуля — `get` отвечает сразу.
   */
  settings: {
    /** Значение; ключ не объявлен или скрыт от участника — `undefined` */
    get: (key: string) => VttgSettingValue | undefined;
    /** Меняет значение (личную настройку — сам участник); 🔒 `settings` */
    set: (key: string, value: VttgSettingValue) => Promise<void>;
  };

  /**
   * Данные модуля на актёре: ядро хранит их рядом с объектом, запись листа их
   * не затирает. Писать вправе мастер и тот, кто управляет актёром.
   */
  moduleData: {
    /** Копия значения; нет ключа или объекта — `undefined` */
    get: (target: VttgModuleDataTarget, key: string) => unknown;
    /** Записывает значение; `false` — оно уже было таким */
    set: (
      target: VttgModuleDataTarget,
      key: string,
      value: unknown,
    ) => Promise<boolean>;
  };

  /** UI-расширения (слоты хоста) */
  extensions: {
    /** Регистрирует компонент в слоте */
    register: (registration: {
      slotName: string;
      component: Component;
      order?: number;
      label?: string;
    }) => void;
    /** Снимает регистрацию компонента */
    unregister: (slotName: string) => void;
  };

  /** Активная игровая система мира */
  system: {
    /** ID активной системы (`dnd5e-2024`), null — системы нет */
    getActiveSystemId: () => string | null;
  };
}

declare global {
  /** Точка регистрации модулей, которую создаёт хост */
  // eslint-disable-next-line vars-on-top, no-var
  var VTTModules: {
    /** Регистрирует модуль по его ID */
    register: (
      moduleId: string,
      initFn: (api: VttgModuleApi) => void | Promise<void>,
    ) => void;
  };
}

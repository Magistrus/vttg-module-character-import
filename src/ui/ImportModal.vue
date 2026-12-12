<script setup lang="ts">
  /**
   * Мастер импорта персонажа: вход в аккаунт TTG Club → выбор листа с сайта →
   * сводка → настройки → импорт.
   *
   * Лист, уже импортированный в мир, мастер узнаёт по пометке на актёре
   * (`link/sheetLink`): показывает, что лист изменился на сайте, и предлагает
   * обновить актёра вместо создания второго.
   *
   * Лист берётся с сайта через аккаунт, в который пользователь вошёл в VTTG
   * (`api.account`); не вошёл — мастер объясняет, как войти.
   *
   * Окно рисуется внутри `UDraggableModal` хоста, поэтому здесь только
   * содержимое: ни заголовка, ни кнопки закрытия.
   */

  import type { ImportOptions } from '@/convert/actor';
  import type { ImportResult } from '@/import/runImport';
  import type { UpdateResult } from '@/import/runUpdate';
  import type { LinkedActor, SheetSource } from '@/link/sheetLink';
  import type { SheetSummary } from '@/sheet/parse';
  import type { CharacterSheet } from '@/sheet/schema';
  import type { SiteSheet, SiteSheetSummary } from '@/site/account';
  import type { VttgAccountStatus, VttgModuleApi } from '@/types/vttg';

  import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

  import { collectWarnings } from '@/convert/actor';
  import {
    HOST_TOO_OLD_MESSAGE,
    isActorWriteSupported,
    runImport,
    TARGET_SYSTEM_ID,
  } from '@/import/runImport';
  import { isSpellTransferSupported } from '@/import/spells';
  import { runUpdate } from '@/import/runUpdate';
  import {
    findLinkedActors,
    isActorOutdated,
    SHEET_LINK_FIELD,
  } from '@/link/sheetLink';
  import { summarizeSheet } from '@/sheet/parse';
  import {
    ACCOUNT_LOGIN_HINTS,
    ACCOUNT_UNSUPPORTED_MESSAGE,
    describeSiteSheet,
    SITE_SHEET_ACCESS_LABELS,
    getAccountApi,
    listSiteSheets,
    loadSiteSheet,
    readAccountStatus,
  } from '@/site/account';

  const props = defineProps<{
    /** API модуля, выданное хостом */
    api: VttgModuleApi;
    /** ID модуля (подставляет хост) */
    moduleId?: string;
  }>();

  /** ID модуля по умолчанию — если хост не передал его пропсом */
  const FALLBACK_MODULE_ID = 'character-import';

  /** Ключ, под которым в БД мира лежат последние настройки импорта */
  const SETTINGS_KEY = 'import-defaults';

  /** Событие хоста: вход в аккаунт TTG Club изменился */
  const ACCOUNT_CHANGED_HOOK = 'account:changed';

  /** Секция аккаунта хоста; null — приложение её не даёт */
  const account = getAccountApi(props.api);

  const accountStatus = ref<VttgAccountStatus | null>(null);
  const siteSheets = ref<SiteSheetSummary[]>([]);
  const isLoadingSheets = ref(false);
  const loadingSheetId = ref<string | null>(null);
  const sheet = ref<CharacterSheet | null>(null);
  const siteSheet = ref<SiteSheet | null>(null);
  const linkedActors = ref<LinkedActor[]>([]);
  /** Актёр, которого обновить; null — создать нового */
  const updateTargetId = ref<string | null>(null);
  const keepHitPoints = ref(true);
  const updateResult = ref<UpdateResult | null>(null);
  const summary = ref<SheetSummary | null>(null);
  const loadError = ref<string | null>(null);
  const importError = ref<string | null>(null);
  const isImporting = ref(false);
  const result = ref<ImportResult | null>(null);

  const options = ref<ImportOptions>({
    name: '',
    importFeatures: true,
    importInventory: true,
    importPersonality: true,
    importNotes: true,
    assignOwner: true,
    isPublic: false,
  });

  /** ID подписки на смену входа — чтобы отписаться при закрытии окна */
  let accountHookId: number | null = null;

  /** ID модуля для обращений к настройкам */
  const moduleId = computed(() => props.moduleId ?? FALLBACK_MODULE_ID);

  /** Совпадает ли система мира с той, под которую собран лист */
  const isSystemMatching = computed(
    () => props.api.system.getActiveSystemId() === TARGET_SYSTEM_ID,
  );

  /** Умеет ли приложение создавать актёров из модуля */
  const isHostSupported = computed(() => isActorWriteSupported(props.api));

  /** Свои листы — первая группа списка */
  const ownSheets = computed(() =>
    siteSheets.value.filter((entry) => entry.access === 'owner'),
  );

  /** Листы, которые прислали игроки, — вторая группа */
  const sharedSheets = computed(() =>
    siteSheets.value.filter((entry) => entry.access !== 'owner'),
  );

  /** Группы списка листов; пустая группа не показывается */
  const sheetGroups = computed(() =>
    [
      { key: 'own', title: 'Мои листы', sheets: ownSheets.value },
      { key: 'shared', title: 'Присланные мне', sheets: sharedSheets.value },
    ].filter((group) => group.sheets.length > 0),
  );

  /**
   * Актёры мира, импортированные с листа.
   *
   * @param sheetId - id листа на сайте
   * @returns актёры с пометкой об этом листе
   */
  function linkedActorsOf(sheetId: string): LinkedActor[] {
    return linkedActors.value.filter(
      (actor) => actor[SHEET_LINK_FIELD].sheetId === sheetId,
    );
  }

  /** Сколько актёров мира отстали от своих листов на сайте */
  const outdatedCount = computed(
    () =>
      siteSheets.value.filter((entry) =>
        linkedActorsOf(entry.id).some((actor) =>
          isActorOutdated(actor, entry.version),
        ),
      ).length,
  );

  /** Актёры мира, импортированные с выбранного листа */
  const selectedLinkedActors = computed(() =>
    siteSheet.value ? linkedActorsOf(siteSheet.value.id) : [],
  );

  /** Обновляем актёра, а не создаём нового */
  const isUpdateMode = computed(() => updateTargetId.value !== null);

  /** Можно ли брать листы с сайта */
  const isAccountReady = computed(() => accountStatus.value?.state === 'ready');

  /** Подсказка, как войти, — когда брать листы нельзя */
  const loginHint = computed(() => {
    const state = accountStatus.value?.state;

    return state && state !== 'ready' ? ACCOUNT_LOGIN_HINTS[state] : null;
  });

  /** Можно ли предложить войти: при выключенном входе — нельзя */
  const canRequestLogin = computed(
    () => accountStatus.value?.state !== 'disabled',
  );

  /**
   * Что лист несёт, а импорт не переносит. Про заклинания — по возможностям
   * приложения: умеет оно отдавать компендиум — найдутся и те, которых сайт не
   * отдал.
   */
  const warnings = computed(() =>
    sheet.value
      ? collectWarnings(
          sheet.value,
          isSpellTransferSupported(props.api) ? 'pending' : 'unsupported',
        )
      : [],
  );

  const canImport = computed(
    () =>
      Boolean(sheet.value)
      && isHostSupported.value
      && !isImporting.value
      && !result.value
      && !updateResult.value,
  );

  /** Подпись главной кнопки */
  const submitLabel = computed(() => {
    if (isImporting.value) {
      return isUpdateMode.value ? 'Обновление…' : 'Импорт…';
    }

    return isUpdateMode.value ? 'Обновить актёра' : 'Импортировать';
  });

  /**
   * Подпись листа в списке.
   *
   * @param entry - лист в списке
   * @returns уровень, вид и классы
   */
  function describeSheet(entry: SiteSheetSummary): string {
    const details = describeSiteSheet(entry) || 'персонаж ещё не собран';
    const accessLabel = SITE_SHEET_ACCESS_LABELS[entry.access];

    return accessLabel ? `${details} · ${accessLabel}` : details;
  }

  /**
   * Что с листом в мире: импортирован ли и не отстал ли актёр.
   *
   * @param entry - лист в списке
   * @returns подпись или пустая строка, если актёра с листа в мире нет
   */
  function describeWorldState(entry: SiteSheetSummary): string {
    const actors = linkedActorsOf(entry.id);

    if (actors.length === 0) {
      return '';
    }

    const names = actors.map((actor) => actor.name).join(', ');
    const isOutdated = actors.some((actor) => isActorOutdated(actor, entry.version));

    return isOutdated
      ? `В мире: ${names} — лист обновился на сайте`
      : `В мире: ${names}`;
  }

  /**
   * Подпись актёра в выборе «обновить».
   *
   * @param actor - актёр мира
   * @returns имя и отметка, отстал ли он
   */
  function describeLinkedActor(actor: LinkedActor): string {
    const version = siteSheet.value?.version ?? 0;

    return isActorOutdated(actor, version)
      ? `Обновить «${actor.name}» — лист изменился на сайте`
      : `Обновить «${actor.name}» — изменений на сайте нет`;
  }

  /** Перечитывает актёров мира с пометками о листах. */
  function refreshLinkedActors(): void {
    linkedActors.value = findLinkedActors(props.api);
  }

  /**
   * Текст ошибки для пользователя.
   *
   * @param error - пойманная ошибка
   * @param fallback - что сказать, если у ошибки нет текста
   * @returns текст ошибки
   */
  function toErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error ? error.message : fallback;
  }

  /** Загружает список своих листов с сайта. */
  async function loadSheetList(): Promise<void> {
    if (!account) {
      return;
    }

    isLoadingSheets.value = true;
    loadError.value = null;

    try {
      siteSheets.value = await listSiteSheets(account);
    } catch (error) {
      siteSheets.value = [];
      loadError.value = toErrorMessage(error, 'Не удалось получить листы с сайта');
    } finally {
      isLoadingSheets.value = false;
    }
  }

  /** Перечитывает вход в аккаунт и, если можно, список листов. */
  async function refreshAccount(): Promise<void> {
    if (!account) {
      return;
    }

    accountStatus.value = await readAccountStatus(account);
    refreshLinkedActors();

    if (isAccountReady.value) {
      await loadSheetList();
    } else {
      siteSheets.value = [];
    }
  }

  /** Просит хост помочь войти в аккаунт. */
  function requestLogin(): void {
    account?.requestLogin();
  }

  /**
   * Загружает выбранный лист с сайта.
   *
   * @param entry - лист в списке
   */
  async function selectSheet(entry: SiteSheetSummary): Promise<void> {
    if (!account || loadingSheetId.value) {
      return;
    }

    loadingSheetId.value = entry.id;
    loadError.value = null;
    importError.value = null;
    result.value = null;
    updateResult.value = null;

    try {
      const loaded = await loadSiteSheet(account, entry.id);
      const linked = linkedActorsOf(loaded.id);

      siteSheet.value = loaded;
      // Уже импортированный лист по умолчанию обновляет актёра, и в первую
      // очередь того, кто отстал.
      updateTargetId.value =
        (linked.find((actor) => isActorOutdated(actor, loaded.version)) ?? linked[0])
          ?.id ?? null;
      sheet.value = loaded.sheet;
      summary.value = summarizeSheet(loaded.sheet);
      options.value.name = loaded.sheet.name;
    } catch (error) {
      sheet.value = null;
      siteSheet.value = null;
      summary.value = null;
      loadError.value = toErrorMessage(error, 'Не удалось загрузить лист');
    } finally {
      loadingSheetId.value = null;
    }
  }

  /** Возвращает к списку листов. */
  function backToList(): void {
    sheet.value = null;
    siteSheet.value = null;
    summary.value = null;
    importError.value = null;
    result.value = null;
    updateResult.value = null;
    refreshLinkedActors();
  }

  /**
   * Выбирает, что сделать с листом: обновить актёра или создать нового.
   *
   * @param actorId - актёр, которого обновить; null — создать нового
   */
  function selectUpdateTarget(actorId: string | null): void {
    updateTargetId.value = actorId;
  }

  onMounted(async () => {
    accountHookId =
      props.api.hooks?.on(ACCOUNT_CHANGED_HOOK, () => {
        void refreshAccount();
      }) ?? null;

    try {
      const stored = await props.api.settings.get(moduleId.value, SETTINGS_KEY);

      if (stored && typeof stored === 'object') {
        options.value = { ...options.value, ...stored };
        // Имя не переносим между импортами: оно всегда своё у персонажа.
        options.value.name = '';
      }
    } catch {
      // Настроек ещё нет или их не отдали — работаем со значениями по умолчанию.
    }

    await refreshAccount();
  });

  onBeforeUnmount(() => {
    if (accountHookId !== null) {
      props.api.hooks?.off(accountHookId);
    }
  });

  /**
   * Запоминает настройки импорта на будущее.
   *
   * Настройки модуля общие на мир, и записывает их сервер только от мастера.
   * Импортировать же может и игрок (право мира «Создание персонажей»), поэтому
   * у игрока запись пропускается: иначе каждый его импорт оставлял бы
   * необработанный отказ «Недостаточно прав». Сбой записи у мастера тоже не
   * повод портить сообщение об успешном импорте — настройки лишь удобство.
   */
  function rememberOptions(): void {
    if (!props.api.scene.isGM()) {
      return;
    }

    props.api.settings
      .set(moduleId.value, SETTINGS_KEY, { ...options.value, name: '' })
      .catch(() => {
        // Не сохранилось — в следующий раз мастер увидит значения по умолчанию.
      });
  }

  /**
   * Лист на сайте для пометки актёра.
   *
   * @param loaded - загруженный лист
   * @returns источник для `link/sheetLink`
   */
  function toSheetSource(loaded: SiteSheet): SheetSource {
    return {
      sheetId: loaded.id,
      version: loaded.version,
      updatedAt: loaded.updatedAt,
      avatarUrl: loaded.sheet.avatarUrl,
    };
  }

  /**
   * Обновляет выбранного актёра по загруженному листу.
   *
   * @param loaded - загруженный лист
   * @param target - актёр мира
   */
  async function startUpdate(loaded: SiteSheet, target: LinkedActor): Promise<void> {
    const updated = await runUpdate(props.api, target, loaded.sheet, toSheetSource(loaded), {
      keepHitPoints: keepHitPoints.value,
    });

    updateResult.value = updated;

    props.api.notifications.success(
      'Персонаж обновлён',
      `${updated.actorName}: черт — ${updated.featureCount}, `
        + `предметов — ${updated.itemCount}, `
        + `заклинаний — ${updated.spellCount}`,
    );
  }

  /** Запускает импорт или обновление с текущими настройками. */
  async function startImport(): Promise<void> {
    const loaded = siteSheet.value;

    if (!loaded || !canImport.value) {
      return;
    }

    isImporting.value = true;
    importError.value = null;

    try {
      const target = selectedLinkedActors.value.find(
        (actor) => actor.id === updateTargetId.value,
      );

      if (target) {
        await startUpdate(loaded, target);

        return;
      }

      const imported = await runImport(
        props.api,
        loaded.sheet,
        options.value,
        toSheetSource(loaded),
      );

      result.value = imported;

      props.api.notifications.success(
        'Персонаж импортирован',
        `${imported.actorName}: черт — ${imported.featureCount}, `
          + `предметов — ${imported.itemCount}, `
          + `заклинаний — ${imported.spellCount}`,
      );

      rememberOptions();
    } catch (error) {
      const failure = isUpdateMode.value ? 'Обновление не удалось' : 'Импорт не удался';

      importError.value = toErrorMessage(error, failure);

      props.api.notifications.error(failure, importError.value);
    } finally {
      isImporting.value = false;
    }
  }
</script>

<template>
  <div class="ci-root">
    <p
      v-if="!isHostSupported"
      class="ci-alert ci-alert--error"
    >
      {{ HOST_TOO_OLD_MESSAGE }}
    </p>

    <p
      v-if="!isSystemMatching"
      class="ci-alert ci-alert--warning"
    >
      Лист собран для системы «{{ TARGET_SYSTEM_ID }}», а мир запущен на другой.
      Импортированный персонаж может открыться неполным.
    </p>

    <p
      v-if="!account"
      class="ci-alert ci-alert--error"
    >
      {{ ACCOUNT_UNSUPPORTED_MESSAGE }}
    </p>

    <!-- Вход в аккаунт -->
    <div
      v-else-if="loginHint"
      class="ci-alert ci-alert--warning"
    >
      <p>{{ loginHint }}</p>

      <div class="ci-actions ci-actions--start">
        <button
          v-if="canRequestLogin"
          class="ci-button ci-button--primary"
          type="button"
          @click="requestLogin"
        >
          Войти
        </button>

        <button
          class="ci-button"
          type="button"
          @click="refreshAccount"
        >
          Проверить снова
        </button>
      </div>
    </div>

    <p
      v-if="isAccountReady && !summary && outdatedCount > 0"
      class="ci-alert ci-alert--warning"
    >
      Листы, изменившиеся на сайте после импорта: {{ outdatedCount }}. Выберите
      лист, чтобы обновить его персонажа в мире.
    </p>

    <!-- Листы с сайта -->
    <div
      v-else-if="isAccountReady && !summary"
      class="ci-sheets"
    >
      <p class="ci-sheets__hint">
        Листы персонажа аккаунта {{ accountStatus?.account }} на TTG Club — свои
        и присланные вам ссылкой «поделиться» (сохраните такой лист у себя на
        сайте). Выберите, кого импортировать.
      </p>

      <p
        v-if="isLoadingSheets"
        class="ci-sheets__hint"
      >
        Загружаем листы…
      </p>

      <p
        v-else-if="siteSheets.length === 0 && !loadError"
        class="ci-sheets__hint"
      >
        На сайте у вас ещё нет ни своих, ни присланных листов персонажа.
      </p>

      <template
        v-for="group in sheetGroups"
        :key="group.key"
      >
        <p class="ci-sheets__group">
          {{ group.title }}
        </p>

        <button
          v-for="entry in group.sheets"
          :key="entry.id"
          class="ci-sheet"
          type="button"
          :disabled="loadingSheetId !== null"
          @click="selectSheet(entry)"
        >
          <span class="ci-sheet__name">{{ entry.name }}</span>

          <span class="ci-sheet__meta">
            {{ loadingSheetId === entry.id ? 'Загружаем…' : describeSheet(entry) }}
          </span>

          <span
            v-if="describeWorldState(entry)"
            class="ci-sheet__world"
          >
            {{ describeWorldState(entry) }}
          </span>
        </button>
      </template>
    </div>

    <p
      v-if="loadError"
      class="ci-alert ci-alert--error"
    >
      {{ loadError }}
    </p>

    <!-- Сводка по листу -->
    <div
      v-if="summary"
      class="ci-summary"
    >
      <div class="ci-summary__row">
        <span class="ci-summary__key">Лист</span>

        <button
          class="ci-link"
          type="button"
          @click="backToList"
        >
          к списку листов
        </button>
      </div>

      <div class="ci-summary__row">
        <span class="ci-summary__key">Персонаж</span>

        <span class="ci-summary__value">
          {{ summary.name }}, {{ summary.level }} ур.
          <template v-if="summary.classes">— {{ summary.classes }}</template>
        </span>
      </div>

      <div class="ci-summary__row">
        <span class="ci-summary__key">Вид и предыстория</span>

        <span class="ci-summary__value">
          {{ summary.speciesName ?? 'вид не указан' }},
          {{ summary.backgroundName ?? 'предыстория не указана' }}
        </span>
      </div>

      <div class="ci-summary__row">
        <span class="ci-summary__key">Хиты</span>

        <span class="ci-summary__value">
          {{ summary.hitPointsCurrent }} / {{ summary.hitPointsMax }}
        </span>
      </div>

      <div class="ci-summary__row">
        <span class="ci-summary__key">Картинка</span>

        <span class="ci-summary__value">
          {{ summary.hasAvatar
            ? 'есть — станет токеном'
            : 'нет — задайте портрет на листе на сайте' }}
        </span>
      </div>

      <div class="ci-summary__row">
        <span class="ci-summary__key">Найдено</span>

        <span class="ci-summary__value">
          черт: {{ summary.featureCount }},
          предметов: {{ summary.itemCount }},
          счётчиков: {{ summary.counterCount }},
          языков: {{ summary.languageCount }}
        </span>
      </div>
    </div>

    <!-- Актёр с этого листа уже в мире -->
    <div
      v-if="summary && selectedLinkedActors.length > 0"
      class="ci-form"
    >
      <p class="ci-sheets__group">
        Этот лист уже импортирован
      </p>

      <label
        v-for="actor in selectedLinkedActors"
        :key="actor.id"
        class="ci-check"
      >
        <input
          type="radio"
          name="ci-update-target"
          :checked="updateTargetId === actor.id"
          @change="selectUpdateTarget(actor.id)"
        >
        <span>{{ describeLinkedActor(actor) }}</span>
      </label>

      <label class="ci-check">
        <input
          type="radio"
          name="ci-update-target"
          :checked="updateTargetId === null"
          @change="selectUpdateTarget(null)"
        >
        <span>Создать ещё одного актёра</span>
      </label>
    </div>

    <!-- Настройки обновления -->
    <div
      v-if="summary && isUpdateMode"
      class="ci-form"
    >
      <p class="ci-sheets__hint">
        Черты, предметы, заклинания и эффекты с листа заменятся свежими, а
        добавленное в VTTG останется. Имя, владельцы, видимость, заметки и вид
        фишки не меняются; настройки переноса — те же, что при импорте.
      </p>

      <label class="ci-check">
        <input
          v-model="keepHitPoints"
          type="checkbox"
        >
        <span>Оставить текущие хиты из VTTG</span>
      </label>
    </div>

    <!-- Настройки импорта -->
    <div
      v-if="summary && !isUpdateMode"
      class="ci-form"
    >
      <label class="ci-field">
        <span class="ci-field__label">Имя актёра</span>

        <input
          v-model="options.name"
          class="ci-input"
          type="text"
          placeholder="Имя персонажа"
        >
      </label>

      <label class="ci-check">
        <input
          v-model="options.importFeatures"
          type="checkbox"
        >
        <span>Черты и умения ({{ summary.featureCount }})</span>
      </label>

      <label class="ci-check">
        <input
          v-model="options.importInventory"
          type="checkbox"
        >
        <span>Инвентарь ({{ summary.itemCount }})</span>
      </label>

      <label class="ci-check">
        <input
          v-model="options.importPersonality"
          type="checkbox"
        >
        <span>Внешность и характер — в описание актёра</span>
      </label>

      <label
        v-if="summary.noteCount > 0"
        class="ci-check"
      >
        <input
          v-model="options.importNotes"
          type="checkbox"
        >
        <span>Заметки листа ({{ summary.noteCount }}) — в описание актёра</span>
      </label>

      <label class="ci-check">
        <input
          v-model="options.assignOwner"
          type="checkbox"
        >
        <span>Сделать меня владельцем персонажа</span>
      </label>

      <label class="ci-check">
        <input
          v-model="options.isPublic"
          type="checkbox"
        >
        <span>Виден остальным игрокам</span>
      </label>
    </div>

    <!-- Что не поедет -->
    <div
      v-if="warnings.length > 0"
      class="ci-alert ci-alert--info"
    >
      <p class="ci-alert__title">Перенесётся не всё:</p>

      <ul class="ci-list">
        <li
          v-for="warning in warnings"
          :key="warning"
        >
          {{ warning }}
        </li>
      </ul>
    </div>

    <p
      v-if="importError"
      class="ci-alert ci-alert--error"
    >
      {{ importError }}
    </p>

    <div
      v-if="result"
      class="ci-alert ci-alert--success"
    >
      Персонаж «{{ result.actorName }}» создан: черт — {{ result.featureCount }},
      предметов — {{ result.itemCount }}, заклинаний — {{ result.spellCount }}.
      Он уже в списке персонажей мира.

      <ul
        v-if="result.warnings.length > 0"
        class="ci-list"
      >
        <li
          v-for="warning in result.warnings"
          :key="warning"
        >
          {{ warning }}
        </li>
      </ul>
    </div>

    <div
      v-if="updateResult"
      class="ci-alert ci-alert--success"
    >
      Персонаж «{{ updateResult.actorName }}» обновлён: черт — {{ updateResult.featureCount }},
      предметов — {{ updateResult.itemCount }}, заклинаний — {{ updateResult.spellCount }}.

      <ul
        v-if="updateResult.warnings.length > 0"
        class="ci-list"
      >
        <li
          v-for="warning in updateResult.warnings"
          :key="warning"
        >
          {{ warning }}
        </li>
      </ul>
    </div>

    <div class="ci-actions">
      <button
        class="ci-button ci-button--primary"
        type="button"
        :disabled="!canImport"
        @click="startImport"
      >
        {{ submitLabel }}
      </button>
    </div>
  </div>
</template>

<style scoped>
  .ci-root {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 420px;
    max-width: 560px;
    font-size: 14px;
    color: var(--ui-text, #e5e7eb);
  }

  .ci-sheets {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 360px;
    overflow-y: auto;
  }

  .ci-sheets__hint {
    font-size: 12px;
    color: var(--ui-text-muted, #a1a1aa);
  }

  .ci-sheets__group {
    margin-top: 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--ui-text-muted, #a1a1aa);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .ci-sheet {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 12px;
    color: inherit;
    text-align: left;
    cursor: pointer;
    background-color: var(--ui-bg-elevated, rgb(255 255 255 / 4%));
    border: 1px solid transparent;
    border-radius: 10px;
    transition: border-color 0.15s ease;
  }

  .ci-sheet:hover:not(:disabled) {
    border-color: var(--ui-primary, #3b82f6);
  }

  .ci-sheet:disabled {
    cursor: wait;
    opacity: 0.6;
  }

  .ci-sheet__name {
    font-weight: 600;
  }

  .ci-sheet__world {
    font-size: 12px;
    color: var(--ui-primary, #3b82f6);
  }

  .ci-sheet__meta {
    font-size: 12px;
    color: var(--ui-text-muted, #a1a1aa);
  }

  .ci-link {
    padding: 0;
    color: var(--ui-primary, #3b82f6);
    cursor: pointer;
    background: none;
    border: none;
  }

  .ci-summary {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
    background-color: var(--ui-bg-elevated, rgb(255 255 255 / 4%));
    border-radius: 10px;
  }

  .ci-summary__row {
    display: flex;
    gap: 8px;
    align-items: baseline;
    justify-content: space-between;
  }

  .ci-summary__key {
    color: var(--ui-text-muted, #a1a1aa);
    white-space: nowrap;
  }

  .ci-summary__value {
    text-align: right;
  }

  .ci-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ci-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .ci-field__label {
    font-size: 12px;
    color: var(--ui-text-muted, #a1a1aa);
  }

  .ci-input {
    padding: 6px 10px;
    color: inherit;
    background-color: var(--ui-bg, rgb(0 0 0 / 20%));
    border: 1px solid var(--ui-border-accented, #52525b);
    border-radius: 8px;
  }

  .ci-check {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    cursor: pointer;
  }

  .ci-alert {
    padding: 8px 10px;
    font-size: 13px;
    border-radius: 8px;
  }

  .ci-alert__title {
    margin-bottom: 4px;
    font-weight: 600;
  }

  .ci-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 18px;
    list-style: disc;
  }

  .ci-alert--error {
    color: #fecaca;
    background-color: rgb(239 68 68 / 15%);
  }

  .ci-alert--warning {
    color: #fde68a;
    background-color: rgb(245 158 11 / 15%);
  }

  .ci-alert--info {
    color: #bfdbfe;
    background-color: rgb(59 130 246 / 15%);
  }

  .ci-alert--success {
    color: #bbf7d0;
    background-color: rgb(34 197 94 / 15%);
  }

  .ci-actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }

  .ci-actions--start {
    justify-content: flex-start;
    margin-top: 8px;
  }

  .ci-button {
    padding: 7px 16px;
    font-weight: 600;
    color: inherit;
    cursor: pointer;
    background-color: var(--ui-bg-elevated, rgb(255 255 255 / 8%));
    border: none;
    border-radius: 8px;
  }

  .ci-button--primary {
    color: #fff;
    background-color: var(--ui-primary, #3b82f6);
  }

  .ci-button:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
</style>

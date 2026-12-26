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
   * (`api.account`), а если сервер мира на сайт сходить не может — через вход
   * из самого мастера (`site/siteLogin`).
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
  import type { SiteSheet, SiteSheetSource, SiteSheetSummary } from '@/site/account';
  import type { PendingSiteLogin, SiteLogin } from '@/site/siteLogin';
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
  import { findLinkedActors, isActorOutdated } from '@/link/sheetLink';
  import { readImportDefaults, saveImportDefaults } from '@/settings/importDefaults';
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
  import {
    createSiteAccount,
    forgetSiteLogin,
    LOGIN_WINDOW_BLOCKED_MESSAGE,
    readSiteLogin,
    SiteLoginExpiredError,
    startSiteLogin,
  } from '@/site/siteLogin';

  const props = defineProps<{
    /** API модуля, выданное хостом */
    api: VttgModuleApi;
  }>();

  /** Событие хоста: вход в аккаунт TTG Club изменился */
  const ACCOUNT_CHANGED_HOOK = 'account:changed';

  /** Выбор «создать нового актёра» в списке «обновить» (id актёра таким не бывает) */
  const NEW_ACTOR_CHOICE = 'new-actor';

  /** Секция аккаунта хоста; null — приложение её не даёт */
  const account = getAccountApi(props.api);

  const accountStatus = ref<VttgAccountStatus | null>(null);
  /** Вход, выполненный из мастера; нужен, когда аккаунт хоста не готов */
  const siteLogin = ref<SiteLogin | null>(null);
  /** Окно сайта открыто, ждём возвращения */
  const isWaitingLogin = ref(false);
  const siteSheets = ref<SiteSheetSummary[]>([]);
  const isLoadingSheets = ref(false);
  const loadingSheetId = ref<string | null>(null);
  const sheet = ref<CharacterSheet | null>(null);
  const siteSheet = ref<SiteSheet | null>(null);
  const linkedActors = ref<LinkedActor[]>([]);
  /** Актёр, которого обновить; null — создать нового */
  const updateTargetId = ref<string | null>(null);
  /** Личные умолчания участника — последний его выбор */
  const storedDefaults = readImportDefaults(props.api);
  const keepHitPoints = ref(storedDefaults.keepHitPoints);
  const updateResult = ref<UpdateResult | null>(null);
  const summary = ref<SheetSummary | null>(null);
  const loadError = ref<string | null>(null);
  const importError = ref<string | null>(null);
  const isImporting = ref(false);
  const result = ref<ImportResult | null>(null);

  const options = ref<ImportOptions>({
    name: '',
    importFeatures: storedDefaults.importFeatures,
    importInventory: storedDefaults.importInventory,
    importPersonality: storedDefaults.importPersonality,
    importNotes: storedDefaults.importNotes,
    assignOwner: storedDefaults.assignOwner,
    isPublic: storedDefaults.isPublic,
  });

  /** ID подписки на смену входа — чтобы отписаться при закрытии окна */
  let accountHookId: number | null = null;

  /** Начатый вход на сайт — чтобы перестать ждать при закрытии окна */
  let pendingLogin: PendingSiteLogin | null = null;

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
    return linkedActors.value.filter((linked) => linked.link.sheetId === sheetId);
  }

  /** Сколько актёров мира отстали от своих листов на сайте */
  const outdatedCount = computed(
    () =>
      siteSheets.value.filter((entry) =>
        linkedActorsOf(entry.id).some((linked) =>
          isActorOutdated(linked, entry.version),
        ),
      ).length,
  );

  /** Актёры мира, импортированные с выбранного листа */
  const selectedLinkedActors = computed(() =>
    siteSheet.value ? linkedActorsOf(siteSheet.value.id) : [],
  );

  /** Обновляем актёра, а не создаём нового */
  const isUpdateMode = computed(() => updateTargetId.value !== null);

  /** Откуда брать листы: аккаунт хоста, вход из мастера или пока неоткуда */
  const sheetSource = computed<SiteSheetSource | null>(() => {
    if (accountStatus.value?.state === 'ready') {
      return account;
    }

    return siteLogin.value ? createSiteAccount(siteLogin.value) : null;
  });

  /** Можно ли брать листы с сайта */
  const isAccountReady = computed(() => sheetSource.value !== null);

  /** Чьи листы показаны */
  const accountName = computed(() =>
    accountStatus.value?.state === 'ready'
      ? accountStatus.value.account
      : siteLogin.value?.username,
  );

  /** Подсказка, как войти, — когда брать листы нельзя */
  const loginHint = computed(() => {
    const state = accountStatus.value?.state;

    return state && state !== 'ready' && !isAccountReady.value
      ? ACCOUNT_LOGIN_HINTS[state]
      : null;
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

    const names = actors.map((linked) => linked.actor.name).join(', ');
    const isOutdated = actors.some((linked) => isActorOutdated(linked, entry.version));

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
  function describeLinkedActor(linked: LinkedActor): string {
    const version = siteSheet.value?.version ?? 0;

    return isActorOutdated(linked, version)
      ? `Обновить «${linked.actor.name}» — лист изменился на сайте`
      : `Обновить «${linked.actor.name}» — изменений на сайте нет`;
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

  /**
   * Возвращает мастер к кнопке входа, если сайт больше не принимает вход.
   *
   * @param error - ошибка запроса к сайту
   */
  function forgetExpiredLogin(error: unknown): void {
    if (error instanceof SiteLoginExpiredError) {
      forgetSiteLogin();
      siteLogin.value = null;
    }
  }

  /** Загружает список своих листов с сайта. */
  async function loadSheetList(): Promise<void> {
    const source = sheetSource.value;

    if (!source) {
      return;
    }

    isLoadingSheets.value = true;
    loadError.value = null;

    try {
      siteSheets.value = await listSiteSheets(source);
    } catch (error) {
      siteSheets.value = [];
      forgetExpiredLogin(error);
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

    const status = await readAccountStatus(account);

    // Вход через аккаунт на установке выключен — из мастера тоже не входим.
    siteLogin.value =
      status.state === 'disabled'
        ? null
        : readSiteLogin(props.api.scene.getLoggedUserId());

    accountStatus.value = status;
    refreshLinkedActors();

    if (isAccountReady.value) {
      await loadSheetList();
    } else {
      siteSheets.value = [];
    }
  }

  /** Перестаёт ждать начатый вход. */
  function cancelPendingLogin(): void {
    pendingLogin?.cancel();
    pendingLogin = null;
    isWaitingLogin.value = false;
  }

  /** Открывает сайт, чтобы игрок разрешил читать свои листы. */
  function requestLogin(): void {
    cancelPendingLogin();
    loadError.value = null;

    pendingLogin = startSiteLogin(props.api.scene.getLoggedUserId(), (login) => {
      cancelPendingLogin();

      if (login) {
        void refreshAccount();
      } else {
        loadError.value = 'Вход не выполнен: сайт не дал доступа к листам.';
      }
    });

    isWaitingLogin.value = pendingLogin !== null;

    if (!pendingLogin) {
      loadError.value = LOGIN_WINDOW_BLOCKED_MESSAGE;
    }
  }

  /** Забывает вход из мастера: за этим экраном может играть и кто-то другой. */
  function logoutFromSite(): void {
    forgetSiteLogin();
    siteLogin.value = null;
    siteSheets.value = [];
    loadError.value = null;
  }

  /**
   * Загружает выбранный лист с сайта.
   *
   * @param entry - лист в списке
   */
  async function selectSheet(entry: SiteSheetSummary): Promise<void> {
    const source = sheetSource.value;

    if (!source || loadingSheetId.value) {
      return;
    }

    loadingSheetId.value = entry.id;
    loadError.value = null;
    importError.value = null;
    result.value = null;
    updateResult.value = null;

    try {
      const loaded = await loadSiteSheet(source, entry.id);
      const linked = linkedActorsOf(loaded.id);

      siteSheet.value = loaded;
      // Уже импортированный лист по умолчанию обновляет актёра, и в первую
      // очередь того, кто отстал.
      updateTargetId.value =
        (linked.find((entry) => isActorOutdated(entry, loaded.version)) ?? linked[0])
          ?.actor.id ?? null;
      sheet.value = loaded.sheet;
      summary.value = summarizeSheet(loaded.sheet);
      options.value.name = loaded.sheet.name;
    } catch (error) {
      sheet.value = null;
      siteSheet.value = null;
      summary.value = null;
      forgetExpiredLogin(error);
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

  /** Варианты «что сделать с листом»: обновить одного из актёров или создать нового */
  const updateTargetItems = computed(() => [
    ...selectedLinkedActors.value.map((linked) => ({
      value: linked.actor.id,
      label: describeLinkedActor(linked),
    })),
    { value: NEW_ACTOR_CHOICE, label: 'Создать ещё одного актёра' },
  ]);

  /** Выбор в `URadioGroup`: id актёра или `NEW_ACTOR_CHOICE` */
  const updateTargetChoice = computed({
    get: (): string => updateTargetId.value ?? NEW_ACTOR_CHOICE,
    set: (choice: string) => {
      updateTargetId.value = choice === NEW_ACTOR_CHOICE ? null : choice;
    },
  });

  /** Кнопки под подсказкой о входе: войти на сайт и проверить снова */
  const loginActions = computed(() => [
    ...(canRequestLogin.value
      ? [{ label: 'Войти в TTG Club', color: 'primary' as const, onClick: requestLogin }]
      : []),
    {
      label: 'Проверить снова',
      color: 'neutral' as const,
      variant: 'outline' as const,
      onClick: refreshAccount,
    },
  ]);

  onMounted(async () => {
    accountHookId =
      props.api.hooks?.on(ACCOUNT_CHANGED_HOOK, () => {
        void refreshAccount();
      }) ?? null;

    await refreshAccount();
  });

  onBeforeUnmount(() => {
    cancelPendingLogin();

    if (accountHookId !== null) {
      props.api.hooks?.off(accountHookId);
    }
  });

  /**
   * Запоминает выбор участника на будущее. Умолчания личные, поэтому их
   * сохраняет и игрок; имя не запоминается — оно своё у каждого персонажа.
   */
  function rememberOptions(): void {
    const { name: _name, ...defaults } = options.value;

    void saveImportDefaults(props.api, { ...defaults, keepHitPoints: keepHitPoints.value });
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
    rememberOptions();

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
        (linked) => linked.actor.id === updateTargetId.value,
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
    <UAlert
      v-if="!isHostSupported"
      color="error"
      variant="subtle"
      :description="HOST_TOO_OLD_MESSAGE"
    />

    <UAlert
      v-if="!isSystemMatching"
      color="warning"
      variant="subtle"
      :description="`Лист собран для системы «${TARGET_SYSTEM_ID}», а мир запущен на другой. Импортированный персонаж может открыться неполным.`"
    />

    <UAlert
      v-if="!account"
      color="error"
      variant="subtle"
      :description="ACCOUNT_UNSUPPORTED_MESSAGE"
    />

    <!-- Вход в аккаунт -->
    <UAlert
      v-else-if="loginHint"
      color="warning"
      variant="subtle"
      orientation="vertical"
      :description="loginHint"
      :actions="loginActions"
    />

    <p
      v-if="isWaitingLogin"
      class="ci-hint"
    >
      Разрешите доступ в открывшемся окне сайта — листы появятся здесь сами.
    </p>

    <UAlert
      v-if="isAccountReady && !summary && outdatedCount > 0"
      color="warning"
      variant="subtle"
      :description="`Листы, изменившиеся на сайте после импорта: ${outdatedCount}. Выберите лист, чтобы обновить его персонажа в мире.`"
    />

    <!-- Листы с сайта: показываются и под подсказкой об изменившихся листах -->
    <div
      v-if="isAccountReady && !summary"
      class="ci-sheets"
    >
      <p class="ci-hint">
        Листы персонажа аккаунта {{ accountName }} на TTG Club — свои
        и присланные вам ссылкой «поделиться» (сохраните такой лист у себя на
        сайте). Выберите, кого импортировать.
      </p>

      <UButton
        v-if="siteLogin && accountStatus?.state !== 'ready'"
        color="neutral"
        variant="link"
        size="sm"
        class="ci-logout"
        label="Выйти из TTG Club"
        @click.left.exact.prevent="logoutFromSite"
      />

      <div
        v-if="isLoadingSheets"
        class="ci-loading"
      >
        <USpinner size="sm" />
        <span class="ci-hint">Загружаем листы…</span>
      </div>

      <p
        v-else-if="siteSheets.length === 0 && !loadError"
        class="ci-hint"
      >
        На сайте у вас ещё нет ни своих, ни присланных листов персонажа.
      </p>

      <template
        v-for="group in sheetGroups"
        :key="group.key"
      >
        <p class="ci-group">
          {{ group.title }}
        </p>

        <UButton
          v-for="entry in group.sheets"
          :key="entry.id"
          color="neutral"
          variant="soft"
          block
          class="ci-sheet"
          :loading="loadingSheetId === entry.id"
          :disabled="loadingSheetId !== null"
          @click.left.exact.prevent="selectSheet(entry)"
        >
          <span class="ci-sheet__body">
            <span class="ci-sheet__name">{{ entry.name }}</span>

            <span class="ci-sheet__meta">{{ describeSheet(entry) }}</span>

            <span
              v-if="describeWorldState(entry)"
              class="ci-sheet__world"
            >
              {{ describeWorldState(entry) }}
            </span>
          </span>
        </UButton>
      </template>
    </div>

    <UAlert
      v-if="loadError"
      color="error"
      variant="subtle"
      :description="loadError"
    />

    <!-- Сводка по листу -->
    <div
      v-if="summary"
      class="ci-summary"
    >
      <div class="ci-summary__row">
        <span class="ci-summary__key">Лист</span>

        <UButton
          color="primary"
          variant="link"
          size="sm"
          icon="tabler:arrow-left"
          label="к списку листов"
          @click.left.exact.prevent="backToList"
        />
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
    <URadioGroup
      v-if="summary && selectedLinkedActors.length > 0"
      v-model="updateTargetChoice"
      legend="Этот лист уже импортирован"
      :items="updateTargetItems"
    />

    <!-- Настройки обновления -->
    <div
      v-if="summary && isUpdateMode"
      class="ci-form"
    >
      <p class="ci-hint">
        Черты, предметы, заклинания и эффекты с листа заменятся свежими, а
        добавленное в VTTG останется. Заметки заменятся, только если их не
        правили в VTTG. Имя, владельцы, видимость и вид фишки не меняются;
        настройки переноса — те же, что при импорте.
      </p>

      <UCheckbox
        v-model="keepHitPoints"
        label="Оставить текущие хиты из VTTG"
      />
    </div>

    <!-- Настройки импорта -->
    <div
      v-if="summary && !isUpdateMode"
      class="ci-form"
    >
      <UFormField label="Имя актёра">
        <UInput
          v-model="options.name"
          placeholder="Имя персонажа"
          class="ci-full-width"
        />
      </UFormField>

      <UCheckbox
        v-model="options.importFeatures"
        :label="`Черты и умения (${summary.featureCount})`"
      />

      <UCheckbox
        v-model="options.importInventory"
        :label="`Инвентарь (${summary.itemCount})`"
      />

      <UCheckbox
        v-model="options.importPersonality"
        label="Личность — мировоззрение, внешность и описание"
      />

      <UCheckbox
        v-if="summary.noteCount > 0"
        v-model="options.importNotes"
        :label="`Заметки листа (${summary.noteCount}) — во вкладку «Заметки»`"
      />

      <UCheckbox
        v-model="options.assignOwner"
        label="Сделать меня владельцем персонажа"
      />

      <UCheckbox
        v-model="options.isPublic"
        label="Виден остальным игрокам"
      />
    </div>

    <!-- Что не поедет -->
    <UAlert
      v-if="warnings.length > 0"
      color="info"
      variant="subtle"
      title="Перенесётся не всё:"
    >
      <template #description>
        <ul class="ci-list">
          <li
            v-for="warning in warnings"
            :key="warning"
          >
            {{ warning }}
          </li>
        </ul>
      </template>
    </UAlert>

    <UAlert
      v-if="importError"
      color="error"
      variant="subtle"
      :description="importError"
    />

    <UAlert
      v-if="result"
      color="success"
      variant="subtle"
      :title="`Персонаж «${result.actorName}» создан`"
    >
      <template #description>
        Черт — {{ result.featureCount }}, предметов — {{ result.itemCount }},
        заклинаний — {{ result.spellCount }}. Он уже в списке персонажей мира.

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
      </template>
    </UAlert>

    <UAlert
      v-if="updateResult"
      color="success"
      variant="subtle"
      :title="`Персонаж «${updateResult.actorName}» обновлён`"
    >
      <template #description>
        Черт — {{ updateResult.featureCount }}, предметов — {{ updateResult.itemCount }},
        заклинаний — {{ updateResult.spellCount }}.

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
      </template>
    </UAlert>

    <div class="ci-actions">
      <UButton
        color="primary"
        :label="submitLabel"
        :loading="isImporting"
        :disabled="!canImport"
        @click.left.exact.prevent="startImport"
      />
    </div>
  </div>
</template>

<style scoped>
  /*
   * Только раскладка: кнопки, поля, флажки и плашки — компоненты UI-набора
   * приложения (`UButton`, `UCheckbox`, `UAlert`…), они берут вид у темы.
   */
  .ci-root {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 420px;
    max-width: 560px;
    font-size: 14px;
  }

  .ci-sheets {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 360px;
    overflow-y: auto;
  }

  .ci-hint {
    font-size: 12px;
    color: var(--ui-text-muted);
  }

  .ci-logout {
    align-self: flex-start;
  }

  .ci-loading {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .ci-group {
    margin-top: 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--ui-text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .ci-sheet {
    justify-content: flex-start;
    text-align: left;
  }

  .ci-sheet__body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .ci-sheet__name {
    font-weight: 600;
  }

  .ci-sheet__meta {
    font-size: 12px;
    font-weight: 400;
    color: var(--ui-text-muted);
  }

  .ci-sheet__world {
    font-size: 12px;
    font-weight: 400;
    color: var(--ui-primary);
  }

  .ci-summary {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
    background-color: var(--ui-bg-elevated);
    border-radius: 10px;
  }

  .ci-summary__row {
    display: flex;
    gap: 8px;
    align-items: baseline;
    justify-content: space-between;
  }

  .ci-summary__key {
    color: var(--ui-text-muted);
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

  .ci-full-width {
    width: 100%;
  }

  .ci-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 18px;
    margin-top: 4px;
    list-style: disc;
  }

  .ci-actions {
    display: flex;
    justify-content: flex-end;
  }
</style>

<script setup lang="ts">
  /**
   * Отправка состояния персонажа из VTTG на лист TTG Club.
   *
   * Показывает, что на сайте сейчас и что станет, — по актёру в его текущем
   * виде, — и отправляет только изменившиеся поля. Состав персонажа (предметы,
   * заклинания, черты, уровни) обратно не идёт.
   */

  import type { LinkedActor } from '@/link/sheetLink';
  import type { StateChange } from '@/push/sheetState';
  import type { SiteSheet, SiteSheetAccess } from '@/site/account';
  import type { VttgAccountApi, VttgModuleApi } from '@/types/vttg';

  import { computed, ref } from 'vue';

  import { isActorOutdated } from '@/link/sheetLink';
  import {
    isPushSupported,
    PUSH_UNSUPPORTED_MESSAGE,
    readFreshTarget,
    runPush,
  } from '@/push/runPush';
  import { buildStatePush } from '@/push/sheetState';

  const props = defineProps<{
    /** API модуля, выданное хостом */
    api: VttgModuleApi;
    /** Секция аккаунта хоста */
    account: VttgAccountApi;
    /** Актёр, чьё состояние отправить */
    target: LinkedActor;
    /** Лист, только что загруженный с сайта */
    siteSheet: SiteSheet;
    /** Доступ к листу: присланный ссылкой меняет только хиты */
    access: SiteSheetAccess;
  }>();

  const emit = defineEmits<{
    /** Состояние записано на лист: пора перечитать его с сайта */
    pushed: [];
  }>();

  /** Счётчик «сравнить заново»: актёр в игре мог измениться */
  const compareRequest = ref(0);
  const isPushing = ref(false);
  const pushError = ref<string | null>(null);

  const isSupported = computed(() => isPushSupported(props.account));

  /** Сравнение актёра в его текущем виде с листом */
  const preview = computed(() => {
    // Зависимость от счётчика: кнопка «Сравнить заново» перечитывает актёра.
    void compareRequest.value;

    const fresh = readFreshTarget(props.api, props.target);

    return buildStatePush(
      props.siteSheet.sheet,
      fresh.actor.system,
      props.siteSheet.version,
      props.access,
    );
  });

  /** Лист менялся на сайте после импорта в этого актёра */
  const isSheetAhead = computed(() =>
    isActorOutdated(props.target, props.siteSheet.version),
  );

  const canPush = computed(
    () => isSupported.value && !isPushing.value && preview.value.changes.length > 0,
  );

  /**
   * Строка сравнения.
   *
   * @param change - изменение
   * @returns «Хиты: 45 → 28»
   */
  function describeChange(change: StateChange): string {
    return `${change.label}: ${change.from} → ${change.to}`;
  }

  /** Перечитывает актёра и сравнивает заново. */
  function compareAgain(): void {
    pushError.value = null;
    compareRequest.value += 1;
  }

  /** Отправляет изменившееся состояние на сайт. */
  async function push(): Promise<void> {
    if (!canPush.value) {
      return;
    }

    isPushing.value = true;
    pushError.value = null;

    try {
      const pushed = await runPush(
        props.api,
        props.account,
        props.target,
        props.siteSheet,
        props.access,
      );

      props.api.notifications.success(
        'Лист на сайте обновлён',
        `${pushed.actorName}: ${pushed.changes.map(describeChange).join('; ')}`,
      );

      emit('pushed');
    } catch (error) {
      pushError.value =
        error instanceof Error && error.message ? error.message : 'Не удалось отправить';
      props.api.notifications.error('Отправка на сайт не удалась', pushError.value);
    } finally {
      isPushing.value = false;
    }
  }
</script>

<template>
  <div class="ci-push">
    <p class="ci-push__title">
      Отправить на сайт
    </p>

    <UAlert
      v-if="!isSupported"
      color="neutral"
      variant="subtle"
      :description="PUSH_UNSUPPORTED_MESSAGE"
    />

    <template v-else>
      <p class="ci-push__hint">
        Состояние персонажа из VTTG — хиты, опыт, вдохновение, монеты, потраченные
        ячейки, кости хитов и заряды ресурсов — запишется в лист на сайте.
        Предметы, заклинания, черты и уровни на сайт не отправляются.
      </p>

      <UAlert
        v-if="isSheetAhead"
        color="warning"
        variant="subtle"
        description="Лист менялся на сайте после импорта. Отправка заменит на сайте только значения ниже, остальные правки сайта останутся."
      />

      <p
        v-if="preview.changes.length === 0 && preview.blocked.length === 0"
        class="ci-push__hint"
      >
        В VTTG и на сайте одно и то же — отправлять нечего.
      </p>

      <ul
        v-if="preview.changes.length > 0"
        class="ci-push__list"
      >
        <li
          v-for="change in preview.changes"
          :key="change.label"
        >
          {{ describeChange(change) }}
        </li>
      </ul>

      <UAlert
        v-if="preview.blocked.length > 0"
        color="neutral"
        variant="subtle"
        title="Лист прислан вам ссылкой: с него можно менять только хиты. Остальное отправит владелец листа:"
      >
        <template #description>
          <ul class="ci-push__list">
            <li
              v-for="change in preview.blocked"
              :key="change.label"
            >
              {{ describeChange(change) }}
            </li>
          </ul>
        </template>
      </UAlert>

      <UAlert
        v-if="preview.warnings.length > 0"
        color="info"
        variant="subtle"
      >
        <template #description>
          <ul class="ci-push__list">
            <li
              v-for="warning in preview.warnings"
              :key="warning"
            >
              {{ warning }}
            </li>
          </ul>
        </template>
      </UAlert>

      <UAlert
        v-if="pushError"
        color="error"
        variant="subtle"
        :description="pushError"
      />

      <div class="ci-push__actions">
        <UButton
          color="neutral"
          variant="ghost"
          icon="tabler:refresh"
          label="Сравнить заново"
          :disabled="isPushing"
          @click.left.exact.prevent="compareAgain"
        />

        <UButton
          color="neutral"
          variant="outline"
          icon="tabler:cloud-upload"
          label="Отправить на сайт"
          :loading="isPushing"
          :disabled="!canPush"
          @click.left.exact.prevent="push"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
  /* Только раскладка: вид элементов — у компонентов UI-набора приложения. */
  .ci-push {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--ui-border);
  }

  .ci-push__title {
    font-weight: 600;
  }

  .ci-push__hint {
    font-size: 12px;
    color: var(--ui-text-muted);
  }

  .ci-push__list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-left: 18px;
    list-style: disc;
  }

  .ci-push__actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }
</style>

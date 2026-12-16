<script setup lang="ts">
  /**
   * Кнопка модуля в левом тулбаре сцены — того же вида, что кнопки самого
   * тулбара: `UTooltip` с `UButton` из UI-набора приложения (теги глобальные,
   * модуль их не импортирует).
   *
   * Импорт персонажа доступен не только мастеру: сервер разрешает создание
   * актёров по праву мира `CREATE_ACTORS`, которое обычно есть и у игроков.
   * Поэтому кнопка видна всем — отказ, если права всё-таки нет, покажет сам
   * мастер импорта.
   */

  /** Подсказка и подпись кнопки */
  const BUTTON_LABEL = 'Импорт персонажа с листа TTG Club';

  /** Сторона и отступ подсказки — как у кнопок тулбара */
  const TOOLTIP_CONTENT = { side: 'right', sideOffset: 16 } as const;

  const emit = defineEmits<{
    /** Пользователь нажал кнопку */
    open: [];
  }>();

  /** Обрабатывает клик по кнопке. */
  function handleClick(): void {
    emit('open');
  }
</script>

<template>
  <UTooltip
    :text="BUTTON_LABEL"
    :content="TOOLTIP_CONTENT"
  >
    <UButton
      color="neutral"
      variant="ghost"
      size="lg"
      square
      icon="tabler:user-plus"
      :aria-label="BUTTON_LABEL"
      @click.left.exact.prevent="handleClick"
    />
  </UTooltip>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  watch,
  type CSSProperties,
} from 'vue'

export interface SelectOption {
  value: string
  label: string
  description?: string
  searchText?: string
  favorite?: boolean
  group?: string
  note?: string
}
const props = withDefaults(
  defineProps<{
    modelValue: string
    options: SelectOption[]
    label: string
    id?: string
    disabled?: boolean
    searchable?: boolean
    compact?: boolean
    placeholder?: string
    searchPlaceholder?: string
    emptyLabel?: string
  }>(),
  {
    disabled: false,
    searchable: false,
    compact: false,
    placeholder: '',
    searchPlaceholder: '',
    emptyLabel: '',
  },
)
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const uid = useId()
const listId = `${uid}-listbox`
const root = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const popup = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const opened = ref(false)
const query = ref('')
const activeIndex = ref(0)
const popupStyle = ref<CSSProperties>({})
const selected = computed(() => props.options.find((option) => option.value === props.modelValue))
const filtered = computed(() => {
  const text = query.value.normalize('NFKC').trim().toLocaleLowerCase()
  return text
    ? props.options.filter((option) =>
        `${option.value} ${option.label} ${option.description ?? ''} ${option.searchText ?? ''}`
          .normalize('NFKC')
          .toLocaleLowerCase()
          .includes(text),
      )
    : props.options
})
const activeId = computed(() =>
  opened.value && filtered.value[activeIndex.value]
    ? `${uid}-option-${activeIndex.value}`
    : undefined,
)
function position() {
  if (!opened.value || !trigger.value) return
  const rect = trigger.value.getBoundingClientRect()
  const viewport = window.visualViewport
  const leftEdge = (viewport?.offsetLeft ?? 0) + 16
  const rightEdge = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth) - 16
  const topEdge = (viewport?.offsetTop ?? 0) + 12
  const bottomEdge = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - 12
  const width = Math.min(Math.max(rect.width, props.searchable ? 320 : 180), rightEdge - leftEdge)
  const below = bottomEdge - rect.bottom - 8
  const above = rect.top - topEdge - 8
  const up = below < 280 && above > below
  const height = Math.min(props.searchable ? 400 : 260, Math.max(80, up ? above : below))
  popupStyle.value = {
    width: `${width}px`,
    left: `${Math.max(leftEdge, Math.min(rect.left, rightEdge - width))}px`,
    maxHeight: `${height}px`,
    ...(up ? { bottom: `${innerHeight - rect.top + 8}px` } : { top: `${rect.bottom + 8}px` }),
  }
}
function scrollActive() {
  document.getElementById(activeId.value ?? '')?.scrollIntoView({ block: 'nearest' })
}
async function openMenu(seed = '') {
  if (props.disabled || opened.value) return
  query.value = seed
  opened.value = true
  activeIndex.value = Math.max(
    0,
    filtered.value.findIndex((option) => option.value === props.modelValue),
  )
  position()
  await nextTick()
  if (props.searchable) search.value?.focus({ preventScroll: true })
  scrollActive()
}
function close(focus = false) {
  opened.value = false
  if (focus) trigger.value?.focus({ preventScroll: true })
}
function choose(option: SelectOption) {
  emit('update:modelValue', option.value)
  close(true)
}
function onKey(event: KeyboardEvent) {
  if (props.disabled) return
  if (event.key === 'Escape') {
    if (opened.value) {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    }
    return
  }
  if (event.key === 'Tab') {
    if (opened.value) close(true)
    return
  }
  if (!opened.value) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault()
      void openMenu()
    } else if (
      props.searchable &&
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault()
      void openMenu(event.key)
    }
    return
  }
  if (event.key === 'Enter' || (event.key === ' ' && !props.searchable)) {
    event.preventDefault()
    const option = filtered.value[activeIndex.value]
    if (option) choose(option)
    return
  }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    if (props.searchable && ['Home', 'End'].includes(event.key) && !event.ctrlKey) return
    event.preventDefault()
    const length = filtered.value.length
    if (!length) return
    activeIndex.value =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? length - 1
          : (activeIndex.value + (event.key === 'ArrowDown' ? 1 : -1) + length) % length
    void nextTick(scrollActive)
  } else if (!props.searchable && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
    const index = filtered.value.findIndex((option) =>
      option.label.toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()),
    )
    if (index >= 0) {
      activeIndex.value = index
      void nextTick(scrollActive)
    }
  }
}
function outside(event: Event) {
  const target = event.target as Node | null
  if (opened.value && !root.value?.contains(target) && !popup.value?.contains(target)) close()
}
function onScroll(event: Event) {
  if (!opened.value || (event.target instanceof Node && popup.value?.contains(event.target))) return
  const rect = trigger.value?.getBoundingClientRect()
  if (!rect || rect.bottom <= 0 || rect.top >= innerHeight) close()
  else position()
}
watch(
  query,
  () => {
    if (!opened.value) return
    activeIndex.value = 0
    void nextTick(scrollActive)
  },
  { flush: 'sync' },
)
watch(
  () => props.disabled,
  (value) => {
    if (value) close()
  },
)
onMounted(() => {
  document.addEventListener('pointerdown', outside)
  document.addEventListener('focusin', outside)
  window.addEventListener('resize', position)
  window.addEventListener('scroll', onScroll, true)
  window.visualViewport?.addEventListener('resize', position)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside)
  document.removeEventListener('focusin', outside)
  window.removeEventListener('resize', position)
  window.removeEventListener('scroll', onScroll, true)
  window.visualViewport?.removeEventListener('resize', position)
})
</script>

<template>
  <div ref="root" class="app-select" :class="{ 'is-open': opened, 'is-disabled': disabled }">
    <button
      :id="id ?? `${uid}-trigger`"
      ref="trigger"
      type="button"
      class="select-trigger"
      role="combobox"
      :aria-label="label"
      aria-haspopup="listbox"
      :aria-expanded="opened"
      :aria-controls="opened ? listId : undefined"
      :aria-activedescendant="!searchable ? activeId : undefined"
      :disabled="disabled"
      @click="opened ? close() : openMenu()"
      @keydown="onKey"
    >
      <span v-if="selected" class="select-value"
        ><strong>{{ selected.label }}</strong
        ><span v-if="selected.description && !compact" class="select-description">{{
          selected.description
        }}</span></span
      >
      <span v-else class="select-placeholder">{{ placeholder }}</span>
      <svg
        class="select-chevron"
        width="16"
        height="16"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="m5 7.5 5 5 5-5"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
    <Teleport to="body"
      ><div v-if="opened" ref="popup" class="select-popup" :style="popupStyle" @keydown="onKey">
        <div v-if="searchable" class="select-search">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" stroke-width="1.5" />
            <path
              d="m13 13 4 4"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            /></svg
          ><input
            ref="search"
            v-model="query"
            type="search"
            role="searchbox"
            :aria-label="searchPlaceholder"
            :placeholder="searchPlaceholder"
            :aria-controls="listId"
            :aria-activedescendant="activeId"
            autocomplete="off"
            spellcheck="false"
          />
        </div>
        <div :id="listId" class="select-options" role="listbox" :aria-label="label">
          <template v-for="(option, index) in filtered" :key="option.value">
            <div
              v-if="option.group && option.group !== filtered[index - 1]?.group"
              class="select-group"
              role="presentation"
            >
              {{ option.group }}
            </div>
            <button
              :id="`${uid}-option-${index}`"
              type="button"
              role="option"
              class="select-option"
              :class="{
                'is-active': activeIndex === index,
                'is-selected': option.value === modelValue,
              }"
              :aria-label="[option.label, option.description].filter(Boolean).join(' · ')"
              :aria-selected="option.value === modelValue"
              tabindex="-1"
              @pointermove="activeIndex = index"
              @click="choose(option)"
            >
              <span class="select-option-text"
                ><strong>{{ option.label }}</strong
                ><span v-if="option.description">{{ option.description }}</span
                ><small v-if="option.note">{{ option.note }}</small></span
              >
              <span v-if="option.favorite" class="select-favorite" aria-hidden="true">★</span
              ><span class="select-check" aria-hidden="true">{{
                option.value === modelValue ? '✓' : ''
              }}</span>
            </button>
          </template>
          <p v-if="!filtered.length" class="select-empty" role="status">{{ emptyLabel }}</p>
        </div>
      </div></Teleport
    >
  </div>
</template>

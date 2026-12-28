<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'

export interface ToastItem {
  id: string
  message: string
  kind: 'info' | 'success' | 'warning' | 'error' | 'loading'
  duration: number
  actionLabel?: string
}
const props = defineProps<{ items: ToastItem[]; label: string; closeLabel: string }>()
const emit = defineEmits<{ dismiss: [id: string]; action: [id: string] }>()
interface Clock {
  signature: string
  remaining: number
  started: number
  paused: Set<string>
  timer?: ReturnType<typeof setTimeout>
}
const clocks = new Map<string, Clock>()
function start(id: string, clock: Clock) {
  if (clock.paused.size || clock.remaining <= 0) return
  clock.started = Date.now()
  clock.timer = setTimeout(() => emit('dismiss', id), clock.remaining)
}
watch(
  () => props.items,
  (items) => {
    const ids = new Set(items.map((item) => item.id))
    for (const [id, clock] of clocks)
      if (!ids.has(id)) {
        clearTimeout(clock.timer)
        clocks.delete(id)
      }
    for (const item of items) {
      const signature = `${item.kind}:${item.message}:${item.duration}`
      if (clocks.get(item.id)?.signature === signature) continue
      clearTimeout(clocks.get(item.id)?.timer)
      const clock: Clock = { signature, remaining: item.duration, started: 0, paused: new Set() }
      clocks.set(item.id, clock)
      start(item.id, clock)
    }
  },
  { immediate: true },
)
function pause(id: string, reason: string) {
  const clock = clocks.get(id)
  if (!clock) return
  if (clock.timer) {
    clearTimeout(clock.timer)
    clock.timer = undefined
    clock.remaining = Math.max(1, clock.remaining - (Date.now() - clock.started))
  }
  clock.paused.add(reason)
}
function resume(id: string, reason: string) {
  const clock = clocks.get(id)
  if (!clock) return
  clock.paused.delete(reason)
  if (!clock.timer) start(id, clock)
}
function focusOut(id: string, event: FocusEvent) {
  if ((event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) return
  resume(id, 'focus')
}
onBeforeUnmount(() => {
  for (const clock of clocks.values()) clearTimeout(clock.timer)
})
</script>

<template>
  <Teleport to="body">
    <TransitionGroup name="toast" tag="section" class="toast-stack" :aria-label="label">
      <div
        v-for="item in items"
        :key="item.id"
        class="toast"
        :class="`toast--${item.kind}`"
        :role="item.kind === 'error' || item.kind === 'warning' ? 'alert' : 'status'"
        aria-atomic="true"
        @pointerenter="pause(item.id, 'pointer')"
        @pointerleave="resume(item.id, 'pointer')"
        @focusin="pause(item.id, 'focus')"
        @focusout="focusOut(item.id, $event)"
      >
        <span class="toast-icon" aria-hidden="true">{{
          item.kind === 'success'
            ? '✓'
            : item.kind === 'error' || item.kind === 'warning'
              ? '!'
              : item.kind === 'loading'
                ? '◌'
                : 'i'
        }}</span>
        <div class="toast-content">
          <p>{{ item.message }}</p>
          <button v-if="item.actionLabel" class="toast-action" @click="emit('action', item.id)">
            {{ item.actionLabel }}
          </button>
        </div>
        <button
          v-if="item.kind !== 'loading'"
          class="toast-close"
          :aria-label="closeLabel"
          @click="emit('dismiss', item.id)"
        >
          ×
        </button>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

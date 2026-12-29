<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, reactive, ref, watch, nextTick } from 'vue'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import RateChart from './components/RateChart.vue'
import ToastStack, { type ToastItem } from './components/ToastStack.vue'
import AppSelect, { type SelectOption } from './components/AppSelect.vue'
import catalogue from './currencies.json'
import { version } from '../package.json'
import { words, type Word } from './i18n'
import type { Currency, Frequency, Series, Settings, Backup, RangePreset } from './types'
import {
  aggregate,
  coverageGaps,
  historicalPair,
  shiftDate,
  dailyRows,
  isCovered,
  latestPair,
  monthsBefore,
  normalize,
  splitRange,
  statistics,
  today,
  validDate,
  yearsBefore,
} from './math'
import { ECB_SOURCE, fetchCurrencies, fetchRates } from './api'
import {
  defaults,
  mergeSeries,
  readLocal,
  restoreBackup,
  saveCurrencies,
  saveSeries,
  saveSettings,
  validateBackup,
  validateSettings,
} from './storage'
import { download, exportCsv, exportData } from './exports'

const settings = reactive<Settings>(defaults())
const currencies = ref<Currency[]>(catalogue)
const series = ref<Series[]>([])
const tab = ref<'overview' | 'local' | 'settings'>('overview')
const ready = ref(false)
const historyDate = ref('')
const checkedHistory = ref('')
const hidden = ref<string[]>([])
const viewName = ref('')
const selectedView = ref('')
const presets: RangePreset[] = ['1m', '3m', '1y', '5y', '10y', 'all']
const syncResult = ref('')
const lastSync = ref('')
let lastSyncAttempt = 0
const syncDescription = computed(() => {
  if (syncResult.value === 'failed') return t('fetchFailed')
  if (syncResult.value === 'storage') return t('cacheFailed')
  const [added, requests] = syncResult.value.split(':').map(Number)
  if (added) return tr('新增 ' + added + ' 条源数据观察值', added + ' new source observations')
  return requests
    ? tr('已检查来源，暂无新增观察值', 'Source checked. No new observations')
    : tr('本次使用现有缓存', 'Used existing cache')
})
const tr = (zh: string, en: string) => (settings.lang === 'zh' ? zh : en)
const savedViews = computed(() => settings.views ?? [])
async function saveView() {
  const name = viewName.value.trim()
  if (!name || (savedViews.value.length >= 30 && !savedViews.value.some((v) => v.name === name)))
    return
  const { base, quotes, from, to, frequency, mode, rangePreset } = settings
  settings.views = [
    ...savedViews.value.filter((v) => v.name !== name),
    {
      name,
      base,
      quotes: [...quotes],
      from,
      to,
      frequency,
      mode,
      rangePreset: rangePreset ?? null,
    },
  ]
  selectedView.value = name
  viewName.value = ''
  try {
    await saveSettings(settings)
    if (active) notice.value = 'viewSaved'
  } catch {
    if (active) storageWarning.value = true
  }
}
function loadView(name: string) {
  selectedView.value = name
  const view = savedViews.value.find((v) => v.name === name)
  if (!view) return
  const { base, quotes, from, to, frequency, mode, rangePreset } = view
  Object.assign(settings, { base, quotes: [...quotes], from, to, frequency, mode, rangePreset })
  hidden.value = []
  updateRollingRange()
  draftFrom.value = settings.from
  draftTo.value = settings.to
}
function deleteView() {
  settings.views = savedViews.value.filter((view) => view.name !== selectedView.value)
  selectedView.value = ''
}
function cancelView() {
  selectedView.value = ''
}
function viewSignature(
  view: Pick<Settings, 'base' | 'quotes' | 'from' | 'to' | 'frequency' | 'mode' | 'rangePreset'>,
) {
  return JSON.stringify([
    view.base,
    view.quotes,
    view.frequency,
    view.mode,
    view.rangePreset ?? [view.from, view.to],
  ])
}
watch(
  () => viewSignature(settings),
  (signature) => {
    const view = savedViews.value.find((item) => item.name === selectedView.value)
    if (view && viewSignature(view) !== signature) cancelView()
  },
)
function toggleCurve(code: string) {
  hidden.value = hidden.value.includes(code)
    ? hidden.value.filter((c) => c !== code)
    : [...hidden.value, code]
}
watch(
  () => [settings.converterBase, settings.converterQuote, historyDate.value],
  () => {
    checkedHistory.value = ''
  },
  { flush: 'sync' },
)
const busy = ref(false)
const online = ref(navigator.onLine)
const notice = ref<Word | null>(null)
const error = ref<Word | null>(null)
const storageWarning = ref(false)
const progress = ref('')
const amount = ref<number | string>(1000)
const selectedAdd = ref('')
const draftFrom = ref(settings.from)
const draftTo = ref(settings.to)
const chart = ref<InstanceType<typeof RateChart>>()
const fileInput = ref<HTMLInputElement>()
const zoom = ref<[number, number]>([0, 0])
const storageBytes = ref<number | null>(null)
const systemDark = ref(matchMedia('(prefers-color-scheme: dark)').matches)
const dark = computed(
  () => settings.theme === 'dark' || (settings.theme === 'system' && systemDark.value),
)
const t = (key: Word) => words[settings.lang][key]
const locale = computed(() => (settings.lang === 'zh' ? 'zh-CN' : 'en-US'))
const number = (v: number | null | undefined, max = 5) =>
  v == null ? '—' : new Intl.NumberFormat(locale.value, { maximumFractionDigits: max }).format(v)
const percent = (v: number | null | undefined) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${number(v, 2)}%`
const dateTime = (v?: string | null) =>
  v ? new Date(v).toLocaleString(locale.value, { hour12: false }) : t('never')
const currencyName = (code: string, language = locale.value) => {
  try {
    return new Intl.DisplayNames([language], { type: 'currency' }).of(code) || code
  } catch {
    return code
  }
}
const sortedCurrencies = computed(() =>
  [...currencies.value].sort(
    (a, b) =>
      Number(settings.favorites.includes(b.iso_code)) -
        Number(settings.favorites.includes(a.iso_code)) || a.iso_code.localeCompare(b.iso_code),
  ),
)
const codes = computed(() => new Set(currencies.value.map((c) => c.iso_code)))
const currencyOptions = computed<SelectOption[]>(() =>
  sortedCurrencies.value.map((c) => ({
    value: c.iso_code,
    label: c.iso_code,
    description: currencyName(c.iso_code),
    searchText: `${c.name} ${currencyName(c.iso_code, 'zh-CN')} ${currencyName(c.iso_code, 'en-US')}`,
    favorite: settings.favorites.includes(c.iso_code),
    group: t(settings.favorites.includes(c.iso_code) ? 'favorites' : 'allCurrencies'),
    note: discontinued(c.iso_code) ? t('historical') : undefined,
  })),
)
const dropdownLabels = computed(() => ({
  searchPlaceholder: t('searchCurrencies'),
  emptyLabel: t('noMatches'),
}))
const themeOptions = computed<SelectOption[]>(() =>
  ['light', 'dark', 'system'].map((value) => ({
    value,
    label: t(value as 'light' | 'dark' | 'system'),
  })),
)
const requiredCurrencies = computed(() =>
  [
    ...new Set([
      settings.base,
      ...settings.quotes,
      settings.converterBase,
      settings.converterQuote,
    ]),
  ].filter((c) => c !== 'EUR'),
)
const chartCurrencies = computed(() =>
  [...new Set([settings.base, ...settings.quotes])].filter((c) => c !== 'EUR'),
)
const rows = computed(() =>
  dailyRows(series.value, settings.base, settings.quotes, settings.from, settings.to),
)
const groups = computed(() => aggregate(rows.value, settings.frequency))
const normalized = computed(() => normalize(groups.value))
const visibleGroups = computed(() => groups.value.slice(zoom.value[0], zoom.value[1] + 1))
const visibleRows = computed(() => {
  const a = visibleGroups.value[0]
  const b = visibleGroups.value.at(-1)
  return a && b ? rows.value.filter((r) => r.date >= a.start && r.date <= b.end) : []
})
const stats = computed(() => settings.quotes.map((_, i) => statistics(visibleRows.value, i)))
const incomplete = computed(() =>
  chartCurrencies.value.some(
    (c) =>
      !isCovered(
        series.value.find((s) => s.currency === c)?.ranges ?? [],
        settings.from,
        settings.to,
      ),
  ),
)
const latest = computed(() =>
  settings.quotes.map((c) => latestPair(series.value, settings.base, c)),
)
const conversion = computed(() =>
  historyDate.value
    ? checkedHistory.value === historyDate.value
      ? historicalPair(
          series.value,
          settings.converterBase,
          settings.converterQuote,
          historyDate.value,
        )
      : null
    : latestPair(series.value, settings.converterBase, settings.converterQuote),
)
const validAmount = computed(
  () => amount.value !== '' && Number.isFinite(Number(amount.value)) && Number(amount.value) >= 0,
)
const converted = computed(() =>
  conversion.value &&
  validAmount.value &&
  Number.isFinite(Number(amount.value) * conversion.value.rate)
    ? Number(amount.value) * conversion.value.rate
    : null,
)
const cachedCount = computed(() => series.value.reduce((n, s) => n + s.observations.length, 0))
const allCachedSeries = computed(() =>
  [...new Set([...chartCurrencies.value, ...series.value.map((s) => s.currency)])]
    .sort()
    .map((currency) => ({
      currency,
      data: series.value.find((s) => s.currency === currency),
      meta: currencies.value.find((c) => c.iso_code === currency),
    })),
)
const visibleMissing = computed(() =>
  settings.quotes
    .map((c, i) => `${c}: ${visibleGroups.value.filter((g) => g.values[i] === null).length}`)
    .join(' · '),
)
const { offlineReady, needRefresh, updateServiceWorker } = useRegisterSW({
  onRegisterError: () => {
    /* Data persistence remains usable when SW is unavailable. */
  },
})
let controller: AbortController | undefined
let timer: ReturnType<typeof setInterval> | undefined
let settingsTimer: ReturnType<typeof setTimeout> | undefined
let active = true
let cacheWriteFailed = false

const toastItems = computed<ToastItem[]>(() => {
  const items: ToastItem[] = []
  if (!ready.value)
    items.push({ id: 'loading', message: t('loading'), kind: 'loading', duration: 0 })
  if (error.value)
    items.push({ id: 'error', message: t(error.value), kind: 'error', duration: 9000 })
  if (storageWarning.value)
    items.push({ id: 'storage', message: t('cacheFailed'), kind: 'warning', duration: 0 })
  if (notice.value)
    items.push({
      id: 'notice',
      message: notice.value === 'updated' ? syncDescription.value : t(notice.value),
      kind: notice.value === 'maxQuotes' || notice.value === 'offlineAction' ? 'info' : 'success',
      duration: 4500,
    })
  if (needRefresh.value)
    items.push({
      id: 'update',
      message: t('appUpdate'),
      kind: 'info',
      duration: 0,
      actionLabel: t('updateApp'),
    })
  else if (offlineReady.value)
    items.push({ id: 'offline', message: t('offlineReady'), kind: 'success', duration: 4500 })
  return items
})
function dismissToast(id: string) {
  if (id === 'error') error.value = null
  if (id === 'notice') notice.value = null
  if (id === 'storage') storageWarning.value = false
  if (id === 'update') needRefresh.value = false
  if (id === 'offline') offlineReady.value = false
}

watch(
  dark,
  (value) => {
    document.documentElement.dataset.theme = value ? 'dark' : 'light'
  },
  { immediate: true },
)
watch(
  () => settings.lang,
  (value) => {
    document.documentElement.lang = value === 'zh' ? 'zh-CN' : 'en'
    document.title = `FX Explorer · ${t('workspace')}`
  },
  { immediate: true },
)
watch(
  groups,
  (value) => {
    zoom.value = [0, Math.max(0, value.length - 1)]
  },
  { immediate: true },
)
watch(
  settings,
  () => {
    if (!ready.value) return
    clearTimeout(settingsTimer)
    settingsTimer = setTimeout(() => {
      saveSettings(settings).catch(() => {
        storageWarning.value = true
      })
    }, 250)
  },
  { deep: true },
)
watch(
  [
    () => settings.base,
    () => settings.quotes.join(','),
    () => settings.from,
    () => settings.to,
    () => settings.converterBase,
    () => settings.converterQuote,
  ],
  () => {
    if (ready.value && !busy.value && online.value) void sync(false, false)
  },
)
function staleDate(date: string | null | undefined) {
  return !!date && Date.parse(today()) - Date.parse(date) > 4 * 86400000
}
function discontinued(code: string) {
  const c = currencies.value.find((c) => c.iso_code === code)
  const lastPublished =
    currencies.value
      .map((c) => c.end_date)
      .sort()
      .at(-1) ?? today()
  return !!c && c.end_date < lastPublished
}
function toggleFavorite(code: string) {
  settings.favorites = settings.favorites.includes(code)
    ? settings.favorites.filter((c) => c !== code)
    : [...settings.favorites, code]
}
function changeBase(value: string) {
  const previous = settings.base
  settings.base = value
  if (settings.quotes.includes(value))
    settings.quotes = settings.quotes.map((c) => (c === value ? previous : c))
}
function removeQuote(code: string) {
  if (settings.quotes.length <= 1) {
    notice.value = 'maxQuotes'
    return
  }
  settings.quotes = settings.quotes.filter((c) => c !== code)
}
function addQuote() {
  if (selectedAdd.value && settings.quotes.length < 8) settings.quotes.push(selectedAdd.value)
  selectedAdd.value = ''
}
function applyDates() {
  if (
    !validDate(draftFrom.value) ||
    !validDate(draftTo.value) ||
    draftFrom.value < '1999-01-04' ||
    draftTo.value > today() ||
    draftFrom.value > draftTo.value
  ) {
    error.value = 'badDate'
    return
  }
  error.value = null
  settings.rangePreset = null
  settings.from = draftFrom.value
  settings.to = draftTo.value
}
function preset(value: RangePreset) {
  settings.rangePreset = value
  updateRollingRange()
}
function updateRollingRange() {
  const value = settings.rangePreset
  if (!value) return
  const dates = latest.value.flatMap((rate) => (rate?.date ? [rate.date] : []))
  settings.to = dates.sort().at(-1) ?? today()
  settings.from =
    value === 'all'
      ? '1999-01-04'
      : value.endsWith('m')
        ? monthsBefore(settings.to, parseInt(value))
        : yearsBefore(settings.to, parseInt(value))
  draftFrom.value = settings.from
  draftTo.value = settings.to
  error.value = null
}
async function persist() {
  try {
    await saveSeries(series.value)
    await updateStorageSize()
  } catch {
    storageWarning.value = true
    cacheWriteFailed = true
  }
}
async function updateStorageSize() {
  try {
    storageBytes.value = (await navigator.storage?.estimate())?.usage ?? null
  } catch {
    /* Optional browser estimate. */
  }
}
async function ingest(currencies: string[], from?: string, to?: string) {
  const batch = await fetchRates(currencies, from, to, controller?.signal)
  if (!active) return
  const updated = new Map(series.value.map((s) => [s.currency, s]))
  const fetchedAt = new Date().toISOString()
  for (const currency of currencies)
    updated.set(
      currency,
      mergeSeries(
        updated.get(currency),
        currency,
        batch.observations.get(currency) ?? [],
        from && to ? { from, to, fetchedAt } : undefined,
        !from,
      ),
    )
  const added = [...batch.observations].reduce((count, [code, observations]) => {
    const existing = new Set(
      series.value.find((item) => item.currency === code)?.observations.map((row) => row.date),
    )
    return (
      count +
      new Set(observations.filter((row) => !existing.has(row.date)).map((row) => row.date)).size
    )
  }, 0)
  series.value = [...updated.values()]
  await persist()
  return added
}
async function lookupHistory() {
  const date = historyDate.value
  if (!validDate(date) || date < '1999-01-04' || date > today() || busy.value) return
  const from = [shiftDate(date, -14), '1999-01-04'].sort().at(-1)!
  busy.value = true
  error.value = null
  try {
    if (online.value) {
      for (const code of new Set([settings.converterBase, settings.converterQuote])) {
        if (code === 'EUR' || settings.converterBase === settings.converterQuote) continue
        for (const gap of coverageGaps(
          series.value.find((item) => item.currency === code)?.ranges ?? [],
          from,
          date,
        ))
          await ingest([code], gap.from, gap.to)
      }
    }
    checkedHistory.value = date
  } catch {
    checkedHistory.value = date
    if (active) error.value = 'fetchFailed'
  } finally {
    busy.value = false
  }
}
async function sync(full: boolean, force: boolean, gapsOnly = false) {
  if (busy.value || !ready.value) return
  if (!online.value) {
    notice.value = 'offlineAction'
    return
  }
  lastSyncAttempt = Date.now()
  busy.value = true
  error.value = null
  notice.value = null
  cacheWriteFailed = false
  controller = new AbortController()
  try {
    let added = 0
    let requests = 0
    const latestDue = requiredCurrencies.value.filter(
      (c) =>
        force ||
        !series.value.find((s) => s.currency === c)?.latest ||
        Date.now() - Date.parse(series.value.find((s) => s.currency === c)!.latest!.fetchedAt) >
          30 * 60000,
    )
    if (latestDue.length && !gapsOnly) {
      added += (await ingest(latestDue)) ?? 0
      requests++
    }
    updateRollingRange()
    const begin = full ? '1999-01-04' : settings.from
    const end = full || (settings.rangePreset && !gapsOnly) ? today() : settings.to
    const chunks = splitRange(begin, end)
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!
      progress.value = `${i + 1} / ${chunks.length}`
      const missing = chartCurrencies.value.filter(
        (c) =>
          force ||
          !isCovered(
            series.value.find((s) => s.currency === c)?.ranges ?? [],
            chunk.from,
            chunk.to,
          ),
      )
      if (force && missing.length) {
        added += (await ingest(missing, chunk.from, chunk.to)) ?? 0
        requests++
      } else {
        const batches = new Map<string, { from: string; to: string; currencies: string[] }>()
        for (const code of missing) {
          for (const gap of coverageGaps(
            series.value.find((item) => item.currency === code)?.ranges ?? [],
            chunk.from,
            chunk.to,
          )) {
            const key = gap.from + gap.to
            const batch = batches.get(key) ?? { ...gap, currencies: [] }
            batch.currencies.push(code)
            batches.set(key, batch)
          }
        }
        for (const batch of batches.values()) {
          added += (await ingest(batch.currencies, batch.from, batch.to)) ?? 0
          requests++
        }
      }
    }
    // Keep recent history fresh without repeatedly downloading older years.
    const recent = new Date(today() + 'T00:00:00Z')
    recent.setUTCDate(recent.getUTCDate() - 7)
    const recentFrom = recent.toISOString().slice(0, 10)
    if (!gapsOnly && !force && !full && end >= recentFrom && begin <= end) {
      const from = begin > recentFrom ? begin : recentFrom
      const due = chartCurrencies.value.filter(
        (c) =>
          !isCovered(
            series.value.find((s) => s.currency === c)?.ranges ?? [],
            from,
            end,
            30 * 60000,
          ),
      )
      if (due.length) {
        added += (await ingest(due, from, end)) ?? 0
        requests++
      }
    }
    lastSync.value = new Date().toISOString()
    syncResult.value = cacheWriteFailed ? 'storage' : String(added) + ':' + String(requests)
    if (full && !cacheWriteFailed) notice.value = 'historyReady'
    else if ((added || force || gapsOnly) && !cacheWriteFailed) notice.value = 'updated'
    // Catalogue refresh is optional and cannot invalidate already loaded rates.
    try {
      const list = await fetchCurrencies(controller.signal)
      currencies.value = list
      await saveCurrencies(list)
    } catch {
      /* Retain the shipped or cached ECB-only catalogue. */
    }
  } catch {
    syncResult.value = 'failed'
    lastSync.value = new Date().toISOString()
    if (active) error.value = 'fetchFailed'
  } finally {
    busy.value = false
    progress.value = ''
    controller = undefined
  }
}
function saveExport(kind: 'csv' | 'json' | 'png') {
  if (!visibleGroups.value.length) return
  if (kind === 'png') chart.value?.png()
  else {
    const data = exportData(
      settings.base,
      settings.quotes,
      visibleGroups.value,
      normalized.value.values.slice(zoom.value[0], zoom.value[1] + 1),
      rows.value,
      series.value,
      settings.frequency,
      settings.mode,
      normalized.value.base?.end ?? null,
    )
    download(
      new Blob([kind === 'csv' ? exportCsv(data) : JSON.stringify(data, null, 2)], {
        type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
      }),
      `FX-${settings.base}-${data.from}-${data.to}.${kind}`,
    )
  }
  notice.value = 'exported'
}
async function backup() {
  const value: Backup = {
    app: 'fx-explorer',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: JSON.parse(JSON.stringify(settings)),
    series: JSON.parse(JSON.stringify(series.value)),
  }
  download(
    new Blob([JSON.stringify(value)], { type: 'application/json' }),
    `FX-Explorer-backup-${today()}.json`,
  )
  notice.value = 'exported'
}
async function restore(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (busy.value) {
    input.value = ''
    return
  }
  busy.value = true
  error.value = null
  try {
    if (file.size > 50 * 1024 * 1024) throw new Error('Backup too large')
    const value = validateBackup(JSON.parse(await file.text()), codes.value)
    await restoreBackup(value)
    // Suppress query watchers during atomic restore; do not immediately overwrite imported data.
    ready.value = false
    series.value = value.series
    Object.assign(settings, value.settings)
    draftFrom.value = settings.from
    draftTo.value = settings.to
    await nextTick()
    ready.value = true
    storageWarning.value = false
    notice.value = 'imported'
    await updateStorageSize()
  } catch {
    error.value = 'importFailed'
  } finally {
    input.value = ''
    busy.value = false
  }
}
function onOnline() {
  online.value = true
  if (settings.autoUpdate) void sync(false, false)
}
function onOffline() {
  online.value = false
}
function onSystemTheme(e: MediaQueryListEvent) {
  systemDark.value = e.matches
}
function onVisible() {
  if (
    document.visibilityState === 'visible' &&
    settings.autoUpdate &&
    ready.value &&
    Date.now() - lastSyncAttempt >= 30 * 60000
  )
    void sync(false, false)
}
onMounted(async () => {
  try {
    const saved = await readLocal()
    series.value = saved.series
    // The shipped ECB list remains the validation boundary for restored preferences.
    if (saved.settings) {
      try {
        Object.assign(settings, validateSettings(saved.settings, codes.value))
      } catch {
        /* Fall back to safe defaults after a corrupt settings record. */
      }
    }
    if (
      saved.currencies?.length &&
      saved.currencies.every(
        (c) => codes.value.has(c.iso_code) && validDate(c.start_date) && validDate(c.end_date),
      )
    )
      currencies.value = saved.currencies
    updateRollingRange()
    draftFrom.value = settings.from
    draftTo.value = settings.to
  } catch {
    storageWarning.value = true
  }
  await nextTick()
  ready.value = true
  await updateStorageSize()
  if (settings.autoUpdate) void sync(false, false)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  document.addEventListener('visibilitychange', onVisible)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', onSystemTheme)
  timer = setInterval(() => {
    if (document.visibilityState === 'visible' && settings.autoUpdate) void sync(false, false)
  }, 30 * 60000)
})
onBeforeUnmount(() => {
  active = false
  controller?.abort()
  clearInterval(timer)
  clearTimeout(settingsTimer)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
  document.removeEventListener('visibilitychange', onVisible)
  matchMedia('(prefers-color-scheme: dark)').removeEventListener('change', onSystemTheme)
})
</script>

<template>
  <ToastStack
    :items="toastItems"
    :label="t('notifications')"
    :close-label="t('close')"
    @dismiss="dismissToast"
    @action="updateServiceWorker(true)"
  />
  <div class="app-shell">
    <aside class="sidebar">
      <a href="#" class="brand" @click.prevent="tab = 'overview'"
        ><img class="brand-symbol" src="/icon.svg" alt="" aria-hidden="true" /><span
          >FX Explorer<small>{{ t('workspace') }}</small></span
        ></a
      >
      <div class="nav-label">WORKSPACE</div>
      <nav :aria-label="t('workspace')">
        <button
          v-for="(item, i) in ['overview', 'local', 'settings'] as const"
          :key="item"
          :class="{ selected: tab === item }"
          :aria-label="t(item)"
          :aria-current="tab === item ? 'page' : undefined"
          @click="tab = item"
        >
          <span class="nav-icon">{{ ['▥', '▤', '⚙'][i] }}</span>{{ t(item)
          }}<span v-if="tab === item" class="nav-dot"></span>
        </button>
      </nav>
      <div class="sidebar-watchlist">
        <div class="nav-label">
          {{ t('favorites') }}
          <span>{{ settings.favorites.length.toString().padStart(2, '0') }}</span>
        </div>
        <div v-for="code in settings.favorites" :key="code" class="watch-row">
          <span class="currency-symbol">{{ code.slice(0, 2) }}</span><span
            >{{ code }}<small>{{ currencyName(code) }}</small></span
          ><button
            class="icon-button star"
            :aria-label="`${t('unfavorite')} ${code}`"
            @click="toggleFavorite(code)"
          >
            ★
          </button>
        </div>
      </div>
      <div class="sidebar-bottom">
        <span class="status-dot"></span> {{ t('support') }}
        <p>{{ t('version') }} · v{{ version }}</p>
      </div>
    </aside>
    <div class="main-shell">
      <header class="topbar">
        <div class="breadcrumb">
          WORKSPACE <span>/</span> <strong>{{ t(tab) }}</strong>
        </div>
        <div class="top-actions">
          <span class="connection" :class="{ disconnected: !online }"
            ><span class="status-dot"></span>{{ online ? t('online') : t('offline') }}</span
          ><button
            class="text-button"
            @click="settings.lang = settings.lang === 'zh' ? 'en' : 'zh'"
          >
            {{ settings.lang === 'zh' ? 'EN' : '中文' }}</button
          ><button
            class="icon-button theme-toggle"
            :aria-label="t(dark ? 'light' : 'dark')"
            @click="settings.theme = dark ? 'light' : 'dark'"
          >
            {{ dark ? '☀' : '◐' }}</button
          ><span class="avatar">ME</span>
        </div>
      </header>
      <main>
        <template v-if="tab === 'overview'">
          <section class="page-heading">
            <div>
              <div class="eyebrow">CURRENCY INSIGHTS</div>
              <h1>{{ t('tagline') }}</h1>
              <p>{{ t('description') }}</p>
            </div>
            <button
              class="primary"
              :aria-label="t(busy ? 'updating' : 'refresh')"
              :disabled="busy || !ready || !online"
              @click="sync(false, true)"
            >
              <span :class="{ spinning: busy }">↻</span> {{ t(busy ? 'updating' : 'refresh')
              }}<small v-if="progress">{{ progress }}</small>
            </button>
          </section>
          <section class="pair-controls">
            <label class="base-control"
              ><span>{{ t('base') }}</span
              ><AppSelect
                :model-value="settings.base"
                :disabled="busy"
                :label="t('base')"
                :options="currencyOptions"
                searchable
                v-bind="dropdownLabels"
                @update:model-value="changeBase" /></label
            ><span class="control-divider"></span>
            <div class="compare-control">
              <span class="field-label">{{ t('compare') }}</span>
              <div class="currency-chips">
                <span v-for="(code, i) in settings.quotes" :key="code" class="currency-chip"
                  ><i :class="`series-${i}`"></i>{{ code
                  }}<button
                    :disabled="busy || settings.quotes.length === 1"
                    :aria-label="`${t('close')} ${code}`"
                    @click="removeQuote(code)"
                  >
                    ×
                  </button></span
                ><AppSelect
                  v-model="selectedAdd"
                  :label="t('addCurrency')"
                  :placeholder="`＋ ${t('addCurrency')}`"
                  :disabled="busy || settings.quotes.length >= 8"
                  class="add-select"
                  :options="
                    currencyOptions.filter(
                      (c) => c.value !== settings.base && !settings.quotes.includes(c.value),
                    )
                  "
                  searchable
                  v-bind="dropdownLabels"
                  @update:model-value="addQuote"
                />
              </div>
            </div>
          </section>
          <section class="quotes-grid" :aria-label="t('dailyReference')">
            <article v-for="(code, i) in settings.quotes" :key="code" class="quote-card">
              <div class="quote-top">
                <span><i :class="`series-${i}`"></i>{{ settings.base }} / {{ code }}</span
                ><button
                  class="icon-button star"
                  :class="{ starred: settings.favorites.includes(code) }"
                  :aria-label="`${t(settings.favorites.includes(code) ? 'unfavorite' : 'favorite')} ${code}`"
                  @click="toggleFavorite(code)"
                >
                  {{ settings.favorites.includes(code) ? '★' : '☆' }}
                </button>
              </div>
              <div class="quote-value">
                <span>{{ number(latest[i]?.rate, 5) }}</span><small>{{ code }}</small>
              </div>
              <div class="quote-bottom">
                <span>{{ latest[i]?.date ?? t('noData') }}</span><span class="reference-tag"
                  >ECB</span
                >
              </div>
              <p v-if="latest[i] && staleDate(latest[i]!.date)" class="small warning-text">
                {{ t('stale') }}
              </p>
              <p class="quote-retrieved">
                {{ t('lastChecked') }} ·
                {{ latest[i] ? dateTime(latest[i]?.fetchedAt) : t('never') }}
              </p>
            </article>
          </section>
          <section class="panel chart-panel">
            <div class="panel-heading">
              <div>
                <h2>
                  {{ t('movement') }} <span class="subtle-tag">{{ settings.base }}</span>
                </h2>
                <p>
                  {{ t(settings.mode === 'index' ? 'indexNote' : 'valueUnits') }}
                  <span v-if="settings.mode === 'index' && normalized.base" class="base-date">{{
                    normalized.base.end
                  }}</span>
                </p>
              </div>
              <div class="segmented">
                <button
                  :class="{ active: settings.mode === 'index' }"
                  @click="settings.mode = 'index'"
                >
                  {{ t('index') }}</button><button
                  :class="{ active: settings.mode === 'raw' }"
                  @click="settings.mode = 'raw'"
                >
                  {{ t('raw') }}
                </button>
              </div>
            </div>
            <div class="chart-toolbar">
              <div class="presets">
                <button
                  v-for="r in presets"
                  :aria-pressed="settings.rangePreset === r"
                  :key="r"
                  :disabled="busy"
                  @click="preset(r)"
                >
                  {{ r === 'all' ? t('all') : r.toUpperCase() }}
                </button>
              </div>
              <div class="date-fields">
                <input
                  v-model="draftFrom"
                  type="date"
                  min="1999-01-04"
                  :max="today()"
                  :aria-label="t('from')"
                  :disabled="busy"
                  @keydown.enter="applyDates"
                /><span>—</span
                ><input
                  v-model="draftTo"
                  type="date"
                  min="1999-01-04"
                  :max="today()"
                  :aria-label="t('to')"
                  :disabled="busy"
                  @keydown.enter="applyDates"
                /><button :disabled="busy" @click="applyDates">{{ t('apply') }}</button>
              </div>
            </div>
            <div class="view-controls">
              <AppSelect
                :label="tr('已保存视图', 'Saved views')"
                :placeholder="tr('自定义视图', 'Custom view')"
                :model-value="selectedView"
                :options="[
                  ...(selectedView
                    ? [{ value: '', label: tr('自定义视图', 'Custom view') }]
                    : []),
                  ...savedViews.map((v) => ({ value: v.name, label: v.name })),
                ]"
                :empty-label="t('noMatches')"
                :disabled="busy"
                @update:model-value="loadView"
              />
              <input
                v-model="viewName"
                maxlength="60"
                :aria-label="tr('视图名称', 'View name')"
                :placeholder="tr('视图名称', 'View name')"
                @keydown.enter="saveView"
              />
              <button :disabled="!viewName.trim()" @click="saveView">
                {{ tr('保存视图', 'Save view') }}
              </button>
              <button v-if="selectedView" :disabled="busy" @click="deleteView">
                {{ tr('删除已选视图', 'Delete selected view') }}
              </button>
            </div>
            <div class="chart-subtoolbar">
              <div class="chart-legend">
                <button
                  v-for="(code, i) in settings.quotes"
                  :key="code"
                  :aria-pressed="!hidden.includes(code)"
                  @click="toggleCurve(code)"
                >
                  <i :class="`series-${i}`"></i>{{ settings.base }}/{{ code }}
                </button>
              </div>
              <div class="segmented compact">
                <button
                  v-for="frequency in ['day', 'week', 'month', 'year'] as Frequency[]"
                  :key="frequency"
                  :class="{ active: settings.frequency === frequency }"
                  @click="settings.frequency = frequency"
                >
                  {{ t(frequency) }}
                </button>
              </div>
            </div>
            <p v-if="incomplete" class="inline-warning">
              {{ t('partial') }}
              <button :disabled="busy || !online" @click="sync(false, false, true)">
                {{ tr('补下载缺口', 'Download missing ranges') }}
              </button>
            </p>
            <p v-if="lastSync" class="sync-detail">
              {{ dateTime(lastSync) }} · {{ syncDescription }}
            </p>
            <p
              v-if="settings.mode === 'index' && !normalized.base && groups.length"
              class="inline-warning"
            >
              {{ t('noBase') }}
            </p>
            <RateChart
              v-if="groups.length"
              ref="chart"
              :groups="groups"
              :indexed="normalized.values"
              :hidden="hidden"
              :quotes="settings.quotes"
              :base="settings.base"
              :mode="settings.mode"
              :frequency="settings.frequency"
              :dark="dark"
              :lang="settings.lang"
              :window="zoom"
              :index-base="normalized.base?.end ?? null"
              @zoom="(lo, hi) => (zoom = [lo, hi])"
            />
            <div v-else class="chart-empty">
              <span>⌁</span>
              <p>{{ busy ? t('updating') : t('empty') }}</p>
            </div>
            <div class="chart-footer">
              <div>
                <span v-if="visibleGroups.length"
                  >{{ visibleGroups[0]?.start }} — {{ visibleGroups.at(-1)?.end
                  }}<span class="muted"> · {{ visibleGroups.length }} {{ t('points') }}</span></span
                ><small>{{ t('chartHint') }}</small>
              </div>
              <div class="export-buttons">
                <button :disabled="!groups.length" @click="chart?.reset()">
                  ↺ {{ t('reset') }}</button
                ><button
                  v-for="kind in ['csv', 'json', 'png'] as const"
                  :key="kind"
                  :disabled="!groups.length"
                  @click="saveExport(kind)"
                >
                  ↓ {{ kind.toUpperCase() }}
                </button>
              </div>
            </div>
          </section>
          <div class="lower-grid">
            <section class="panel statistics-panel">
              <div class="panel-heading">
                <div>
                  <h2>{{ t('statistics') }}</h2>
                  <p>{{ t('statsNote') }}</p>
                </div>
                <span class="small muted">{{ t('selectedRange') }}</span>
              </div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{{ t('pair') }}</th>
                      <th
                        v-for="key in [
                          'first',
                          'last',
                          'high',
                          'low',
                          'mean',
                          'change',
                          'count',
                        ] as const"
                        :key="key"
                      >
                        {{ t(key) }}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(code, i) in settings.quotes" :key="code">
                      <td><i :class="`series-${i}`"></i>{{ settings.base }}/{{ code }}</td>
                      <td
                        v-for="key in ['first', 'last', 'high', 'low', 'mean'] as const"
                        :key="key"
                      >
                        {{ number(stats[i]?.[key], 4) }}
                      </td>
                      <td :class="stats[i] && stats[i]!.change >= 0 ? 'positive' : 'negative'">
                        {{ percent(stats[i]?.change) }}
                      </td>
                      <td>{{ stats[i]?.count ?? 0 }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="table-note">{{ t('missing') }} · {{ visibleMissing }}</p>
            </section>
            <section class="panel converter-panel">
              <div class="panel-heading">
                <h2>{{ t('converter') }}</h2>
                <span class="converter-symbol">⇄</span>
              </div>
              <label class="field-label" for="amount">{{ t('amount') }}</label>
              <div class="amount-field">
                <input
                  id="amount"
                  v-model="amount"
                  type="number"
                  min="0"
                  step="any"
                  inputmode="decimal"
                /><AppSelect
                  v-model="settings.converterBase"
                  :disabled="busy"
                  :label="`${t('converter')} ${t('base')}`"
                  :options="currencyOptions"
                  searchable
                  compact
                  v-bind="dropdownLabels"
                />
              </div>
              <div class="converter-arrow">
                <span></span
                ><button
                  class="icon-button"
                  :disabled="busy"
                  :aria-label="t('swap')"
                  @click="
                    [settings.converterBase, settings.converterQuote] = [
                      settings.converterQuote,
                      settings.converterBase,
                    ]
                  "
                >
                  ⇅</button
                ><span></span>
              </div>
              <div class="result-label">
                <span class="field-label">{{ t('result') }}</span><AppSelect
                  v-model="settings.converterQuote"
                  :disabled="busy"
                  :label="`${t('converter')} ${t('currency')}`"
                  :options="currencyOptions"
                  searchable
                  compact
                  v-bind="dropdownLabels"
                />
              </div>
              <div class="historical-conversion">
                <label for="conversion-date">{{
                  tr('历史日期（留空使用最新）', 'Historical date (blank for latest)')
                }}</label>
                <input
                  id="conversion-date"
                  v-model="historyDate"
                  type="date"
                  min="1999-01-04"
                  :max="today()"
                  :disabled="busy"
                />
                <button
                  :disabled="
                    busy || !historyDate || historyDate < '1999-01-04' || historyDate > today()
                  "
                  @click="lookupHistory"
                >
                  {{ tr('查询', 'Look up') }}
                </button>
                <p v-if="historyDate && checkedHistory === historyDate" class="small">
                  {{
                    conversion?.date
                      ? tr('实际观察日期', 'Observation used') + ' · ' + conversion.date
                      : conversion
                        ? t('identity')
                        : tr(
                            '所选日期及此前 14 天没有可用的同日观察值',
                            'No matching observations on or within 14 days before the selected date',
                          )
                  }}
                </p>
              </div>
              <output class="converter-result"
                >{{ number(converted, 2) }}<small>{{ settings.converterQuote }}</small></output
              >
              <p class="small" v-if="conversion">
                1 {{ settings.converterBase }} = {{ number(conversion.rate, 6) }}
                {{ settings.converterQuote }}<br />{{ conversion.date ?? t('identity') }}<br /><span
                  class="muted"
                  >{{ t('lastChecked') }} · {{ dateTime(conversion.fetchedAt) }}</span
                >
              </p>
              <p v-if="!validAmount" class="small warning-text">{{ t('amountError') }}</p>
              <p
                v-if="!historyDate && conversion && staleDate(conversion.date)"
                class="small warning-text"
              >
                {{ t('historicalQuote') }}
              </p>
              <p v-if="!historyDate && !conversion" class="small warning-text">
                {{ t('sameDate') }}
              </p>
              <p class="converter-note">
                {{
                  historyDate
                    ? tr(
                        '按所选日期或此前最近的同日 ECB 参考价换算。',
                        'Uses ECB observations on or before the selected date.',
                      )
                    : t('converterNote')
                }}
              </p>
            </section>
          </div>
          <section class="source-panel">
            <span class="source-mark">ⓘ</span>
            <div>
              <h3>{{ t('methodology') }}</h3>
              <p>{{ t('methodologyText') }}</p>
              <details>
                <summary>{{ t('viewSource') }}</summary>
                <p>{{ t('crossNote') }}</p>
                <p>{{ t('aggregationNote') }}</p>
                <p>{{ t('missingNote') }}</p>
                <p>
                  {{ t('transport') }}:
                  {{
                    [
                      ...new Set(
                        series
                          .filter((s) => chartCurrencies.includes(s.currency))
                          .flatMap((s) => s.observations.map((o) => o.via)),
                      ),
                    ].join(' / ') || '—'
                  }}
                </p>
                <a :href="ECB_SOURCE" target="_blank" rel="noopener">{{ t('original') }} ↗</a> ·
                <a href="https://frankfurter.dev/" target="_blank" rel="noopener"
                  >{{ t('api') }} ↗</a
                >
                <div class="table-wrap">
                  <table class="coverage-table">
                    <thead>
                      <tr>
                        <th>{{ t('currency') }}</th>
                        <th>{{ t('published') }}</th>
                        <th>{{ t('available') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="c in allCachedSeries.filter((c) =>
                          chartCurrencies.includes(c.currency),
                        )"
                        :key="c.currency"
                      >
                        <td>{{ c.currency }}</td>
                        <td>{{ c.meta?.start_date }} — {{ c.meta?.end_date }}</td>
                        <td>
                          {{ c.data?.observations[0]?.date ?? '—' }} —
                          {{ c.data?.observations.at(-1)?.date ?? '—' }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
            <span class="source-badge">ECB<br /><small>REFERENCE DATA</small></span>
          </section>
        </template>
        <template v-else-if="tab === 'local'">
          <section class="page-heading">
            <div>
              <div class="eyebrow">LOCAL LIBRARY</div>
              <h1>{{ t('cacheTitle') }}</h1>
              <p>{{ t('cacheDescription') }}</p>
            </div>
            <span class="large-counter"
              >{{ number(cachedCount, 0) }}<small>{{ t('records') }}</small></span
            >
          </section>
          <section class="panel library-actions">
            <div>
              <h2>{{ t('fullHistory') }}</h2>
              <p>{{ t('downloadNote') }}</p>
              <p class="small">{{ settings.base }} / {{ settings.quotes.join(' · ') }}</p>
            </div>
            <button class="primary" :disabled="busy || !ready || !online" @click="sync(true, true)">
              {{ t(busy ? 'updating' : 'downloadHistory') }} {{ progress }}
            </button>
          </section>
          <section class="panel">
            <div class="panel-heading">
              <h2>{{ t('local') }}</h2>
              <span class="small muted"
                >{{ t('storageUsage') }} ·
                {{
                  storageBytes === null ? '—' : `${number(storageBytes / 1024 / 1024, 2)} MB`
                }}</span
              >
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{{ t('currency') }}</th>
                    <th>{{ t('records') }}</th>
                    <th>{{ t('available') }}</th>
                    <th>{{ t('recent') }}</th>
                    <th>{{ t('status') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="c in allCachedSeries" :key="c.currency">
                    <td>
                      {{ c.currency }} <span class="muted">{{ currencyName(c.currency) }}</span>
                    </td>
                    <td>{{ number(c.data?.observations.length ?? 0, 0) }}</td>
                    <td>
                      {{ c.data?.observations[0]?.date ?? '—' }} —
                      {{ c.data?.observations.at(-1)?.date ?? '—' }}
                    </td>
                    <td>{{ c.data?.latest?.date ?? t('cachedOnly') }}</td>
                    <td>
                      <span class="subtle-tag">{{
                        t(discontinued(c.currency) ? 'historical' : 'current')
                      }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <details class="coverage-details">
              <summary>{{ t('covered') }}</summary>
              <div v-for="c in allCachedSeries" :key="c.currency">
                <strong>{{ c.currency }}</strong>
                <p v-for="r in c.data?.ranges" :key="r.from + r.to">
                  {{ r.from }} — {{ r.to }} · {{ dateTime(r.fetchedAt) }}
                </p>
              </div>
            </details>
          </section>
          <section class="panel backup-panel">
            <div>
              <h2>{{ t('backup') }} / {{ t('restore') }}</h2>
              <p>{{ t('backupNote') }}</p>
              <p class="small muted">{{ t('backupRestored') }}</p>
            </div>
            <div class="backup-buttons">
              <button :disabled="busy || !ready" @click="backup">↓ {{ t('backup') }}</button
              ><button :disabled="busy || !ready" @click="fileInput?.click()">
                ↑ {{ t('restore') }}</button
              ><input
                ref="fileInput"
                class="hidden"
                type="file"
                accept=".json,application/json"
                :aria-label="t('restore')"
                @change="restore"
              />
            </div>
          </section>
        </template>
        <template v-else>
          <section class="page-heading">
            <div>
              <div class="eyebrow">MAKE IT YOURS</div>
              <h1>{{ t('settings') }}</h1>
              <p>{{ t('privacy') }}</p>
            </div>
          </section>
          <section class="panel settings-panel">
            <div class="setting-row">
              <label for="language">{{ t('language') }}</label><AppSelect
                id="language"
                v-model="settings.lang"
                :label="t('language')"
                :options="[
                  { value: 'zh', label: '简体中文' },
                  { value: 'en', label: 'English' },
                ]"
                v-bind="dropdownLabels"
              />
            </div>
            <div class="setting-row">
              <label for="theme">{{ t('theme') }}</label><AppSelect
                id="theme"
                v-model="settings.theme"
                :label="t('theme')"
                :options="themeOptions"
                v-bind="dropdownLabels"
              />
            </div>
            <div class="setting-row">
              <div>
                <label for="auto-update">{{ t('autoUpdate') }}</label>
                <p>{{ t('autoNote') }}</p>
              </div>
              <input
                id="auto-update"
                v-model="settings.autoUpdate"
                type="checkbox"
                class="switch"
              />
            </div>
          </section>
          <section class="panel favorites-panel">
            <h2>{{ t('favorites') }}</h2>
            <div class="favorite-grid">
              <button
                v-for="c in currencies"
                :key="c.iso_code"
                :class="{ active: settings.favorites.includes(c.iso_code) }"
                :aria-pressed="settings.favorites.includes(c.iso_code)"
                @click="toggleFavorite(c.iso_code)"
              >
                <span>{{ settings.favorites.includes(c.iso_code) ? '★' : '☆' }}</span>{{ c.iso_code
                }}<small>{{ currencyName(c.iso_code) }}</small>
              </button>
            </div>
          </section>
        </template>
        <footer class="main-footer">
          <span>FX Explorer <span class="footer-separator">/</span> {{ t('dailyReference') }}</span
          ><span>{{ t('privacy') }}</span>
        </footer>
      </main>
    </div>
  </div>
</template>

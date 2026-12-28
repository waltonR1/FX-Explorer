<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  LegendComponent,
  TitleComponent,
  AriaComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'
import type { Frequency, Group, Mode } from '../types'
echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  LegendComponent,
  TitleComponent,
  AriaComponent,
  CanvasRenderer,
])
const props = defineProps<{
  groups: Group[]
  indexed: (number | null)[][]
  quotes: string[]
  base: string
  mode: Mode
  frequency: Frequency
  dark: boolean
  lang: 'zh' | 'en'
  window: [number, number]
  indexBase: string | null
}>()
const emit = defineEmits<{ zoom: [lo: number, hi: number] }>()
const element = ref<HTMLDivElement>()
let chart: echarts.ECharts | undefined
let observer: ResizeObserver | undefined
const colors = [
  '#3f8068',
  '#ca9256',
  '#6b83b1',
  '#a17897',
  '#5ca3a3',
  '#b4a045',
  '#d07b7b',
  '#878a9c',
]
function render() {
  if (!element.value) return
  if (!chart) {
    chart = echarts.init(element.value, undefined, { renderer: 'canvas' })
    chart.on('datazoom', () => {
      const z = (chart!.getOption().dataZoom as { start: number; end: number }[])[0]!
      emit(
        'zoom',
        Math.max(0, Math.ceil((z.start / 100) * (props.groups.length - 1) - 1e-8)),
        Math.min(
          props.groups.length - 1,
          Math.floor((z.end / 100) * (props.groups.length - 1) + 1e-8),
        ),
      )
    })
  }
  const panel = props.dark ? '#17211e' : '#ffffff'
  const text = props.dark ? '#cdd9d1' : '#4e6058'
  const line = props.dark ? '#2b3932' : '#e9eee8'
  const separate = props.mode === 'raw' && props.quotes.length > 2
  const count = separate ? props.quotes.length : 1
  element.value.style.height = `${separate ? 90 + count * 150 : 410}px`
  chart.resize()
  const values = props.mode === 'index' ? props.indexed : props.groups.map((g) => g.values)
  const grids = Array.from({ length: count }, (_, i) => ({
    left: 60,
    right: !separate && props.mode === 'raw' && props.quotes.length === 2 ? 60 : 24,
    top: separate ? 35 + i * 150 : 32,
    height: separate ? 110 : undefined,
    bottom: separate ? undefined : 76,
  }))
  const xAxis = grids.map((_, i) => ({
    type: 'category' as const,
    gridIndex: i,
    boundaryGap: false,
    data: props.groups.map((g) => g.end),
    axisLine: { lineStyle: { color: line } },
    axisTick: { show: false },
    axisLabel: {
      show: i === count - 1,
      color: text,
      hideOverlap: true,
      formatter: (v: string) => (props.groups.length > 350 ? v.slice(0, 7) : v),
    },
  }))
  const axisCount = separate ? count : props.mode === 'raw' ? props.quotes.length : 1
  const yAxis = Array.from({ length: axisCount }, (_, i) => ({
    type: 'value' as const,
    gridIndex: separate ? i : 0,
    scale: true,
    splitNumber: separate ? 2 : 5,
    name: props.mode === 'raw' ? props.quotes[i] : 'Index',
    nameTextStyle: { color: props.mode === 'raw' ? colors[i] : text },
    position: (!separate && i === 1 ? 'right' : 'left') as 'left' | 'right',
    axisLabel: {
      color: text,
      formatter: (v: number) =>
        new Intl.NumberFormat(props.lang, { maximumSignificantDigits: 5 }).format(v),
    },
    splitLine: { show: separate || i === 0, lineStyle: { color: line, type: 'dashed' as const } },
  }))
  const option: EChartsOption = {
    animation: false,
    backgroundColor: panel,
    color: colors,
    aria: { enabled: true },
    textStyle: { fontFamily: 'system-ui, sans-serif' },
    grid: grids,
    xAxis,
    yAxis,
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: panel,
      borderColor: line,
      textStyle: { color: text },
      formatter: (parameters: unknown) => {
        const items = parameters as { dataIndex: number }[]
        const i = items[0]?.dataIndex
        if (i === undefined) return ''
        const g = props.groups[i]
        if (!g) return ''
        const header = g.start === g.end ? g.end : `${g.start} — ${g.end}`
        return (
          `<b>${header}</b>` +
          props.quotes
            .map(
              (quote, j) =>
                `<br/><span style="color:${colors[j]}">●</span> ${props.base}/${quote}　${values[i]?.[j] == null ? '—' : Number(values[i]![j]).toLocaleString(props.lang, { maximumFractionDigits: 6 })}${props.mode === 'index' && g.values[j] != null ? ` <small>(${g.values[j]!.toFixed(5)})</small>` : ''}`,
            )
            .join('')
        )
      },
    },
    dataZoom: [
      {
        type: 'inside',
        xAxisIndex: xAxis.map((_, i) => i),
        filterMode: 'none',
        startValue: props.window[0],
        endValue: props.window[1],
        minValueSpan: 0,
      },
      {
        type: 'slider',
        xAxisIndex: xAxis.map((_, i) => i),
        filterMode: 'none',
        startValue: props.window[0],
        endValue: props.window[1],
        bottom: 14,
        height: 28,
        borderColor: line,
        backgroundColor: panel,
        fillerColor: props.dark ? '#a4cfb522' : '#3f806816',
        handleStyle: { color: '#3f8068' },
        textStyle: { color: text },
        dataBackground: { lineStyle: { color: '#a3bcae' }, areaStyle: { color: '#d4e2d8' } },
      },
    ],
    series: props.quotes.map((quote, i) => ({
      name: `${props.base}/${quote}`,
      type: 'line',
      xAxisIndex: separate ? i : 0,
      yAxisIndex: props.mode === 'raw' ? i : 0,
      data: values.map((row) => row[i]),
      showSymbol: props.groups.length <= 25,
      symbolSize: 5,
      connectNulls: false,
      lineStyle: { width: 2 },
      emphasis: { focus: 'series' },
      clip: true,
    })),
  }
  chart.setOption(option, { notMerge: true })
}
onMounted(() => {
  render()
  observer = new ResizeObserver(() => chart?.resize())
  observer.observe(element.value!)
})
watch(
  () => [
    props.groups,
    props.indexed,
    props.quotes.join(','),
    props.base,
    props.mode,
    props.dark,
    props.lang,
  ],
  render,
  { flush: 'post' },
)
onBeforeUnmount(() => {
  observer?.disconnect()
  chart?.dispose()
})
function reset() {
  chart?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })
  emit('zoom', 0, Math.max(0, props.groups.length - 1))
}
function png() {
  if (!chart || !element.value || !props.groups.length) return
  const first = props.groups[props.window[0]]
  const last = props.groups[props.window[1]]
  const text = props.dark ? '#cdd9d1' : '#4e6058'
  const el = document.createElement('div')
  el.style.cssText = `position:fixed;left:-10000px;width:${Math.max(800, element.value.clientWidth)}px;height:${element.value.clientHeight + 80}px`
  document.body.appendChild(el)
  const output = echarts.init(el, undefined, { renderer: 'canvas' })
  try {
    const option = chart.getOption()
    option.title = [
      {
        text: `${props.base} · ECB reference rates`,
        subtext: `${first?.start} — ${last?.end} · ${props.frequency} · ${props.mode}${props.mode === 'index' ? ` · Index base: ${props.indexBase}` : ''}`,
        left: 60,
        top: 10,
        textStyle: { fontSize: 15, color: text },
        subtextStyle: { fontSize: 10, color: text },
        itemGap: 6,
      },
    ]
    option.legend = [
      {
        data: props.quotes.map((c) => `${props.base}/${c}`),
        top: 57,
        left: 60,
        textStyle: { color: text, fontSize: 10 },
        itemWidth: 14,
        itemHeight: 7,
      },
    ]
    option.grid = (option.grid as { top: number }[]).map((g) => ({ ...g, top: g.top + 72 }))
    output.setOption(option)
    const a = document.createElement('a')
    a.download = `FX-${props.base}-${first?.start}-${last?.end}.png`
    a.href = output.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: props.dark ? '#17211e' : '#fff',
    })
    a.click()
  } finally {
    output.dispose()
    el.remove()
  }
}
defineExpose({ reset, png })
</script>

<template>
  <div
    ref="element"
    class="rate-chart"
    role="img"
    :aria-label="`${base} ${quotes.join(', ')} · ECB · ${mode}`"
  />
</template>

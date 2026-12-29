export type Transport = 'frankfurter' | 'ecb'
export type Frequency = 'day' | 'week' | 'month' | 'year'
export type Mode = 'raw' | 'index'
export interface Currency {
  iso_code: string
  name: string
  start_date: string
  end_date: string
}
export interface Observation {
  date: string
  rate: number
  via: Transport
  fetchedAt: string
}
export interface Coverage {
  from: string
  to: string
  fetchedAt: string
}
export interface Series {
  currency: string
  observations: Observation[]
  ranges: Coverage[]
  latest?: Observation
}
export type RangePreset = '1m' | '3m' | '1y' | '5y' | '10y' | 'all'
export interface AnalysisView {
  name: string
  base: string
  quotes: string[]
  from: string
  to: string
  frequency: Frequency
  mode: Mode
  rangePreset: RangePreset | null
}
export interface Settings {
  rangePreset?: RangePreset | null
  views?: AnalysisView[]
  lang: 'zh' | 'en'
  theme: 'light' | 'dark' | 'system'
  base: string
  quotes: string[]
  favorites: string[]
  from: string
  to: string
  frequency: Frequency
  mode: Mode
  autoUpdate: boolean
  converterBase: string
  converterQuote: string
}
export interface DailyRow {
  date: string
  values: (number | null)[]
}
export interface Group {
  start: string
  end: string
  values: (number | null)[]
  counts: number[]
}
export interface Backup {
  app: 'fx-explorer'
  schemaVersion: 1
  exportedAt: string
  settings: Settings
  series: Series[]
}

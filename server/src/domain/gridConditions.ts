// Grid carbon intensity from the Electrical Grid Conditions cluster (0x00A0).
//
// The source is whatever Matter endpoint is wired to the consumer unit's
// `grid_conditions` handle. Its CurrentConditions (attribute and
// CurrentConditionsChanged event) are recorded per 15-minute slot as "carbon"
// days, in gCO2e/kWh, the same way recorded Commodity Prices are: a slot that is
// over and already recorded keeps its value, so a replayed report can't rewrite
// history. ForecastConditions is held (and persisted) and fills slots still
// blank. The day JSON also prices the day's grid import in grams of CO2e.

import type { CarbonDay, Storage } from '../storage/types.js'
import { GRID_STREAM, TARIFF_SLOT_MINUTES, TARIFF_SLOTS } from '../storage/types.js'
import { dayStart, isValidDate, localDate, localMinuteOfDay, nowUnix } from '../util/time.js'
import type { Topology } from './topology.js'
import { toUnix } from './tariff.js'
import { log } from '../util/log.js'

export const GRID_CONDITIONS_CLUSTER = 0x00a0
export const GRID_CONDITIONS_BEHAVIOR = 'electricalGridConditions'
export const GRID_CONDITIONS_ATTRS = ['localGenerationAvailable', 'currentConditions', 'forecastConditions']

const FLUSH_DELAY_MS = 2000
const TICK_MS = 5 * 60 * 1000
const MAX_BACKFILL_S = 2 * 24 * 3600
const FORECAST_KEEP_S = 7 * 86400
const FORECAST_MAX = 1024
const FORECAST_DOC = 'carbon-forecast'

/** ThreeLevelEnum names, by value. */
const LEVELS = ['low', 'medium', 'high']

/** One ElectricalGridConditionsStruct, times in unix seconds; an open end is Infinity. */
export interface GridConditions {
  start: number
  end: number
  grid: number // gCO2e/kWh
  gridLevel: number // ThreeLevelEnum
  local: number
  localLevel: number
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null
const num = (v: unknown): number | undefined =>
  typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : undefined

/** Decode an ElectricalGridConditionsStruct (matter.js names); undefined if incomplete. */
export function decodeConditions(v: unknown): GridConditions | undefined {
  if (!isObj(v)) return undefined
  const start = num(v.periodStart)
  const grid = num(v.gridCarbonIntensity)
  if (start === undefined || grid === undefined) return undefined
  const end = num(v.periodEnd)
  const gridLevel = num(v.gridCarbonLevel) ?? 0
  return {
    start: toUnix(start),
    end: end === undefined ? Infinity : toUnix(end),
    grid,
    gridLevel,
    // Without local generation the local values equal the grid's.
    local: num(v.localCarbonIntensity) ?? grid,
    localLevel: num(v.localCarbonLevel) ?? gridLevel,
  }
}

/**
 * Held periods before `cut` stay; from `cut` on the incoming forecast replaces
 * them. Periods ending by `keepFrom` are dropped, the oldest beyond `max`.
 */
export function mergeConditions(held: GridConditions[], incoming: GridConditions[], cut: number, keepFrom: number, max: number): GridConditions[] {
  const out: GridConditions[] = []
  for (const h of held) {
    if (h.end <= keepFrom || h.start >= cut) continue
    out.push({ ...h, end: Math.min(h.end, cut) })
  }
  const sorted = [...incoming].sort((a, b) => a.start - b.start)
  for (let i = 0; i < sorted.length; i++) {
    const p = { ...sorted[i] }
    if (i + 1 < sorted.length) p.end = Math.min(p.end, sorted[i + 1].start)
    p.start = Math.max(p.start, cut)
    if (p.end > p.start) out.push(p)
  }
  return out.length > max ? out.slice(out.length - max) : out
}

const slotStart = (t: number) => t - (t % (TARIFF_SLOT_MINUTES * 60))

function slotOf(t: number): { date: string; slot: number } {
  return { date: localDate(t), slot: Math.trunc(localMinuteOfDay(t) / TARIFF_SLOT_MINUTES) }
}

const emptySlots = () => new Array<number | null>(TARIFF_SLOTS).fill(null)

interface ForecastDoc {
  periods: (Omit<GridConditions, 'end'> & { end: number | null })[]
}

export class GridConditionsService {
  #source: { nodeId: number; endpointId: number } | undefined
  #current: GridConditions | undefined
  #localGeneration: boolean | null = null
  #forecast: GridConditions[] = []
  #forecastDirty = false
  #pending = new Map<string, { grid: (number | null)[]; local: (number | null)[] }>()
  #flushTimer: NodeJS.Timeout | undefined
  #tickTimer: NodeJS.Timeout | undefined
  #fileLock: Promise<unknown> = Promise.resolve()
  /** Whether a Matter node currently has a live subscription. */
  isConnected: (nodeId: number) => boolean = () => false

  constructor(private storage: Storage) {}

  get source() {
    return this.#source
  }

  async load(): Promise<void> {
    const doc = await this.storage.documents.get<ForecastDoc>(FORECAST_DOC)
    if (!doc || !Array.isArray(doc.periods)) return
    this.#forecast = doc.periods.slice(0, FORECAST_MAX).map(p => ({ ...p, end: p.end === null ? Infinity : p.end }))
    log.info('carbon', `Loaded carbon forecast, ${this.#forecast.length} period(s)`)
  }

  /** Re-derive the source from the graph. Returns true if it changed. */
  refreshSource(topology: Topology): boolean {
    const next = topology.gridConditionsSource()
    const changed = next?.nodeId !== this.#source?.nodeId || next?.endpointId !== this.#source?.endpointId
    if (!changed) return false
    // The forecast came from the old source.
    if (this.#source) this.applyForecast([], true)
    this.#source = next
    this.#current = undefined
    this.#localGeneration = null
    log.info('carbon', next ? `Grid conditions source: node ${next.nodeId} endpoint ${next.endpointId}` : 'No grid conditions source assigned')
    return true
  }

  isSource(nodeId: number, endpointId: number): boolean {
    return this.#source?.nodeId === nodeId && this.#source?.endpointId === endpointId
  }

  /** Feed the latest Electrical Grid Conditions state of an endpoint (any subset of attributes). */
  onState(nodeId: number, endpointId: number, state: Obj): void {
    if (!this.isSource(nodeId, endpointId)) return
    if ('localGenerationAvailable' in state) {
      const v = state.localGenerationAvailable
      this.#localGeneration = typeof v === 'boolean' ? v : null
    }
    if ('currentConditions' in state) this.applyCurrent(state.currentConditions)
    if ('forecastConditions' in state && Array.isArray(state.forecastConditions)) {
      const periods = state.forecastConditions.map(decodeConditions).filter((p): p is GridConditions => p !== undefined)
      if (periods.length) this.applyForecast(periods)
    }
  }

  onEvent(nodeId: number, endpointId: number, eventName: string, payload: unknown): void {
    if (!this.isSource(nodeId, endpointId) || eventName.toLowerCase() !== 'currentconditionschanged') return
    if (isObj(payload)) this.applyCurrent(payload.currentConditions)
  }

  /** Make a conditions struct current and record the slots it covers; null clears it. */
  applyCurrent(v: unknown, now = nowUnix()): void {
    const c = decodeConditions(v)
    if (!this.#current || !c || c.start >= this.#current.start) this.#current = c
    if (c && this.stampPeriod(c, now)) {
      log.info('carbon', `Grid carbon intensity ${c.grid} g/kWh from ${c.start}`)
      this.scheduleFlush()
    }
  }

  /** Replace the forecast from the slot in progress on; `drop` with [] forgets it. */
  applyForecast(incoming: GridConditions[], drop = false, now = nowUnix()): void {
    if (!incoming.length && !drop) return
    this.#forecast = mergeConditions(this.#forecast, incoming, slotStart(now), now - FORECAST_KEEP_S, FORECAST_MAX)
    this.#forecastDirty = true
    this.scheduleFlush()
  }

  private stampSlot(t: number, c: GridConditions): void {
    const { date, slot } = slotOf(t)
    if (slot < 0 || slot >= TARIFF_SLOTS) return
    let day = this.#pending.get(date)
    if (!day) {
      day = { grid: emptySlots(), local: emptySlots() }
      this.#pending.set(date, day)
    }
    day.grid[slot] = c.grid
    day.local[slot] = c.local
  }

  /** Stamp every slot from the start up to the end or now. */
  stampPeriod(c: GridConditions, now = nowUnix()): boolean {
    const start = Math.max(c.start, now - MAX_BACKFILL_S)
    const end = Math.min(c.end, now)
    if (start > now || c.end <= start) return false
    let t = start
    do {
      this.stampSlot(t, c)
      t = slotStart(t) + TARIFF_SLOT_MINUTES * 60
    } while (t < end)
    return true
  }

  start(): void {
    this.#tickTimer = setInterval(() => this.tick(), TICK_MS)
  }

  stop(): void {
    clearInterval(this.#tickTimer)
    clearTimeout(this.#flushTimer)
  }

  private tick(now = nowUnix()): void {
    // An open-ended period only holds while the source could report a change.
    const c = this.#current
    const s = this.#source
    const subscribed = s !== undefined && this.isConnected(s.nodeId)
    if (c && (Number.isFinite(c.end) || subscribed) && c.start <= now && now < c.end) {
      this.stampSlot(now, c)
      this.scheduleFlush()
    }
  }

  private scheduleFlush(): void {
    clearTimeout(this.#flushTimer)
    this.#flushTimer = setTimeout(() => void this.flush(), FLUSH_DELAY_MS)
  }

  private withFileLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#fileLock.then(fn, fn)
    this.#fileLock = run.catch(() => undefined)
    return run
  }

  /** Merge the pending slots into the day records; a past slot already recorded keeps its value. */
  async flush(now = nowUnix()): Promise<void> {
    const pending = this.#pending
    this.#pending = new Map()
    if (this.#forecastDirty) {
      this.#forecastDirty = false
      const doc: ForecastDoc = { periods: this.#forecast.map(p => ({ ...p, end: Number.isFinite(p.end) ? p.end : null })) }
      await this.storage.documents.put(FORECAST_DOC, doc).catch(e => log.warn('carbon', `Cannot save the carbon forecast: ${(e as Error).message}`))
    }
    const atNow = slotOf(now)
    const before = slotOf(now - 5)
    await this.withFileLock(async () => {
      for (const [date, slots] of pending) {
        const existing = await this.storage.carbon.get(date)
        const out: CarbonDay = { version: 1, grid: existing ? [...existing.grid] : emptySlots(), local: existing ? [...existing.local] : emptySlots() }
        for (let i = 0; i < TARIFF_SLOTS; i++) {
          if (slots.grid[i] === null) continue
          const inProgress = (i === atNow.slot && date === atNow.date) || (i === before.slot && date === before.date)
          if (out.grid[i] === null || out.grid[i] === undefined || inProgress) {
            out.grid[i] = slots.grid[i]
            out.local[i] = slots.local[i]
          }
        }
        await this.storage.carbon.put(date, out)
      }
    })
  }

  private forecastAt(t: number): GridConditions | undefined {
    for (const p of this.#forecast) if (t >= p.start && t < p.end) return p
    return undefined
  }

  /** A day's intensities: recorded, then the forecast for slots still blank (`filled`). */
  async loadDay(date: string): Promise<{ grid: (number | null)[]; local: (number | null)[]; filled: boolean[] }> {
    const filled = new Array<boolean>(TARIFF_SLOTS).fill(false)
    if (!isValidDate(date)) return { grid: emptySlots(), local: emptySlots(), filled }
    const rec = await this.storage.carbon.get(date)
    const grid = rec ? [...rec.grid] : emptySlots()
    const local = rec ? [...rec.local] : emptySlots()
    // Pending slots not flushed yet.
    const p = this.#pending.get(date)
    if (p) for (let i = 0; i < TARIFF_SLOTS; i++) if (p.grid[i] !== null && grid[i] === null) [grid[i], local[i]] = [p.grid[i], p.local[i]]
    const [y, m, d] = date.split('-').map(Number)
    for (let i = 0; i < TARIFF_SLOTS; i++) {
      if (grid[i] !== null && grid[i] !== undefined) continue
      const t = Math.floor(new Date(y, m - 1, d, 0, i * TARIFF_SLOT_MINUTES).getTime() / 1000)
      const f = this.forecastAt(t)
      if (!f) continue
      grid[i] = f.grid
      local[i] = f.local
      filled[i] = true
    }
    return { grid, local, filled }
  }

  /**
   * Grams of CO2e of the day's grid import (minute records, + = import), at
   * each slot's grid intensity; the minutes with no intensity are counted apart.
   */
  async importGrams(date: string, grid: (number | null)[]): Promise<{ grams: number; minutes: number; uncovered: number } | null> {
    const recs = await this.storage.series.readMinutes(GRID_STREAM, date)
    if (!recs?.length) return null
    const base = dayStart(date)
    let mg = 0 // mW x g/kWh x min, scaled at the end
    let minutes = 0
    let uncovered = 0
    for (const r of recs) {
      if (r.mw <= 0) continue
      const slot = Math.trunc((r.t - base) / 60 / TARIFF_SLOT_MINUTES)
      const ci = slot >= 0 && slot < TARIFF_SLOTS ? grid[slot] : null
      if (ci === null || ci === undefined) {
        uncovered++
        continue
      }
      mg += r.mw * ci
      minutes++
    }
    // mW -> kW is /1e6, a minute is 1/60 h.
    return { grams: Math.round(mg / 1e6 / 60), minutes, uncovered }
  }

  /** GET /api/carbon?date= */
  async dayJson(date: string) {
    const root: Record<string, unknown> = { date: isValidDate(date) ? date : '', assigned: this.#source !== undefined }
    if (!root.date) return { ...root, slots: [], local_slots: [], forecast_slots: [] }
    if (this.#source) {
      const s = this.#source
      root.connected = this.isConnected(s.nodeId)
      if (this.#localGeneration !== null) root.local_generation = this.#localGeneration
      const c = this.#current
      const now = nowUnix()
      if (c && c.start <= now && now < c.end) {
        root.current = {
          grid: c.grid,
          grid_level: LEVELS[c.gridLevel] ?? c.gridLevel,
          local: c.local,
          local_level: LEVELS[c.localLevel] ?? c.localLevel,
          start: c.start,
          end: Number.isFinite(c.end) ? c.end : null,
        }
      }
      const until = this.#forecast.length ? this.#forecast[this.#forecast.length - 1].end : 0
      if (until > 0) root.forecast_until = Number.isFinite(until) ? until : null
    }
    const { grid, local, filled } = await this.loadDay(date)
    root.slots = grid
    root.local_slots = local
    root.forecast_slots = filled.flatMap((f, i) => (f ? [i] : []))
    // Only recorded slots price the import; a forecast is not what was emitted.
    const recorded = grid.map((g, i) => (filled[i] ? null : g))
    const imp = await this.importGrams(date, recorded)
    if (imp) {
      root.import_g = imp.grams
      root.import_min = imp.minutes
      root.import_uncovered_min = imp.uncovered
    }
    return root
  }
}

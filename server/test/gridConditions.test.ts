import { describe, expect, it } from 'vitest'
import { GridConditionsService, decodeConditions, mergeConditions, type GridConditions } from '../src/domain/gridConditions.js'
import { Topology, CONSUMER_UNIT_ID } from '../src/domain/topology.js'
import { GRID_STREAM } from '../src/storage/types.js'
import { at, freezeAt, tmpStorage } from './helpers.js'

const DATE = '2026-06-10'

async function setup() {
  const { storage } = await tmpStorage()
  const topology = new Topology(storage.config)
  await topology.load()
  await topology.upsertNode('grid_conditions', 0, 0, { type: 'gridConditions', label: 'Carbon', nodeId: 5, endpointId: 16 })
  await topology.upsertEdge({ id: 'e', source: 'grid_conditions', sourceHandle: 'conditions-out', target: CONSUMER_UNIT_ID, targetHandle: 'grid_conditions' })
  const svc = new GridConditionsService(storage)
  svc.refreshSource(topology)
  return { storage, topology, svc }
}

const struct = (start: number, end: number | null, grid: number, local = grid) => ({
  periodStart: start,
  periodEnd: end,
  gridCarbonIntensity: grid,
  gridCarbonLevel: 1,
  localCarbonIntensity: local,
  localCarbonLevel: 0,
})

describe('Electrical Grid Conditions', () => {
  it('derives the source from the grid_conditions handle, which is neither a stream nor an appliance', async () => {
    const { topology, svc } = await setup()
    expect(svc.source).toEqual({ nodeId: 5, endpointId: 16 })
    expect(topology.streams()).toEqual([])
    expect(topology.appliances()).toEqual([])
  })

  it('decodes a struct, defaulting local values to the grid', () => {
    expect(decodeConditions({ periodStart: 1_800_000_000, periodEnd: null, gridCarbonIntensity: 120, gridCarbonLevel: 2 })).toEqual({
      start: 1_800_000_000, end: Infinity, grid: 120, gridLevel: 2, local: 120, localLevel: 2,
    })
    expect(decodeConditions({ periodStart: 1 })).toBeUndefined()
  })

  it('records the current conditions per slot and ignores other endpoints', async () => {
    const { storage, svc } = await setup()
    freezeAt(DATE, 10, 20)
    svc.onState(5, 17, { currentConditions: struct(at(DATE, 9), at(DATE, 11), 999) })
    svc.onState(5, 16, { currentConditions: struct(at(DATE, 9), at(DATE, 11), 80, 30), localGenerationAvailable: true })
    await svc.flush(at(DATE, 10, 20))
    const day = await storage.carbon.get(DATE)
    // 09:00 .. 10:15 slots (36..41), up to now.
    expect(day!.grid.slice(35, 43)).toEqual([null, 80, 80, 80, 80, 80, 80, null])
    expect(day!.local[36]).toBe(30)

    // A replayed older report does not rewrite a past slot.
    svc.onEvent(5, 16, 'currentConditionsChanged', { currentConditions: struct(at(DATE, 8, 30), at(DATE, 9, 30), 500) })
    await svc.flush(at(DATE, 10, 20))
    expect((await storage.carbon.get(DATE))!.grid[36]).toBe(80)

    const json = await svc.dayJson(DATE)
    expect(json.assigned).toBe(true)
    expect(json.local_generation).toBe(true)
    expect(json.current).toMatchObject({ grid: 80, grid_level: 'medium', local: 30, local_level: 'low' })
  })

  it('fills blank slots from the forecast and prices the grid import from recorded slots only', async () => {
    const { storage, svc } = await setup()
    freezeAt(DATE, 0, 0)
    svc.onState(5, 16, {
      forecastConditions: [struct(at(DATE, 0), at(DATE, 12), 200), struct(at(DATE, 12), at(DATE, 24), 50)],
    })
    svc.applyCurrent(struct(at(DATE, 0), at(DATE, 1), 100), at(DATE, 0, 59))
    await svc.flush(at(DATE, 0, 59))
    // 1 kW import for the first two hours.
    const recs = Array.from({ length: 120 }, (_, i) => ({ t: at(DATE, 0, i), mw: 1_000_000 }))
    await storage.series.writeMinutes(GRID_STREAM, DATE, recs)

    const json = await svc.dayJson(DATE)
    const slots = json.slots as (number | null)[]
    expect(slots[0]).toBe(100)
    expect(slots[4]).toBe(200)
    expect(slots[60]).toBe(50)
    expect(json.forecast_slots).not.toContain(0)
    expect(json.forecast_slots).toContain(4)
    // First hour recorded at 100 g/kWh = 100 g; the second is forecast only.
    expect(json.import_g).toBe(100)
    expect(json.import_min).toBe(60)
    expect(json.import_uncovered_min).toBe(60)
  })

  it('merges a forecast: the past stays, the future is replaced', () => {
    const p = (start: number, end: number, grid: number): GridConditions => ({ start, end, grid, gridLevel: 0, local: grid, localLevel: 0 })
    const merged = mergeConditions([p(0, 100, 1), p(100, 200, 2)], [p(150, 300, 3)], 120, -1, 10)
    expect(merged).toEqual([p(0, 100, 1), p(100, 120, 2), p(150, 300, 3)])
  })
})

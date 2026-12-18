import { describe, expect, it } from 'vitest'
import { DeviceRegistry } from '../src/domain/deviceRegistry.js'
import type { ConfigStore, DeviceRegistryData } from '../src/storage/types.js'

function memoryStore(): ConfigStore {
  let devices: DeviceRegistryData | null = null
  return {
    getDevices: async () => devices,
    putDevices: async d => {
      devices = structuredClone(d)
    },
  } as ConfigStore
}

describe('DeviceRegistry TagList', () => {
  it('stores the Descriptor TagList and names standard tags in the API', async () => {
    const reg = new DeviceRegistry(memoryStore())
    await reg.upsertFromInterrogation(5, { vendorName: 'V', productName: 'P' }, [
      { endpointId: 0, label: '', deviceTypes: [0x0016], serverClusters: [], parts: [1, 2], tags: [] },
      {
        endpointId: 1,
        label: '',
        deviceTypes: [0x0510],
        serverClusters: [],
        parts: [],
        tags: [
          { namespaceId: 0x0a, tag: 1 },
          { namespaceId: 0x07, tag: 2, label: 'Phase B' },
        ],
      },
      { endpointId: 2, label: '', deviceTypes: [0x0510], serverClusters: [], parts: [], tags: [{ mfgCode: 0xfff1, namespaceId: 3, tag: 4 }] },
    ])
    const eps = reg.toJson().devices[0].endpoints as Array<Record<string, unknown>>
    expect(eps[0].tags).toBeUndefined()
    expect(eps[1].tags).toEqual([
      { namespaceId: 0x0a, tag: 1, namespace: 'Electrical Measurement', name: 'AC' },
      { namespaceId: 0x07, tag: 2, label: 'Phase B', namespace: 'Number', name: 'Two' },
    ])
    expect(eps[2].tags).toEqual([{ mfgCode: 0xfff1, namespaceId: 3, tag: 4 }])
    // Stored raw, without the derived names.
    expect(reg.find(5)!.endpoints[1].tags).toEqual([
      { namespaceId: 0x0a, tag: 1 },
      { namespaceId: 0x07, tag: 2, label: 'Phase B' },
    ])
  })
})

describe('DeviceRegistry parents', () => {
  // A Matterbridge-style bridge: root and aggregator PartsLists are transitive,
  // and a bridged EVSE composes a Power Source, an Electrical Sensor and a DEM.
  const bridge = (label: (ep: number) => string) => [
    { endpointId: 0, label: '', deviceTypes: [0x0016], serverClusters: [], parts: [1, 419, 420, 421, 422], tags: [] },
    { endpointId: 1, label: label(1), deviceTypes: [0x000e], serverClusters: [], parts: [419, 420, 421, 422], tags: [] },
    { endpointId: 419, label: label(419), deviceTypes: [0x050c, 0x0013], serverClusters: [], parts: [420, 421, 422], tags: [] },
    { endpointId: 420, label: '', deviceTypes: [0x0011], serverClusters: [], parts: [], tags: [] },
    { endpointId: 421, label: '', deviceTypes: [0x0510], serverClusters: [], parts: [], tags: [] },
    { endpointId: 422, label: '', deviceTypes: [0x050d], serverClusters: [], parts: [], tags: [] },
  ]

  it('gives a bridged child its bridged node as parent, not the aggregator', async () => {
    const reg = new DeviceRegistry(memoryStore())
    await reg.upsertFromInterrogation(12, { vendorName: 'V', productName: 'P' }, bridge(ep => (ep === 1 ? 'Matterbridge Aggregator' : ep === 419 ? 'Evse' : '')))
    const parent = (id: number) => reg.find(12)!.endpoints.find(e => e.endpointId === id)!.parentEndpointId
    expect(parent(1)).toBe(0)
    expect(parent(419)).toBe(1)
    expect(parent(420)).toBe(419)
    expect(parent(421)).toBe(419)
    expect(parent(422)).toBe(419)
  })

  it('handles tree (non-transitive) PartsLists too', async () => {
    const reg = new DeviceRegistry(memoryStore())
    await reg.upsertFromInterrogation(3, { vendorName: 'V', productName: 'P' }, [
      { endpointId: 0, label: '', deviceTypes: [0x0016], serverClusters: [], parts: [1], tags: [] },
      { endpointId: 1, label: '', deviceTypes: [0x000e], serverClusters: [], parts: [2], tags: [] },
      { endpointId: 2, label: '', deviceTypes: [0x0013], serverClusters: [], parts: [3], tags: [] },
      { endpointId: 3, label: '', deviceTypes: [0x0510], serverClusters: [], parts: [], tags: [] },
    ])
    expect(reg.find(3)!.endpoints.map(e => e.parentEndpointId)).toEqual([undefined, 0, 1, 2])
  })
})

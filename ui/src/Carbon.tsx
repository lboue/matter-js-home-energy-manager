// Grid carbon intensity (GET /api/carbon, Electrical Grid Conditions cluster):
// a step line over today and tomorrow, the value now, and the CO2 of today's
// grid import. Served by this server only, not by the firmware.

import { useEffect, useState, type CSSProperties } from 'react'
import { SLOT_MINUTES, currentSlot, localDateString } from './tariff'

const PAD = { top: 16, right: 16, bottom: 36, left: 56 }
const SVG_W = 800
const SVG_H = 220
const PLOT_W = SVG_W - PAD.left - PAD.right
const PLOT_H = SVG_H - PAD.top - PAD.bottom

// GET /api/carbon: 96 x 15-minute grid carbon intensities in gCO2e/kWh,
// recorded or (forecast_slots) forecast. Served by this server only.
type CarbonDay = {
  assigned: boolean
  slots: (number | null)[]
  forecast_slots: number[]
  current?: { grid: number; grid_level: string }
  import_g?: number
}

// Today's and tomorrow's carbon intensity as one step line across 48 hours.
function CarbonChart({ days }: { days: CarbonDay[] }) {
  const values: (number | null)[] = days.flatMap(d => d.slots.length ? d.slots : Array(96).fill(null))
  const known = values.filter((v): v is number => v !== null)
  if (known.length === 0) {
    return <p style={{ color: '#94a3b8', fontSize: 13 }}>No carbon intensity reported for today or tomorrow yet.</p>
  }
  const yMax = Math.max(...known) * 1.1 || 1
  const slotW = PLOT_W / values.length
  const x = (i: number) => PAD.left + i * slotW
  const y = (v: number) => PAD.top + PLOT_H - (v / yMax) * PLOT_H
  const runs: string[] = []
  let d = ''
  values.forEach((v, i) => {
    if (v === null) { if (d) runs.push(d); d = ''; return }
    d += d ? ` H${x(i).toFixed(1)} V${y(v).toFixed(1)}` : `M${x(i).toFixed(1)},${y(v).toFixed(1)}`
    if (i === values.length - 1 || values[i + 1] === null) d += ` H${x(i + 1).toFixed(1)}`
  })
  if (d) runs.push(d)
  const now = currentSlot()
  const perDay = 96
  return (
    <svg viewBox={`0 0 ${SVG_W} ${SVG_H}`} style={{ width: '100%', fontFamily: 'inherit' }}>
      {[0, yMax / 2, yMax].map(t => (
        <g key={t}>
          <line x1={PAD.left} y1={y(t)} x2={PAD.left + PLOT_W} y2={y(t)} stroke="#e2e8f0" strokeWidth={1} />
          <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" fontSize={10} fill="#94a3b8">{Math.round(t)} g</text>
        </g>
      ))}
      <line x1={x(perDay)} y1={PAD.top} x2={x(perDay)} y2={PAD.top + PLOT_H} stroke="#cbd5e1" strokeDasharray="3 3" />
      {runs.map((r, i) => <path key={i} d={r} fill="none" stroke="#22c55e" strokeWidth={2} />)}
      <line x1={x(now + 0.5)} y1={PAD.top} x2={x(now + 0.5)} y2={PAD.top + PLOT_H} stroke="#3b82f6" strokeWidth={1.5} />
      {[0, 6, 12, 18, 24, 30, 36, 42].map(h => (
        <text key={h} x={x((h * 60) / SLOT_MINUTES)} y={SVG_H - 18} textAnchor="middle" fontSize={10} fill="#94a3b8">
          {String(h % 24).padStart(2, '0')}:00
        </text>
      ))}
      <text x={x(perDay / 2)} y={SVG_H - 4} textAnchor="middle" fontSize={10} fill="#64748b">Today</text>
      <text x={x(perDay * 1.5)} y={SVG_H - 4} textAnchor="middle" fontSize={10} fill="#64748b">Tomorrow</text>
    </svg>
  )
}

const card: CSSProperties = { border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 16px', background: '#fff' }

// The Carbon page: grid carbon intensity today and tomorrow. Shown once a
// source is wired to the consumer unit's grid_conditions handle; the firmware
// has no such handle, so the tab never appears there. Refetched every 5
// minutes, as each 15-minute slot is recorded.
export default function Carbon() {
  const [days, setDays] = useState<CarbonDay[] | null>(null)

  useEffect(() => {
    const load = () => {
      const now = new Date()
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      Promise.all([now, tomorrow].map(d =>
        fetch(`/api/carbon?date=${localDateString(d)}`)
          .then(r => r.ok ? r.json() as Promise<CarbonDay> : Promise.reject())))
        .then(setDays)
        .catch(() => { })
    }
    load()
    const timer = setInterval(load, 5 * 60 * 1000)
    return () => clearInterval(timer)
  }, [])

  const today = days?.[0]
  return (
    <div className="mt-4" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h1 className="mb-0">Carbon</h1>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ ...card, flex: 1, minWidth: 180 }}>
          <div style={{ fontSize: 14, color: '#64748b' }}>Grid now</div>
          <div style={{ fontSize: 28, fontWeight: 700, color: '#1e293b' }}>
            {today?.current ? <>{today.current.grid} <span style={{ fontSize: 16, fontWeight: 500 }}>gCO₂e/kWh</span></> : '—'}
          </div>
          {today?.current && <div style={{ fontSize: 14, color: '#64748b' }}>Level: {today.current.grid_level}</div>}
        </div>
        <div style={{ ...card, flex: 1, minWidth: 180 }}>
          <div style={{ fontSize: 14, color: '#64748b' }}>Grid import today</div>
          <div style={{ fontSize: 28, fontWeight: 700, color: '#1e293b' }}>
            {today?.import_g !== undefined ? <>{(today.import_g / 1000).toFixed(2)} <span style={{ fontSize: 16, fontWeight: 500 }}>kgCO₂e</span></> : '—'}
          </div>
          <div style={{ fontSize: 14, color: '#64748b' }}>From the slots recorded so far</div>
        </div>
      </div>
      <div style={card}>
        <div style={{ fontWeight: 600, color: '#1e293b', marginBottom: 8 }}>Carbon intensity, today and tomorrow</div>
        {days ? <CarbonChart days={days} /> : <div style={{ fontSize: 14, color: '#64748b' }}>Loading…</div>}
      </div>
      <div style={{ fontSize: 14, color: '#64748b', lineHeight: 1.5 }}>
        Grid carbon intensity in grams of CO₂ equivalent per kWh, from the device wired to the consumer unit's carbon
        intensity input. Each 15-minute slot keeps the value reported while it lasted; slots still to come show the device's
        forecast, when it publishes one. The grid import is counted only over recorded slots.
      </div>
    </div>
  )
}

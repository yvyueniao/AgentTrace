import { describe, expect, it } from 'vitest'
import { columnsFor, layoutSeats, officeApps, rowsFor } from '../src/features/office/layout.ts'

describe('office layout', () => {
  it('picks columns by count: 1–2 by count, up to 6 three, rest four', () => {
    expect(columnsFor(1)).toBe(1)
    expect(columnsFor(2)).toBe(2)
    expect(columnsFor(3)).toBe(3)
    expect(columnsFor(6)).toBe(3)
    expect(columnsFor(7)).toBe(4)
    expect(columnsFor(12)).toBe(4)
    expect(rowsFor(5)).toBe(2)
    expect(rowsFor(12)).toBe(3)
  })

  it('centers every row on the room axis', () => {
    const seats = layoutSeats(4)
    const row = seats.slice(0, 3)
    expect(row[0].x + row[2].x).toBeCloseTo(3.4, 6)
    expect(row[1].x).toBeCloseTo(1.7, 6)
    const last = layoutSeats(5).filter((seat) => seat.row === 1)
    expect(last).toHaveLength(2)
    expect(last[0].x + last[1].x).toBeCloseTo(3.4, 6)
  })

  it('keeps the first 12 in order and reports the rest', () => {
    const apps = Array.from({ length: 15 }, (_, index) => ({ id: 'app-' + index }))
    const { shown, hidden } = officeApps(apps)
    expect(shown).toHaveLength(12)
    expect(shown[0].id).toBe('app-0')
    expect(hidden).toBe(3)
    expect(officeApps(apps.slice(0, 8)).hidden).toBe(0)
  })
})

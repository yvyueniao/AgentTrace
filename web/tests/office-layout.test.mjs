import { describe, expect, it } from 'vitest'
import {
  FLOOR_CAPACITY,
  columnsFor,
  layoutFloorSeats,
  layoutSeats,
  officeApps,
  officeFloors,
  rowsFor,
} from '../src/features/office/layout.ts'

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

  it('splits apps into 9-seat floors (3x3) with wide spacing', () => {
    expect(FLOOR_CAPACITY).toBe(9)
    const four = Array.from({ length: 4 }, (_, index) => ({ id: 'app-' + index }))
    const res4 = officeFloors(four)
    expect(res4.occupiedFloors).toBe(1)
    expect(res4.totalFloors).toBe(2)
    expect(res4.floors[0]).toHaveLength(4)
    expect(res4.floors[1]).toHaveLength(0)

    const nineteen = Array.from({ length: 19 }, (_, index) => ({ id: 'app-' + index }))
    const res19 = officeFloors(nineteen)
    expect(res19.occupiedFloors).toBe(3)
    expect(res19.totalFloors).toBe(3)
    expect(res19.floors[0]).toHaveLength(9)
    expect(res19.floors[1]).toHaveLength(9)
    expect(res19.floors[2]).toHaveLength(1)

    const seats6 = layoutFloorSeats(6)
    expect(seats6[1].x - seats6[0].x).toBeCloseTo(4.6, 6)
    expect(seats6[3].z - seats6[0].z).toBeCloseTo(3.6, 6)
    expect(seats6[1].x).toBeCloseTo(1.0, 6)
  })
})

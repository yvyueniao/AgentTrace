export type OfficeSeat = { x: number; z: number; row: number; col: number }

// 弹性排布：1–2 个按个数成列，最多 6 个三列，其余四列；最后一行居中。
export function columnsFor(count: number) {
  if (count <= 0) return 1
  if (count <= 2) return count
  if (count <= 6) return 3
  return 4
}

export function rowsFor(count: number, columns = columnsFor(count)) {
  return Math.max(1, Math.ceil(count / columns))
}

const COL_GAP = 3.3
const ROW_GAP = 3.0
const CENTER_X = 1.7
const CENTER_Z = -0.5

export function layoutSeats(count: number): OfficeSeat[] {
  const columns = columnsFor(count)
  const rows = rowsFor(count, columns)
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns)
    const col = index % columns
    const inRow = Math.min(columns, count - row * columns)
    return {
      x: CENTER_X + (col - (inRow - 1) / 2) * COL_GAP,
      z: CENTER_Z + (row - (rows - 1) / 2) * ROW_GAP,
      row,
      col,
    }
  })
}

// 场景最多同时画 12 个，其余留在卡片视图。
export function officeApps<T>(apps: readonly T[], limit = 12): { shown: T[]; hidden: number } {
  return { shown: apps.slice(0, limit), hidden: Math.max(0, apps.length - limit) }
}

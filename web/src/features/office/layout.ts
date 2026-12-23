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

// 场景最多同时画 12 个，其余留在卡片视图（兼容旧接口）。
export function officeApps<T>(apps: readonly T[], limit = 12): { shown: T[]; hidden: number } {
  return { shown: apps.slice(0, limit), hidden: Math.max(0, apps.length - limit) }
}

export const FLOOR_CAPACITY = 9

// 楼层内 3×3 宽松排布：整体向监控墙微挪，3 排前后留白对称。
export function layoutFloorSeats(count: number): OfficeSeat[] {
  const columns = count <= 0 ? 1 : count <= 2 ? count : 3
  const rows = rowsFor(count, columns)
  const colGap = 4.6
  const rowGap = 3.6
  const centerX = 1.0
  const centerZ = -0.55
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns)
    const col = index % columns
    const inRow = Math.min(columns, count - row * columns)
    return {
      x: centerX + (col - (inRow - 1) / 2) * colGap,
      z: centerZ + (row - (rows - 1) / 2) * rowGap,
      row,
      col,
    }
  })
}

// 按楼层切分：每层最多 9 个工位（3×3），至少提供 1F/2F 两层（1F 未满时 2F 作为扩展预留区）。
export function officeFloors<T>(
  apps: readonly T[],
  perFloor = FLOOR_CAPACITY,
): {
  floors: T[][]
  occupiedFloors: number
  totalFloors: number
  perFloor: number
} {
  const safePerFloor = Math.max(1, perFloor)
  const occupiedFloors = Math.max(1, Math.ceil(apps.length / safePerFloor))
  const totalFloors = Math.max(2, occupiedFloors)
  const floors = Array.from({ length: totalFloors }, (_, idx) =>
    apps.slice(idx * safePerFloor, (idx + 1) * safePerFloor),
  )
  return { floors, occupiedFloors, totalFloors, perFloor: safePerFloor }
}

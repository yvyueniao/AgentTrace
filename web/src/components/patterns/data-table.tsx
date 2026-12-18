import { preferenceKey } from '../../app/preference-key'
import { useState, useRef, useLayoutEffect } from 'react'
import type { ReactNode, PointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown, GripVertical, ChevronDown, ChevronUp, CornerDownLeft } from 'lucide-react'
import { Button, Select, Checkbox, InputNumber, Pagination, Switch } from '../primitives/ui'
import { useMedia } from '../../theme/appearance'
import { pageSizes } from './list-query'
import './data-table.css'

type SortableKey<T> = Extract<
  {
    [K in keyof T]-?: T[K] extends string ? K : T[K] extends number ? K : never
  }[keyof T],
  string
>

export type DataColumn<T> = {
  title: string
  width: number
  minWidth?: number
  required?: boolean
  numeric?: boolean
  render: (item: T) => ReactNode
} & (
  | { key: string; sortable?: false; compare?: never }
  | { key: SortableKey<T>; sortable: true; compare?: (a: T, b: T) => number }
  | { key: string; sortable: true; compare: (a: T, b: T) => number }
)
type Widths = Record<string, number>
type Layout = { order: string[]; hidden: string[]; widths: Widths; pinned: boolean }
const defaults: Layout = { order: [], hidden: [], widths: {}, pinned: true }
const maxWidth = 600
const minimum = (c: { minWidth?: number; width: number }) => c.minWidth ?? c.width

export function useTableLayout<T>(id: string, columns: DataColumn<T>[]) {
  const key = preferenceKey('table.' + id + '.v1')
  const [failed, fail] = useState(false)
  const [layout, set] = useState<Layout>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) || 'null')
      if (!stored) return defaults
      const widths: Widths = {}
      for (const col of columns) {
        const w = stored.widths?.[col.key]
        if (Number.isInteger(w) && w >= minimum(col) && w <= maxWidth) widths[col.key] = w
      }
      return {
        order: Array.isArray(stored.order) ? stored.order : [],
        hidden: columns
          .filter((c) => !c.required && Array.isArray(stored.hidden) && stored.hidden.includes(c.key))
          .map((c) => c.key),
        widths,
        pinned: stored.pinned !== false,
      }
    } catch {
      return defaults
    }
  })
  function change(next: Partial<Layout>) {
    const value = { ...layout, ...next }
    set(value)
    try {
      localStorage.setItem(key, JSON.stringify(value))
      fail(false)
    } catch {
      fail(true)
    }
  }
  const rank = (k: string) => (layout.order.includes(k) ? layout.order.indexOf(k) : layout.order.length)
  const ordered = [...columns].sort((a, b) => rank(a.key) - rank(b.key))
  const visible = ordered.filter((c) => !layout.hidden.includes(c.key))
  const [drag, setDrag] = useState<{ from: number; to: number; y: number; offset: number } | null>(null)
  const [announcement, announce] = useState('')
  const list = useRef<HTMLDivElement>(null)
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= ordered.length) return
    const order = ordered.map((c) => c.key)
    order.splice(to, 0, ...order.splice(from, 1))
    change({ order })
    announce(ordered[from].title + '移至第 ' + (to + 1) + ' 列')
  }
  function dragOver(e: PointerEvent<HTMLButtonElement>) {
    if (!drag || !list.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const step = list.current.children[drag.from].getBoundingClientRect().height
    const offset = Math.max(-drag.from * step, Math.min((ordered.length - drag.from - 1) * step, e.clientY - drag.y))
    const to = Math.min(ordered.length - 1, Math.max(0, drag.from + Math.round(offset / step)))
    setDrag({ ...drag, offset, to })
  }
  const controls = (
    <div className="dtLayout">
      <p>拖动左侧手柄调整列顺序，勾选要显示的列。隐藏列不改变排序。</p>
      <div className="dtOrder" ref={list}>
        {ordered.map((c, index) => {
          const active = drag?.from === index
          const shift =
            drag && index > drag.from && index <= drag.to ? -1 : drag && index < drag.from && index >= drag.to ? 1 : 0
          return (
            <div
              className="dtOrderRow"
              key={c.key}
              data-dragging={active}
              style={{
                transform: active ? 'translateY(' + drag.offset + 'px)' : 'translateY(' + shift * 100 + '%)',
              }}
            >
              <button
                className="dtGrip"
                aria-label={'拖动' + c.title + '调整顺序'}
                title="上下拖动或使用方向键"
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setDrag({ from: index, to: index, y: e.clientY, offset: 0 })
                }}
                onPointerMove={dragOver}
                onPointerUp={() => {
                  if (drag) move(drag.from, drag.to)
                  setDrag(null)
                }}
                onLostPointerCapture={() => setDrag(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setDrag(null)
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault()
                    move(index, index + (e.key === 'ArrowUp' ? -1 : 1))
                  }
                }}
              >
                <GripVertical size={17} />
              </button>
              <Checkbox
                disabled={c.required}
                checked={!layout.hidden.includes(c.key)}
                onChange={(e) =>
                  change({
                    hidden: e.target.checked ? layout.hidden.filter((k) => k !== c.key) : [...layout.hidden, c.key],
                  })
                }
              >
                {c.title}
              </Checkbox>
              <button aria-label={'上移' + c.title} disabled={index === 0} onClick={() => move(index, index - 1)}>
                <ChevronUp size={16} />
              </button>
              <button
                aria-label={'下移' + c.title}
                disabled={index === ordered.length - 1}
                onClick={() => move(index, index + 1)}
              >
                <ChevronDown size={16} />
              </button>
            </div>
          )
        })}
      </div>
      <span className="dtAnnounce" role="status">
        {announcement}
      </span>
      <div className="dtPair">
        <span>固定首列和操作列</span>
        <Switch aria-label="固定首列和操作列" checked={layout.pinned} onChange={(pinned) => change({ pinned })} />
      </div>
      <p>
        {failed
          ? '偏好无法保存，仅本次生效。'
          : '设置自动保存。拖动表头分隔线调整列宽，双击恢复默认宽度。空间不足时暂时取消固定。'}
      </p>
      <Button onClick={() => change(defaults)}>恢复默认列</Button>
    </div>
  )
  return {
    visible,
    sortHint(key: string, asc: boolean) {
      const hidden = columns.find((c) => c.key === key && layout.hidden.includes(key))
      return (
        hidden && (
          <span className="dtHiddenSort" role="status">
            按{hidden.title}
            {asc ? '升序' : '降序'}（列已隐藏）
          </span>
        )
      )
    },
    pinned: layout.pinned,
    controls,
    reset: () => change(defaults),
    widths: layout.widths,
    saveWidths: (widths: Widths) => change({ widths }),
  }
}

// Keep the selection and action columns outside the resizable data area.
function fitWidths<T>(columns: DataColumn<T>[], saved: Widths, space: number) {
  const result: Widths = {}
  let extra = space
  for (const col of columns) {
    const w = saved[col.key] ?? col.width
    result[col.key] = w
    extra -= w
  }
  const flex = columns.filter((c) => !saved[c.key])
  // Only default columns can shrink. Preserve drag preferences even if that needs scrolling.
  if (extra < 0) {
    let capacity = flex.reduce((sum, c) => sum + c.width - minimum(c), 0)
    for (const col of flex) {
      if (!capacity || !extra) break
      const room = col.width - minimum(col)
      const used = Math.min(room, Math.round((-extra * room) / capacity))
      result[col.key] -= used
      extra += used
      capacity -= room
    }
    return result
  }
  const targets = flex.length ? flex : columns
  let total = targets.reduce((sum, c) => sum + c.width, 0)
  for (const c of targets) {
    if (extra <= 0) break
    const added = Math.round((extra * c.width) / total)
    result[c.key] += added
    extra -= added
    total -= c.width
  }
  return result
}
type Selection = { ids: string[]; toggle: (ids: string[], checked: boolean) => void }
type TableProps<T> = {
  paginationKey?: string
  rows: T[]
  columns: DataColumn<T>[]
  sortColumns?: DataColumn<T>[]
  label: string
  pinned: boolean
  widths: Widths
  saveWidths: (widths: Widths) => void
  sort?: { key: string; asc: boolean; change: (key: string, asc?: boolean) => void }
  selection?: Selection
  actions?: (row: T) => ReactNode
  density?: string
  lines?: boolean
}
export function DataTable<T extends { id: string; name: string }>({
  paginationKey,
  rows,
  columns,
  sortColumns = columns,
  label,
  pinned,
  widths,
  saveWidths,
  sort,
  selection,
  actions,
  density,
  lines = true,
}: TableProps<T>) {
  const count = selection ? rows.filter((r) => selection.ids.includes(r.id)).length : 0
  const actionWidth = useMedia('(pointer:coarse)') ? 182 : 136
  const scroller = useRef<HTMLDivElement>(null)
  const previousPage = useRef(paginationKey)
  useLayoutEffect(() => {
    if (previousPage.current === paginationKey) return
    previousPage.current = paginationKey
    const el = scroller.current!
    el.scrollTo(0, 0)
    // In card mode the document pane, not the table, owns the scroll position.
    if (getComputedStyle(el).overflowY !== 'visible') return
    const pane = el.closest('main')
    if (!pane || el.getBoundingClientRect().top >= pane.getBoundingClientRect().top) return
    if (document.activeElement?.closest('.dtPager')) el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'start', inline: 'nearest' })
  }, [paginationKey])
  const [space, measure] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current!
    const sync = () => measure(el.clientWidth)
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    sync()
    return () => observer.disconnect()
  }, [])
  const fixed = (selection ? 48 : 0) + (actions ? actionWidth : 0)
  const initial = fitWidths(columns, widths, space - fixed)
  const drag = useRef<{ start: number; pointer: number; original: Widths; next: Widths } | null>(null)
  const [preview, show] = useState<{ key: string; sizes: Widths; height: number } | null>(null)
  const sizes = preview?.sizes ?? initial
  const width = fixed + columns.reduce((n, c) => n + sizes[c.key], 0)
  // Let the edges scroll if pinning would obscure a middle column at its minimum width.
  const centerMin = Math.max(0, ...columns.slice(1).map(minimum))
  const canPin = width <= space || (columns.length > 1 && space - fixed - sizes[columns[0].key] >= centerMin)
  function adjusted(c: DataColumn<T>, origin: Widths, delta: number) {
    const next = { ...origin }
    const value = Math.min(Math.max(origin[c.key], maxWidth), Math.max(minimum(c), Math.round(origin[c.key] + delta)))
    let diff = value - origin[c.key]
    next[c.key] = value
    const index = columns.indexOf(c)
    // Prefer the next column as a counterweight. At its minimum, the grid can scroll.
    const following = columns.slice(index + 1)
    if (diff < 0) {
      const overflow = Object.values(origin).reduce((sum, v) => sum + v, 0) + fixed - space
      diff = Math.min(0, diff + Math.max(0, overflow))
      if (!following.length && index > 0) following.push(columns[index - 1])
    }
    for (const other of following) {
      const k = other.key
      const shift = diff > 0 ? Math.min(diff, origin[k] - minimum(other)) : Math.max(diff, origin[k] - maxWidth)
      next[k] -= shift
      diff -= shift
      if (!diff) break
    }
    return next
  }
  function save(next: Widths) {
    const natural = fitWidths(columns, {}, space - fixed)
    const saved = { ...widths, ...next }
    if (columns.every((c) => Math.abs(natural[c.key] - next[c.key]) <= 1)) for (const c of columns) delete saved[c.key]
    saveWidths(saved)
  }
  function cancel() {
    drag.current = null
    show(null)
  }
  function handle(c: DataColumn<T>) {
    const label = '调整' + c.title + '列宽'
    return (
      <span
        className="dtResize"
        style={preview ? ({ '--guide-height': preview.height + 'px' } as React.CSSProperties) : undefined}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={label}
        aria-valuenow={sizes[c.key]}
        aria-valuemin={minimum(c)}
        aria-valuemax={Math.max(maxWidth, sizes[c.key])}
        data-active={preview?.key === c.key}
        title={'拖动' + label + '，双击恢复默认宽度'}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || drag.current) return
          e.currentTarget.focus({ preventScroll: true })
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { start: e.clientX, pointer: e.pointerId, original: initial, next: initial }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || d.pointer !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          d.next = adjusted(c, d.original, e.clientX - d.start)
          show({ key: c.key, sizes: d.next, height: scroller.current?.clientHeight ?? 0 })
        }}
        onPointerUp={(e) => {
          const d = drag.current
          if (!d || d.pointer !== e.pointerId) return
          if (d.original !== d.next) save(d.next)
          cancel()
        }}
        onPointerCancel={(e) => {
          if (drag.current?.pointer === e.pointerId) cancel()
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.pointer === e.pointerId) cancel()
        }}
        onDoubleClick={() => {
          const target = fitWidths(columns, {}, space - fixed)[c.key]
          const reset = adjusted(c, initial, target - initial[c.key])
          save(reset)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') cancel()
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            save(adjusted(c, initial, (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 32 : 8)))
          }
        }}
      >
        {preview?.key === c.key && <span>{sizes[c.key]} px</span>}
      </span>
    )
  }
  const all = (
    <Checkbox
      aria-label="全选本页"
      indeterminate={count > 0 && count < rows.length}
      checked={count > 0 && count === rows.length}
      onChange={(e) =>
        selection?.toggle(
          rows.map((r) => r.id),
          e.target.checked,
        )
      }
    />
  )
  function heading(c: DataColumn<T>) {
    if (!sort || !c.sortable) return c.title
    const Icon = sort.key !== c.key ? ChevronsUpDown : sort.asc ? ArrowUp : ArrowDown
    return (
      <button className="dtSort" onClick={() => sort.change(c.key)}>
        {c.title}
        <Icon size={14} />
      </button>
    )
  }
  return (
    <div className="dtTable">
      <div className="dtMobileTools">
        {selection && <label>{all} 全选本页</label>}
        {sort && sortColumns.some((c) => c.sortable) && (
          <Select
            aria-label="排序方式"
            value={sort.key + (sort.asc ? ':asc' : ':desc')}
            options={sortColumns
              .filter((c) => c.sortable)
              .flatMap((c) =>
                [false, true].map((asc) => ({
                  value: c.key + (asc ? ':asc' : ':desc'),
                  label: c.title + (asc ? ' ↑' : ' ↓'),
                })),
              )}
            onChange={(v) => {
              sort.change(v.slice(0, v.lastIndexOf(':')), v.endsWith(':asc'))
            }}
          />
        )}
      </div>
      <div
        className="dtScroll"
        ref={scroller}
        data-resizing={!!preview}
        role="region"
        aria-label={label}
        tabIndex={0}
        data-pinned={pinned && canPin}
        data-density={density}
        data-lines={lines}
      >
        <table style={{ width: width === space ? '100%' : width }} aria-label={label}>
          <colgroup>
            {selection && <col style={{ width: 48 }} />}
            {columns.map((c, i) => (
              <col key={c.key} style={{ width: i === 0 && width === space ? 'auto' : sizes[c.key] }} />
            ))}
            {actions && <col style={{ width: actionWidth }} />}
          </colgroup>
          <thead>
            <tr>
              {selection && (
                <th className="dtCheck" scope="col">
                  {all}
                </th>
              )}
              {columns.map((c, i) => (
                <th
                  key={c.key}
                  className={i === 0 ? 'dtFirst' : undefined}
                  scope="col"
                  data-numeric={c.numeric}
                  aria-sort={sort?.key === c.key ? (sort.asc ? 'ascending' : 'descending') : undefined}
                >
                  {heading(c)}
                  {handle(c)}
                </th>
              ))}
              {actions && (
                <th className="dtLast" scope="col">
                  操作
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const checked = selection?.ids.includes(row.id)
              return (
                <tr key={row.id} data-checked={checked}>
                  {selection && (
                    <td className="dtCheck">
                      <Checkbox
                        aria-label={'选择' + row.name}
                        checked={checked}
                        onChange={(e) => selection.toggle([row.id], e.target.checked)}
                      />
                    </td>
                  )}
                  {columns.map((c, i) => (
                    <td
                      key={c.key}
                      className={i === 0 ? 'dtFirst' : 'dtField'}
                      data-label={c.title}
                      data-numeric={c.numeric}
                    >
                      {c.render(row)}
                    </td>
                  ))}
                  {actions && <td className="dtLast">{actions(row)}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

type PageProps = {
  unit?: string
  total: number
  page: number
  size: number
  sizes?: number[]
  change: (page: number, size: number) => void
}
export function TablePager({ unit = '条', total, page, size, sizes = pageSizes, change }: PageProps) {
  const [jump, set] = useState<number | null>(null)
  const pages = Math.max(1, Math.ceil(total / size))
  function submit() {
    if (jump !== null) change(Math.max(1, Math.min(pages, jump)), size)
    set(null)
  }
  return (
    <div className="dtPager">
      <span aria-live="polite">
        共 {total} {unit}
      </span>
      <Select
        aria-label="每页条数"
        size="small"
        popupMatchSelectWidth={120}
        value={size}
        options={sizes.map((n) => ({ label: n + ' 条/页', value: n }))}
        onChange={(n) => {
          set(null)
          change(1, n)
        }}
      />
      <Pagination
        current={page}
        pageSize={size}
        total={total}
        showSizeChanger={false}
        showLessItems
        onChange={(n) => {
          set(null)
          change(n, size)
        }}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        跳至
        <InputNumber
          size="small"
          disabled={pages <= 1}
          aria-label="跳至页码"
          min={1}
          max={pages}
          precision={0}
          value={jump}
          placeholder={String(page)}
          controls={false}
          onChange={set}
        />
        <button aria-label="前往" title="跳转到指定页" type="submit" disabled={pages <= 1}>
          <CornerDownLeft size={16} />
        </button>
      </form>
    </div>
  )
}

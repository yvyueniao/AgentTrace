import { useEffect, useRef, type Ref, type ComponentProps, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { EmptyState } from '../overlays/feedback-controls'
import { Button, Card, Drawer, Spin } from '../primitives/ui'
import { DataTable, TablePager, useTableLayout, type DataColumn } from './data-table'
import { TableToolbar, BatchMenu, SelectionSummary, RefreshStatus } from './table-tools'
import { nextAscending, queryList } from './list-query'
import { useDefaultPageSize } from '../../theme/appearance'
import { useListRefresh, useRouteOverlay, type useSelection } from './list-state'
import type { LocalCollection } from '../../domain/repositories'
import type { ListModel, RecordItem } from './list-model'

type Props<T extends RecordItem> = {
  rows: readonly T[]
  selection: ReturnType<typeof useSelection<T>>
  reload: LocalCollection<T>['refresh']
  model: ListModel<T>
  columns: DataColumn<T>[]
  preferenceKey: string
  batchActions?: ComponentProps<typeof BatchMenu>['actions']
  onBatch?: (key: string, chosen: T[]) => void
  actions: (row: T, open: () => void) => ReactNode
  details: (row: T) => ReactNode
  detailParam?: string
  create?: ReactNode
}
export function RecordList<T extends RecordItem>({
  rows,
  selection,
  reload,
  model,
  columns,
  preferenceKey,
  batchActions,
  onBatch,
  actions,
  details,
  detailParam,
  create,
}: Props<T>) {
  const [params, setParams] = useSearchParams()
  const preferredSize = useDefaultPageSize()
  const location = useLocation()
  const navigate = useNavigate()
  const [localDetail, setLocalDetail] = useRouteOverlay<string | null>(null)
  const detailId = detailParam ? params.get(detailParam) : localDetail
  const detail = detailId && rows.find((row) => row.id === detailId)
  function view(row: T) {
    if (!detailParam) return setLocalDetail(row.id)
    const next = new URLSearchParams(params)
    next.set(detailParam, row.id)
    setParams(next, { state: { fromRecordList: preferenceKey } })
  }
  function closeDetail() {
    if (!detailParam) return setLocalDetail(null)
    // Direct links may have no preceding list in this browser's history.
    if (location.state?.fromRecordList === preferenceKey) return navigate(-1)
    const next = new URLSearchParams(params)
    next.delete(detailParam)
    setParams(next, { replace: true })
  }
  const [config, show] = useRouteOverlay(false)
  const { chosen, mark } = selection
  const refresh = useListRefresh(reload)
  const { refreshing } = refresh
  const viewport = useRef<HTMLDivElement>(null)
  const layout = useTableLayout(preferenceKey, columns)
  const { noun, statuses } = model
  const q = params.get('q') || ''
  const candidate = params.get('status') || ''
  const status = Object.hasOwn(statuses, candidate) ? candidate : ''
  const initial = model.defaultSort ?? { key: 'updated', asc: false }
  const direction = params.get('sort')
  const asc = direction === 'asc' || (!direction && !params.get('by') && initial.asc)
  const {
    key,
    page,
    size,
    hits: filtered,
    displayed: result,
  } = queryList(rows, model, columns, {
    keyword: q,
    filter: status,
    key: params.get('by') || initial.key,
    asc,
    size: Number(params.get('size')),
    preferredSize,
    page: Number(params.get('page')),
  })
  function update(values: Record<string, string>, replace = false) {
    const next = new URLSearchParams(params)
    next.delete('page')
    for (const [k, v] of Object.entries(values)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace })
  }
  useEffect(() => mark([]), [q, status, mark])
  useEffect(() => {
    viewport.current?.querySelector('.dtScroll')?.scrollTo(0, 0)
  }, [q, status, page, size, key, asc])
  const reset = () => {
    mark([])
    setParams({})
  }
  return (
    <Card className="dataExamples list">
      <div className="dtHeading">
        <h2>{noun}列表</h2>
        {layout.sortHint(key, asc)}
        <SelectionSummary count={chosen.length} clear={() => mark([])} />
        <RefreshStatus state={refresh} />
      </div>
      <div className="dtBody">
        <RecordToolbar
          management
          model={model}
          keyword={q}
          status={status}
          rows={result}
          selection={selection}
          onKeyword={(v) => update({ q: v }, true)}
          onFilter={(v) => update({ status: v })}
          refresh={refresh}
          reset={reset}
          configure={() => show(true)}
          batchActions={batchActions}
          onBatch={onBatch}
          create={create}
        />
        <RecordGrid
          viewport={viewport}
          model={model}
          columns={columns}
          layout={layout}
          rows={result}
          page={page}
          size={size}
          refreshing={refreshing}
          view={view}
          actions={actions}
          selection={onBatch && batchActions?.length ? selection : undefined}
          sortKey={key}
          asc={asc}
          onSort={(k, ascending) =>
            update({
              by: k === initial.key ? '' : k,
              sort: ascending ? 'asc' : k === initial.key && initial.asc ? 'desc' : '',
            })
          }
          fallback={
            !result.length && (
              <EmptyState
                className="dtBlank"
                kind={rows.length ? 'filtered' : 'empty'}
                title={rows.length ? '没有匹配的' + noun : '暂无' + noun}
                action={!!rows.length && <Button onClick={reset}>清除筛选</Button>}
              />
            )
          }
        />
        <TablePager
          total={filtered.length}
          unit={model.unit}
          page={page}
          size={size}
          change={(n, s) => update({ page: n === 1 ? '' : String(n), size: s === preferredSize ? '' : String(s) })}
        />
      </div>
      <ColumnSettings open={config} close={() => show(false)}>
        {layout.controls}
      </ColumnSettings>
      <Drawer destroyOnHidden title={noun + '详情'} size="min(100vw, 480px)" open={!!detailId} onClose={closeDetail}>
        {detail ? details(detail) : detailId && <p role="status">未找到{noun}</p>}
      </Drawer>
    </Card>
  )
}

type ToolbarProps<T extends RecordItem> = Pick<
  Props<T>,
  'model' | 'selection' | 'batchActions' | 'onBatch' | 'create'
> &
  Omit<ComponentProps<typeof TableToolbar>, 'children' | 'noun' | 'placeholder' | 'options'> & { rows: T[] }

export function RecordToolbar<T extends RecordItem>({
  model,
  rows,
  selection,
  batchActions,
  onBatch,
  create,
  ...tools
}: ToolbarProps<T>) {
  const { chosen, toggle } = selection
  return (
    <TableToolbar
      {...tools}
      noun={model.noun}
      placeholder={model.placeholder}
      options={['', ...Object.keys(model.statuses)].map((value) => ({ value, label: value || '全部状态' }))}
    >
      {onBatch && batchActions && batchActions.length > 0 && (
        <BatchMenu
          noun={model.noun}
          actions={batchActions}
          selected={chosen.length}
          pageCount={rows.length}
          selectPage={() =>
            toggle(
              rows.map((row) => row.id),
              true,
            )
          }
          onAction={(key) => onBatch(key, chosen)}
        />
      )}
      {create}
    </TableToolbar>
  )
}

type GridProps<T extends RecordItem> = Pick<Props<T>, 'columns' | 'model'> &
  Partial<Pick<Props<T>, 'selection' | 'actions'>> & {
    rows: T[]
    layout: ReturnType<typeof useTableLayout<T>>
    view: (row: T) => void
    sortKey: string
    asc: boolean
    onSort: (key: string, asc: boolean) => void
    page: number
    size: number
    refreshing: boolean
    viewport?: Ref<HTMLDivElement>
    fallback?: ReactNode
    loading?: boolean
    density?: string
    lines?: boolean
  }

export function RecordGrid<T extends RecordItem>({
  model,
  rows,
  columns,
  layout,
  page,
  size,
  view,
  actions,
  selection,
  sortKey,
  asc,
  onSort,
  refreshing,
  loading,
  fallback,
  viewport,
  density,
  lines,
}: GridProps<T>) {
  const visible = layout.visible.map((c) =>
    c.key !== (model.detailKey ?? 'name')
      ? c
      : {
          ...c,
          render: (row: T) => (
            <button className="dtOpen" aria-description="查看详情" onClick={() => view(row)}>
              {c.render(row)}
            </button>
          ),
        },
  )
  return (
    <div ref={viewport} className="dtViewport" aria-busy={refreshing || !!loading}>
      {fallback || (
        <DataTable
          paginationKey={page + ':' + size}
          label={model.noun + '列表'}
          columns={visible}
          sortColumns={columns}
          rows={rows}
          pinned={layout.pinned}
          widths={layout.widths}
          saveWidths={layout.saveWidths}
          selection={selection && { ids: selection.selected, toggle: selection.toggle }}
          sort={
            sortKey
              ? {
                  key: sortKey,
                  asc,
                  change: (k, direction) => onSort(k, nextAscending(sortKey, asc, k, direction)),
                }
              : undefined
          }
          actions={actions && ((row) => actions(row, () => view(row)))}
          density={density}
          lines={lines}
        />
      )}
      {refreshing && (
        <div className="dtRefreshing">
          <Spin delay={300} />
        </div>
      )}
    </div>
  )
}

export function ColumnSettings({ open, close, children }: { open: boolean; close: () => void; children: ReactNode }) {
  return (
    <Drawer
      title="列设置"
      size="min(100vw, 400px)"
      open={open}
      onClose={close}
      footer={
        <div className="end">
          <Button type="primary" onClick={close}>
            完成
          </Button>
        </div>
      }
    >
      {children}
    </Drawer>
  )
}

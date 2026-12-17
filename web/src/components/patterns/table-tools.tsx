import { useToast } from '../overlays/feedback-controls'
import { useEffect, type ReactNode } from 'react'
import { CheckSquare2, ChevronDown, RefreshCw, RotateCcw, Settings2, Search, X, RotateCw } from 'lucide-react'
import dayjs from 'dayjs'
import type { ListRefresh } from './list-state'
import './data-table.css'
import { Button, Input, Select, Dropdown, Tooltip } from '../primitives/ui'

type Action = { key: string; label: string; icon: ReactNode; danger?: boolean }
export function BatchMenu({
  noun,
  actions: batchActions,
  selected,
  pageCount,
  selectPage,
  onAction,
}: {
  noun: string
  actions: Action[]
  selected: number
  pageCount: number
  selectPage: () => void
  onAction: (key: string) => void
}) {
  const hasSelection = selected > 0
  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      destroyOnHidden
      menu={{
        className: hasSelection ? 'dtBatchActive' : 'dtBatchPreview',
        items: hasSelection
          ? [{ type: 'group', label: '已选 ' + selected + ' 项', children: batchActions }]
          : [
              {
                type: 'group',
                label: '勾选' + noun + '后即可使用',
                children: batchActions.map((item) => ({ ...item, danger: false, disabled: true })),
              },
              { type: 'divider' },
              {
                key: 'select-page',
                icon: <CheckSquare2 size={15} />,
                label: pageCount ? '全选本页（' + pageCount + ' 项）' : '本页暂无可选' + noun,
                disabled: !pageCount,
              },
            ],
        onClick: ({ key }) => {
          if (key === 'select-page') selectPage()
          else if (hasSelection) onAction(key)
        },
      }}
    >
      <Button className="dtBatchTrigger" data-selected={hasSelection} aria-haspopup="menu">
        批量操作
        <ChevronDown size={15} />
      </Button>
    </Dropdown>
  )
}
export function SelectionSummary({ count, clear }: { count: number; clear: () => void }) {
  if (!count) return null
  return (
    <div className="dtBatch">
      <span role="status">已选 {count} 项</span>
      <Button className="dtClear" size="small" aria-label="取消选择" icon={<X size={14} />} onClick={clear}>
        清空
      </Button>
    </div>
  )
}
function refreshLabel({ refreshing, phase }: ListRefresh) {
  return refreshing ? '取消刷新' : phase === 'failed' ? '重试刷新' : '刷新'
}

export function RefreshStatus({ state }: { state: ListRefresh }) {
  const { phase, lastSuccess } = state
  return (
    <span className="dtRefreshStatus" role="status" data-phase={phase}>
      {phase === 'failed' ? '刷新失败' : phase === 'cancelled' ? '已取消刷新' : phase === 'loading' ? '刷新中' : null}
      {lastSuccess && (
        <time dateTime={new Date(lastSuccess).toISOString()}>上次刷新 {dayjs(lastSuccess).format('HH:mm:ss')}</time>
      )}
    </span>
  )
}

export function RefreshButton({ state }: { state: ListRefresh }) {
  const label = refreshLabel(state)
  const Icon = state.refreshing ? X : state.phase === 'failed' ? RotateCw : RefreshCw
  const stamp = state.lastSuccess ? ' · 上次成功 ' + dayjs(state.lastSuccess).format('HH:mm:ss') : ''
  return (
    <Tooltip title={label + stamp}>
      <Button
        aria-label={label}
        icon={<Icon size={16} />}
        onClick={() => (state.refreshing ? state.cancel() : state.start())}
      />
    </Tooltip>
  )
}

export function TableToolbar({
  noun,
  placeholder,
  keyword,
  status,
  options,
  onKeyword,
  onFilter,
  refresh,
  reset,
  configure,
  children,
  management = false,
}: {
  noun: string
  placeholder: string
  keyword: string
  status: string
  options: { value: string; label: string }[]
  onKeyword: (s: string) => void
  onFilter: (s: string) => void
  refresh: ListRefresh
  reset: () => void
  configure?: () => void
  children: ReactNode
  management?: boolean
}) {
  const [toast, holder] = useToast()
  useEffect(() => {
    if (refresh.lastSuccess) toast('success', '已刷新' + noun + '列表')
  }, [refresh.lastSuccess, toast, noun])
  useEffect(() => {
    if (refresh.phase === 'failed') toast('error', '刷新失败，已保留原数据，请重试')
    if (refresh.phase === 'cancelled') toast('info', '已取消刷新')
  }, [refresh.phase, toast])
  return (
    <div className={management ? 'dtToolbar filters' : 'dtToolbar'}>
      {holder}
      <Input
        className="dtSearch"
        prefix={<Search size={16} />}
        allowClear
        aria-label={'搜索' + noun}
        placeholder={placeholder}
        value={keyword}
        onChange={(e) => onKeyword(e.target.value)}
      />
      <Select aria-label="状态筛选" options={options} value={status} onChange={onFilter} />
      <div className="dtButtons">
        <div className="dtUtilities">
          <RefreshButton state={refresh} />
          <Tooltip title="重置筛选">
            <Button aria-label={management ? '重置' : '重置筛选'} icon={<RotateCcw size={16} />} onClick={reset} />
          </Tooltip>
          {configure && (
            <Tooltip title="列设置">
              <Button icon={<Settings2 size={17} />} aria-label="列设置" onClick={configure} />
            </Tooltip>
          )}
        </div>
        <div className="dtCommands">{children}</div>
      </div>
    </div>
  )
}

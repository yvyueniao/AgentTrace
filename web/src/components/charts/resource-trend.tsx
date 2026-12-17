import { preferenceKey } from '../../app/preference-key'
import { useState, useRef, useEffect } from 'react'
import {
  Info,
  Maximize2,
  Expand,
  Shrink,
  SlidersHorizontal,
  Download,
  Table2,
  ChartSpline,
  FileImage,
  FileSpreadsheet,
  FileCode2,
} from 'lucide-react'
import { Button, Select, PopupHost, Dropdown, Modal, Popover, Tooltip } from '../primitives/ui'
import { localStamp, zoneLabel, offset } from './chart-time'
import { point, type ChartDefinition, type Samples } from './chart-model'
import { TimeSeriesChart, statistics } from './time-series'
import { exportSamples, exportChart } from './chart-export'
import './resource-trend.css'

import { ChartSettings } from './chart-settings'
import { readView, buildPlot, type View } from './chart-view'

export function useTrendView(definition: ChartDefinition, chartId?: string) {
  const [storageError, setError] = useState('')
  const key = chartId ? preferenceKey('trend.' + chartId + '.v1') : ''
  // Reinitialise on a changed schema even when two panels occupy the same React slot.
  const schema = JSON.stringify([key, definition])
  const [saved, change] = useState(() => ({ schema, view: readView(key, definition) }))
  if (saved.schema !== schema) {
    change({ schema, view: readView(key, definition) })
    setError('')
  }
  const { view } = saved
  function setView(update: Partial<View>) {
    const next = { ...view, ...update }
    change({ schema, view: next })
    if (key)
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        setError('当前浏览器无法保存图表偏好。')
      }
  }
  return { schema, definition, view, span: view.span, setView, storageError }
}
export function TrendPanel({
  windows,
  controls,
  tableFirst = false,
}: {
  windows: Record<number, Samples>
  controls: ReturnType<typeof useTrendView>
  tableFirst?: boolean
}) {
  const { definition, view, setView, storageError } = controls
  const { span, visible } = view
  const [large, expand] = useState(false)
  const [full, setFull] = useState(false)
  const [edit, open] = useState(false)
  const [table, toggle] = useState(tableFirst)
  const [error, setError] = useState('')
  const stage = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const sync = () => {
      setFull(!!document.fullscreenElement && document.fullscreenElement === stage.current)
      open(false)
    }
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  async function fullscreen() {
    setError('')
    open(false)
    try {
      if (full) await document.exitFullscreen()
      else if (stage.current?.requestFullscreen) await stage.current.requestFullscreen()
      else throw Error()
    } catch {
      setError('浏览器未能切换全屏，可继续使用放大视图。')
    }
  }
  const { axis, title, periods, source } = definition
  const { traces, data, clipped, zoom, invalid } = buildPlot(definition, view, windows)
  const { times } = data
  const now = times.at(-1)
  const step = times[1] - times[0]
  const interval =
    times.length < 2
      ? '单次采样'
      : times.slice(1).every((t, i) => t - times[i] === step)
        ? '每 ' + step / 1000 + ' 秒采样'
        : '不等间隔采样'
  const missing = data.traces.some((t) => t.values.includes(null))
  const notes = [zoom, clipped ? '部分数据超出当前范围' : '', missing ? '缺失采样处断线' : ''].filter(Boolean)
  async function download(format: string) {
    setError('')
    if (format === 'csv') {
      exportSamples(data, definition)
      return
    }
    const svg = stage.current?.querySelector<SVGSVGElement>('.plot svg')
    if (!svg) return
    try {
      await exportChart(
        svg,
        data,
        definition,
        format === 'svg' ? 'svg' : 'png',
        notes.filter((note) => note !== zoom).join(' · '),
      )
    } catch {
      setError('图表导出失败，请尝试其他格式。')
    }
  }
  const display = (
    <div className={'chartStage' + (large ? ' wide' : '')} ref={stage} data-bounds={data.bounds.join('–')}>
      <PopupHost host={full ? stage.current : null}>
        <div className="sectionHead">
          <h2>{title}</h2>
          <div className="tools">
            <Select
              aria-label="时间范围"
              value={span}
              options={periods.map((value) => ({ value, label: '近 ' + value + ' 分钟' }))}
              onChange={(value) => setView({ span: value })}
              popupMatchSelectWidth={130}
            />
            {!table && now !== undefined && (
              <Button
                icon={<SlidersHorizontal size={15} />}
                aria-label="图表设置"
                aria-haspopup="dialog"
                onClick={() => open(true)}
              >
                设置
              </Button>
            )}
            <div className="chartIcons">
              <Tooltip title={table ? '返回图表' : '采样明细'}>
                <Button
                  icon={table ? <ChartSpline size={17} /> : <Table2 size={17} />}
                  aria-label={table ? '返回图表' : '采样明细'}
                  onClick={() => {
                    open(false)
                    toggle(!table)
                  }}
                />
              </Tooltip>
              <Dropdown
                trigger={['click']}
                menu={{
                  onClick: ({ key }) => download(key),
                  items: [
                    ...(!table
                      ? [
                          { key: 'png', label: '导出 PNG 图片', icon: <FileImage size={16} /> },
                          { key: 'svg', label: '导出 SVG 矢量图', icon: <FileCode2 size={16} /> },
                        ]
                      : []),
                    {
                      key: 'csv',
                      label: '导出所选指标 · ' + times.length + ' 条 CSV',
                      icon: <FileSpreadsheet size={16} />,
                    },
                  ],
                }}
              >
                <Button
                  icon={<Download size={17} />}
                  title="导出"
                  aria-label="导出图表或数据"
                  disabled={now === undefined}
                  aria-haspopup="menu"
                />
              </Dropdown>
              {!large ? (
                <Button
                  icon={<Maximize2 size={16} />}
                  title="放大图表"
                  aria-label="放大图表"
                  onClick={() => {
                    open(false)
                    expand(true)
                  }}
                />
              ) : (
                <Button
                  icon={full ? <Shrink size={17} /> : <Expand size={17} />}
                  title={full ? '退出全屏' : '进入全屏'}
                  aria-label={full ? '退出全屏' : '进入全屏'}
                  onClick={fullscreen}
                />
              )}
            </div>
          </div>
        </div>
        {now === undefined ? (
          <div className="chartPlaceholder" role={invalid ? 'alert' : 'status'}>
            {invalid ? '采样时间或数值异常' : '当前时段暂无采样'}
          </div>
        ) : (
          <div className="plotSurface">
            <div className="legend">
              {traces.map((t, k) => (
                <button
                  key={t.id}
                  aria-pressed={visible[k]}
                  disabled={visible[k] && data.traces.length === 1}
                  onClick={() => setView({ visible: visible.map((v, i) => (k === i ? !v : v)) })}
                >
                  <i
                    className={'traceLine' + (t.dashed ? ' dashed' : '')}
                    style={{ '--ink': t.ink, '--night': t.night, height: t.width } as React.CSSProperties}
                  />
                  {t.name}
                  <strong>{point(t.values.at(-1), axis)}</strong>
                </button>
              ))}
              <Popover
                title={'图表信息 · ' + source}
                trigger="click"
                content={
                  <div className="chartInfo">
                    <div>
                      {localStamp(now)} 截止 · {zoneLabel(now)}
                    </div>
                    <div>{interval}</div>
                    {data.traces.map((t) => {
                      const stats = statistics(t, axis)
                      return (
                        <div key={t.id}>
                          {t.name}　{stats.range}
                          {stats.missing > 0 && '　缺失 ' + stats.missing + ' 点'}
                        </div>
                      )
                    })}
                  </div>
                }
              >
                <button type="button" className="infoTrigger" aria-label="图表信息">
                  <Info size={16} />
                </button>
              </Popover>
            </div>
            {!table && notes.length > 0 && (
              <div className="chartNotes" role="status">
                {notes.map((n) => (
                  <span key={n}>{n}</span>
                ))}
              </div>
            )}
            {(error || storageError) && <p role="alert">{error || storageError}</p>}
            {table ? (
              <div className="sampleTable" tabIndex={0}>
                <table aria-label="采样明细">
                  <thead>
                    <tr>
                      <th>采样时间（{zoneLabel(now)}）</th>
                      {data.traces.map((t) => (
                        <th key={t.id}>{t.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...times].reverse().map((time, i) => (
                      <tr key={time}>
                        <td>
                          {localStamp(time).slice(5)}
                          {offset(time) !== offset(now) && ' ' + offset(time)}
                        </td>
                        {data.traces.map((t) => (
                          <td key={t.id}>{point(t.values[times.length - 1 - i], axis)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <TimeSeriesChart key={span} {...data} />
            )}
          </div>
        )}
      </PopupHost>
    </div>
  )
  return (
    <>
      {!large && display}
      <Modal
        interaction="view"
        open={large}
        centered
        width="min(1440px, 100vw - 24px)"
        title={'放大视图 · ' + source}
        destroyOnHidden
        keyboard={!full && !edit}
        onCancel={() => {
          open(false)
          setError('')
          expand(false)
          setFull(false)
        }}
        footer={null}
      >
        {large && display}
      </Modal>
      {edit && (
        <ChartSettings
          key={controls.schema}
          view={view}
          definition={definition}
          windows={windows}
          container={full ? (stage.current ?? undefined) : undefined}
          close={() => open(false)}
          apply={(next) => {
            setView(next)
            open(false)
          }}
        />
      )}
    </>
  )
}

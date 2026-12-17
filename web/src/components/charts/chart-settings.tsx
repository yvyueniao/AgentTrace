import { useState } from 'react'
import { useDraftGuard } from '../overlays/use-draft-guard'
import { Check, RotateCcw } from 'lucide-react'
import { Button, InputNumber, Switch, stepLabels, Modal, Segmented } from '../primitives/ui'
import { validBounds, type ChartDefinition, type Samples } from './chart-model'
import { TimeSeriesChart } from './time-series'
import { buildPlot, colors, conflictingLines, defaultView, type View, type LineStyle } from './chart-view'

export function ChartSettings({
  view,
  definition,
  windows,
  container,
  close,
  apply,
}: {
  view: View
  definition: ChartDefinition
  windows: Record<number, Samples>
  container?: HTMLElement
  close: () => void
  apply: (next: View) => void
}) {
  const { periods, axis } = definition
  const [low, high] = axis.domain
  const normal = axis.defaultLabel ?? '默认范围'
  const unit = axis.unit ? ' (' + axis.unit + ')' : ''
  const [draft, setDraft] = useState(view)
  const [tab, setTab] = useState('坐标轴')
  const [custom, setCustom] = useState(!!view.bounds)
  const [min, setMin] = useState<number | null>(view.bounds?.[0] ?? low)
  const [max, setMax] = useState<number | null>(view.bounds?.[1] ?? high)
  const valid = min !== null && max !== null && validBounds([min, max], axis)
  const invalid = custom && !valid
  const next: View = { ...draft, bounds: custom && valid ? [min, max] : null }
  const dirty =
    invalid ||
    next.span !== view.span ||
    next.ticks !== view.ticks ||
    next.fit !== view.fit ||
    next.seconds !== view.seconds ||
    next.grid !== view.grid ||
    next.fill !== view.fill ||
    next.markers !== view.markers ||
    next.bounds?.[0] !== view.bounds?.[0] ||
    next.bounds?.[1] !== view.bounds?.[1] ||
    next.lines.some(({ color, dashed, width }, i) => {
      const original = view.lines[i]
      return color !== original.color || dashed !== original.dashed || width !== original.width
    })
  const guard = useDraftGuard(dirty, close)
  const { data, traces, clipped, zoom } = buildPlot(definition, next, windows)
  const duplicate = conflictingLines(draft.lines)
  function patch(changes: Partial<View>) {
    setDraft((prev) => ({ ...prev, ...changes }))
  }
  function line(k: number, changes: Partial<LineStyle>) {
    patch({ lines: draft.lines.map((item, i) => (k === i ? { ...item, ...changes } : item)) })
  }
  function reset() {
    setDraft({ ...defaultView(definition), visible: view.visible })
    setCustom(false)
    setMin(low)
    setMax(high)
  }
  function toggle(key: 'seconds' | 'grid' | 'fill' | 'markers', label: string) {
    return (
      <label className="chartToggle">
        {label}
        <Switch size="small" aria-label={label} checked={draft[key]} onChange={(value) => patch({ [key]: value })} />
      </label>
    )
  }
  return (
    <Modal
      open
      centered
      width={560}
      interaction={guard.interaction}
      title={guard.confirming ? '放弃未保存的修改？' : '图表设置'}
      className="trendSettings"
      fullscreenHost={container}
      onCancel={guard.confirming ? guard.resume : guard.cancel}
      footer={
        guard.confirming ? (
          <>
            <Button autoFocus onClick={guard.resume}>
              继续编辑
            </Button>
            <Button danger onClick={guard.discard}>
              放弃修改
            </Button>
          </>
        ) : (
          <div className="chartFooter">
            <Button type="text" onClick={reset} icon={<RotateCcw size={14} />}>
              恢复默认
            </Button>
            <Button onClick={guard.cancel}>取消</Button>
            <Button type="primary" disabled={invalid || duplicate} onClick={() => guard.commit(() => apply(next))}>
              应用
            </Button>
          </div>
        )
      }
    >
      {guard.confirming ? (
        <p>本次图表设置将不会保存。</p>
      ) : (
        <div className="chartOptions">
          <div className="chartPreview plotSurface" inert>
            <TimeSeriesChart {...data} />
          </div>
          <Segmented aria-label="图表设置分类" block options={['坐标轴', '线条与填充']} value={tab} onChange={setTab} />
          {duplicate && <div role="alert">曲线颜色和线型重复，请在「线条与填充」中调整其中一项。</div>}
          {tab === '坐标轴' ? (
            <>
              <section>
                <h3>横轴 · 时间</h3>
                <div className="chartField">
                  时间范围
                  <Segmented
                    aria-label="横轴时间范围"
                    value={draft.span}
                    options={periods.map((value) => ({ value, label: value + ' 分钟' }))}
                    onChange={(span) => patch({ span })}
                  />
                </div>
                <div className="chartField">
                  刻度密度
                  <Segmented<View['ticks']>
                    aria-label="横轴刻度密度"
                    value={draft.ticks}
                    options={['精简', '自动', '密集']}
                    onChange={(ticks) => patch({ ticks })}
                  />
                </div>
                <div className="chartChecks">
                  {toggle('seconds', '显示秒数')}
                  {toggle('grid', '水平网格线')}
                </div>
              </section>
              <section>
                <h3>纵轴 · {axis.name}</h3>
                <Segmented
                  aria-label="纵轴显示范围"
                  block
                  options={[normal, '适应数据', '自定义']}
                  value={custom ? '自定义' : draft.fit ? '适应数据' : normal}
                  onChange={(v) => {
                    setCustom(v === '自定义')
                    patch({ fit: v === '适应数据' })
                  }}
                />
                {custom && (
                  <div className="chartLimits">
                    <label>
                      下限{unit}
                      <InputNumber
                        ref={stepLabels('纵轴下限')}
                        aria-label="下限"
                        precision={axis.precision}
                        step={axis.precision > 1 ? 10 ** -axis.precision : 1}
                        value={min}
                        onChange={setMin}
                        status={invalid ? 'error' : undefined}
                      />
                    </label>
                    <label>
                      上限{unit}
                      <InputNumber
                        ref={stepLabels('纵轴上限')}
                        aria-label="上限"
                        precision={axis.precision}
                        step={axis.precision > 1 ? 10 ** -axis.precision : 1}
                        value={max}
                        onChange={setMax}
                        status={invalid ? 'error' : undefined}
                      />
                    </label>
                  </div>
                )}
                {invalid ? (
                  <div role="alert">
                    请输入{axis.limits ? ' ' + axis.limits.join('–') + ' 之间的' : '有效'}数值，下限须小于上限。
                  </div>
                ) : (
                  zoom && (
                    <div role="status">
                      {zoom}
                      {clipped && '，部分采样点将在图外。'}
                    </div>
                  )
                )}
              </section>
            </>
          ) : (
            <>
              {traces.map((t, k) => (
                <section key={t.id}>
                  <div className="chartField">
                    <h3>
                      {t.name}
                      {!draft.visible[k] && '（已隐藏）'}
                    </h3>
                    <div className="chartColors">
                      {colors.map(([name, ink, night], i) => (
                        <button
                          key={name}
                          type="button"
                          aria-label={t.name + ' · ' + name}
                          title={name}
                          aria-pressed={draft.lines[k].color === i}
                          className="traceLine"
                          style={{ '--ink': ink, '--night': night } as React.CSSProperties}
                          onClick={() => line(k, { color: i })}
                        >
                          {draft.lines[k].color === i && <Check size={14} strokeWidth={3} />}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="chartField chartStroke">
                    <Segmented
                      aria-label={t.name + '线型'}
                      options={['实线', '虚线']}
                      value={t.dashed ? '虚线' : '实线'}
                      onChange={(v) => line(k, { dashed: v === '虚线' })}
                    />
                    <Segmented
                      aria-label={t.name + '线宽'}
                      options={[1, 2, 3].map((width) => ({ value: width, label: width + ' px' }))}
                      value={t.width}
                      onChange={(width) => line(k, { width })}
                    />
                  </div>
                </section>
              ))}
              <section className="chartChecks">
                {toggle('fill', '渐变填充')}
                {toggle('markers', '数据点')}
              </section>
            </>
          )}
        </div>
      )}
    </Modal>
  )
}

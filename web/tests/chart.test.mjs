import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { defaultView, buildPlot, readView } from '../src/components/charts/chart-view.ts'
import { point, validBounds } from '../src/components/charts/chart-model.ts'
const axis = { name: '偏差', precision: 4, unit: 'ms', domain: [-1, 1] }
const chart = { axis, periods: [5], initialSpan: 5, series: [{ id: 'offset', name: '偏移量', color: 2 }] }
const chartView = { ...defaultView(chart), fit: true }
const makePlot = (times, offset) => buildPlot(chart, chartView, { 5: { times, values: { offset } } })
test('格式化零值和缺失，校验纵轴范围', () => {
  assert.equal(point(0, axis), '0.0000ms')
  assert.equal(point(null, axis), '缺失')
  assert.equal(validBounds([-2, 350], axis), true)
  assert.equal(validBounds([-2, 350], { ...axis, limits: [0, 100] }), false)
})

test('空值、非法采样、重复时间和不匹配的长度', () => {
  assert.deepEqual(makePlot([], []).data.times, [])
  assert.deepEqual(makePlot([1, 2], [null, null]).data.bounds, axis.domain)
  assert(makePlot([1, 2], [1]).invalid)
  assert(makePlot([1, 1], [1, 2]).invalid)
  assert(makePlot([1, 2], [Infinity, 2]).invalid)
  assert(makePlot([NaN], [1]).invalid)
})

test('单点正负值和零均有可见区间', () => {
  for (const v of [-250, 0, 0.0002, 5400]) {
    const [lo, hi] = makePlot([1], [v]).data.bounds
    assert(lo < v && v < hi)
  }
})

test('拒绝重复系列编号', () => {
  assert.throws(() => defaultView({ ...chart, series: [...chart.series, ...chart.series] }))
})

test.each(['{', 'null', JSON.stringify({ ...chartView, visible: [false] })])('无效偏好回退到当前定义 %s', (raw) => {
  vi.stubGlobal('localStorage', { getItem: () => raw })
  assert.deepEqual(readView('test', chart), defaultView(chart))
})
test('重排系列后按稳定编号还原可见性', () => {
  const two = { ...chart, series: [...chart.series, { id: 'alt', name: '对照', color: 1 }] }
  const saved = { ...defaultView(two), visible: [false, true] }
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(saved) })
  const result = readView('test', { ...two, series: [...two.series].reverse() })
  assert.deepEqual(result.visible, [true, false])
  assert.deepEqual(
    result.lines.map((l) => l.id),
    ['alt', 'offset'],
  )
})

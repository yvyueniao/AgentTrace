import { localStamp, zone, offset } from './chart-time'
import { rangeLabel, type ChartDefinition } from './chart-model'
import { caption, type PlotData } from './time-series'

function save(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.download = name
  const url = URL.createObjectURL(blob)
  link.href = url
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function csvCell(value: string | number) {
  const text = typeof value === 'string' && /^[\s]*[=+@-]/.test(value) ? "'" + value : String(value)
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}
function heading(name: string, unit: string) {
  return unit ? name + ' (' + unit + ')' : name
}
export function exportSamples({ times, traces, axis }: PlotData, definition: ChartDefinition) {
  const header = [definition.source + ' · 采样时间 (' + zone + ')', ...traces.map((t) => heading(t.name, axis.unit))]
  const rows = times.map((t, i) => [localStamp(t) + ' ' + offset(t), ...traces.map((trace) => trace.values[i] ?? '')])
  save(
    new Blob(['\ufeff' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
    definition.filename + '.csv',
  )
}

// Reuse the active geometry, but embed a standalone light palette for the file.
export async function exportChart(
  source: SVGSVGElement,
  data: PlotData,
  definition: ChartDefinition,
  format: 'png' | 'svg',
  notice: string,
) {
  const { width, height } = source.getBoundingClientRect()
  const w = Math.max(760, Math.ceil(width) + 48)
  const perRow = Math.max(1, Math.floor((w - 48) / 200))
  const extra = Math.max(0, Math.ceil(data.traces.length / perRow) - 1) * 24
  const h = Math.ceil(height) + 142 + extra
  const ns = 'http://www.w3.org/2000/svg'
  const graphic = document.createElementNS(ns, 'svg')
  graphic.setAttribute('width', String(w))
  graphic.setAttribute('height', String(h))
  graphic.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
  function label(content: string, x: number, y: number, color = '#475569', size = 14) {
    const text = document.createElementNS(ns, 'text')
    text.setAttribute('x', String(x))
    text.setAttribute('y', String(y))
    text.setAttribute('fill', color)
    text.setAttribute('font-size', String(size))
    text.textContent = content
    graphic.append(text)
  }
  const bg = document.createElementNS(ns, 'rect')
  bg.setAttribute('width', '100%')
  bg.setAttribute('height', '100%')
  bg.setAttribute('fill', '#ffffff')
  graphic.append(bg)
  label(definition.title + ' · ' + definition.source, 24, 32, '#15223a', 19)
  label(caption(data), 24, 59)
  data.traces.forEach((t, i) => {
    const x = 24 + (i % perRow) * 200
    const y = 81 + Math.floor(i / perRow) * 24
    const sample = document.createElementNS(ns, 'line')
    sample.setAttribute('x1', String(x))
    sample.setAttribute('x2', String(x + 24))
    sample.setAttribute('y1', String(y))
    sample.setAttribute('y2', String(y))
    sample.setAttribute('stroke', t.ink)
    sample.setAttribute('stroke-width', String(t.width))
    if (t.dashed) sample.setAttribute('stroke-dasharray', '6 4')
    graphic.append(sample)
    label(heading(t.name, data.axis.unit), x + 32, y + 5, t.ink)
  })
  const plot = source.cloneNode(true) as SVGSVGElement
  plot.setAttribute('width', String(width))
  plot.setAttribute('height', String(height))
  plot.setAttribute('x', String((w - width) / 2))
  plot.setAttribute('y', String(94 + extra))
  plot.querySelectorAll('[data-cursor]').forEach((node) => node.remove())
  plot.querySelectorAll('text').forEach((el) => {
    el.setAttribute('fill', '#475569')
    el.setAttribute('font-size', '12')
  })
  plot.querySelectorAll('line').forEach((el) => el.setAttribute('stroke', '#d3dce9'))
  plot.querySelectorAll<SVGGElement>('[data-ink]').forEach((el) => {
    el.setAttribute('color', el.dataset.ink!)
    el.removeAttribute('style')
  })
  graphic.append(plot)
  const axis = data.bounds.some((v, i) => v !== data.axis.domain[i]) ? '纵轴缩放至 ' : '纵轴 '
  label(axis + rangeLabel(data.bounds, data.axis) + (notice ? ' · ' + notice : ''), 24, h - 17)
  const blob = new Blob([new XMLSerializer().serializeToString(graphic)], {
    type: 'image/svg+xml;charset=utf-8',
  })
  const end = data.times[data.times.length - 1]
  const filename =
    definition.filename +
    '_近' +
    Math.round((end - data.times[0]) / 60000) +
    '分钟_' +
    localStamp(end).replace(/[-:]/g, '').replace(' ', '_') +
    '.' +
    format
  if (format === 'svg') {
    save(blob, filename)
    return
  }
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = w * 2
    canvas.height = h * 2
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('canvas unavailable')
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png')
    })
    if (!png) throw Error('PNG encoding failed')
    save(png, filename)
  } finally {
    URL.revokeObjectURL(url)
  }
}

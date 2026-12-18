import { CanvasTexture, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace } from 'three'
import type { AppSummary } from '../../domain/agenttrace'
import type { AppStateView } from '../apps/status'
import type { ScenePalette } from './scene-palette'

const WIDTH = 1600
const HEIGHT = 544
const INK = '#e8eefc'
const MUTED = '#93a4c4'
const PANEL = '#16233a'
const BOARD = '#0d1728'

function hex(color: number) {
  return '#' + color.toString(16).padStart(6, '0')
}

// 后墙监控大屏：画布贴图，状态变化时重绘；所有数字来自真实应用列表。
export function createWallScreen(palette: ScenePalette) {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d')
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  const mesh = new Mesh(
    new PlaneGeometry(9.4, 3.2),
    new MeshStandardMaterial({ map: texture, roughness: 0.62, emissive: 0xffffff, emissiveMap: texture, emissiveIntensity: 0.22 }),
  )

  function draw(data: { apps: AppSummary[]; states: Map<string, AppStateView>; now?: Date }) {
    if (!context) return
    const now = data.now ?? new Date()
    const total = data.apps.length
    const running = data.apps.filter((app) => data.states.get(app.id)?.running)
    const memory = running.reduce((sum, app) => sum + (app.memMB ?? 0), 0)
    const attention = data.apps.filter((app) => data.states.get(app.id)?.needsAttention).length

    context.fillStyle = BOARD
    context.fillRect(0, 0, WIDTH, HEIGHT)
    context.fillStyle = '#1b2a44'
    context.fillRect(28, 28, WIDTH - 56, HEIGHT - 56)

    context.fillStyle = INK
    context.font = '600 44px "Microsoft YaHei", "Noto Sans SC", sans-serif'
    context.fillText('AgentTrace 监控大屏', 64, 100)
    context.fillStyle = MUTED
    context.font = '400 24px "Microsoft YaHei", "Noto Sans SC", sans-serif'
    context.textAlign = 'right'
    context.fillText(`本机实时 · ${total} 个托管软件`, WIDTH - 64, 96)
    context.textAlign = 'left'

    const blocks = [
      ['托管总数', String(total), '个'],
      ['运行中', String(running.length), '个'],
      ['总内存占用', memory.toFixed(0), 'MB'],
      ['需关注', String(attention), '个'],
    ]
    blocks.forEach(([label, value, unit], index) => {
      const x = 64 + index * 372
      context.fillStyle = PANEL
      context.fillRect(x, 140, 336, 118)
      context.fillStyle = MUTED
      context.font = '400 22px "Microsoft YaHei", "Noto Sans SC", sans-serif'
      context.fillText(label, x + 22, 180)
      context.fillStyle = INK
      context.font = '700 48px "Microsoft YaHei", "Noto Sans SC", sans-serif'
      context.fillText(value, x + 22, 236)
      context.fillStyle = MUTED
      context.font = '400 20px "Microsoft YaHei", "Noto Sans SC", sans-serif'
      context.fillText(unit, x + 30 + context.measureText(value).width, 236)
    })

    // 右侧实时内存柱状：最多 6 个运行中的软件。
    context.fillStyle = MUTED
    context.font = '400 22px "Microsoft YaHei", "Noto Sans SC", sans-serif'
    context.fillText('实时内存（运行中）', 64, 318)
    const peak = Math.max(1, ...running.slice(0, 6).map((app) => app.memMB ?? 0))
    running.slice(0, 6).forEach((app, index) => {
      const height = Math.max(10, ((app.memMB ?? 0) / peak) * 104)
      const x = 72 + index * 58
      context.fillStyle = hex(palette.shirt[app.type])
      context.fillRect(x, 448 - height, 34, height)
      context.fillStyle = MUTED
      context.font = '400 15px "Microsoft YaHei", "Noto Sans SC", sans-serif'
      context.fillText(app.name.slice(0, 4), x - 6, 474)
    })

    context.fillStyle = MUTED
    context.font = '400 22px "Microsoft YaHei", "Noto Sans SC", sans-serif'
    context.fillText('状态一览', 520, 318)
    data.apps.slice(0, 12).forEach((app, index) => {
      const state = data.states.get(app.id)
      const x = 528 + (index % 6) * 74
      const y = 352 + Math.floor(index / 6) * 46
      context.fillStyle = state ? hex(palette.status[state.kind]) : hex(palette.status.stopped)
      context.beginPath()
      context.arc(x, y, 12, 0, Math.PI * 2)
      context.fill()
      context.fillStyle = MUTED
      context.font = '400 14px "Microsoft YaHei", "Noto Sans SC", sans-serif'
      context.fillText(app.name.slice(0, 5), x - 18, y + 32)
    })

    context.fillStyle = MUTED
    context.font = '400 20px "Microsoft YaHei", "Noto Sans SC", sans-serif'
    context.textAlign = 'right'
    context.fillText(now.toLocaleTimeString('zh-CN', { hour12: false }), WIDTH - 64, 500)
    context.textAlign = 'left'
    texture.needsUpdate = true
  }

  function dispose() {
    texture.dispose()
    mesh.geometry.dispose()
    ;(mesh.material as MeshStandardMaterial).dispose()
  }

  return { mesh, draw, dispose }
}

import { Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import { ROOM } from './build'
import { labelText } from './state'
import { sceneFont, sceneInk, type ScenePalette } from './scene-palette'
import { canvasTexture } from './textures'
import type { AppStateView } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'

const WIDTH = 1600
const HEIGHT = 544

const DOT_COLOR: Record<AppStateView['tone'], string> = {
  success: sceneInk.wall.good,
  info: sceneInk.wall.info,
  warning: sceneInk.wall.warn,
  error: sceneInk.wall.bad,
  neutral: sceneInk.wall.muted,
}

// 后墙监控大屏：画布贴图，状态变化时重绘；所有数字来自真实应用列表。
export function createWallScreen() {
  const texture = canvasTexture(WIDTH, HEIGHT, () => {})
  const mesh = new Mesh(new PlaneGeometry(10, 3.4), new MeshBasicMaterial({ map: texture }))
  mesh.position.set(-0.6, 3.4, -ROOM.D / 2 + 0.13)
  let last = ''

  function draw(data: {
    apps: readonly AppSummary[]
    states: Map<string, AppStateView>
    palette: ScenePalette
    key: string
  }) {
    const { apps, states, palette } = data
    const signature =
      data.key + '|' + apps.map((app) => `${app.id}:${states.get(app.id)?.kind}:${app.memMB}:${app.name}`).join('|')
    if (signature === last) return
    last = signature
    const canvas = texture.image as HTMLCanvasElement
    const x = canvas.getContext('2d')
    if (!x) return
    const w = canvas.width
    const h = canvas.height
    const ink = sceneInk.wall

    const bg = x.createLinearGradient(0, 0, 0, h)
    bg.addColorStop(0, ink.top)
    bg.addColorStop(1, ink.bottom)
    x.fillStyle = bg
    x.fillRect(0, 0, w, h)
    x.strokeStyle = ink.grid
    x.lineWidth = 1
    for (let i = 0; i < w; i += 40) {
      x.beginPath()
      x.moveTo(i, 0)
      x.lineTo(i, h)
      x.stroke()
    }
    for (let j = 0; j < h; j += 40) {
      x.beginPath()
      x.moveTo(0, j)
      x.lineTo(w, j)
      x.stroke()
    }

    const view = (app: AppSummary) => states.get(app.id)
    const running = apps.filter((app) => view(app)?.running)
    const memory = running.reduce((sum, app) => sum + (app.memMB ?? 0), 0)
    const attention = apps.filter((app) => view(app)?.needsAttention).length

    x.fillStyle = ink.title
    x.font = '800 46px ' + sceneFont
    x.textBaseline = 'alphabetic'
    x.textAlign = 'left'
    x.fillText('AgentTrace 监控大屏', 48, 74)
    x.fillStyle = ink.subtitle
    x.font = '500 24px ' + sceneFont
    x.textAlign = 'right'
    x.fillText('本机实时 · ' + apps.length + ' 个托管软件', w - 48, 70)

    const kpis: [string, string | number, string][] = [
      ['托管总数', apps.length, ink.title],
      ['运行中', running.length, ink.good],
      ['总内存占用', Math.round(memory) + ' MB', ink.info],
      ['需关注', attention, attention ? ink.warn : ink.good],
    ]
    kpis.forEach(([label, value, color], i) => {
      const bx = 48 + i * 250
      const by = 110
      x.fillStyle = ink.panel
      x.fillRect(bx, by, 226, 150)
      x.fillStyle = ink.label
      x.font = '500 24px ' + sceneFont
      x.textAlign = 'left'
      x.fillText(label, bx + 20, by + 44)
      x.fillStyle = color
      x.font = '800 58px ' + sceneFont
      x.fillText(String(value), bx + 20, by + 118)
    })

    // 右侧：每个运行中软件的内存柱。
    const px = 1070
    const py = 110
    x.fillStyle = ink.panel
    x.fillRect(px, py, 482, 390)
    x.fillStyle = ink.label
    x.font = '500 24px ' + sceneFont
    x.fillText('实时内存（运行中）', px + 20, py + 40)
    const max = Math.max(100, ...running.map((app) => app.memMB ?? 0))
    running.slice(0, 6).forEach((app, i) => {
      const yy = py + 70 + i * 52
      const bw = Math.round(((app.memMB ?? 0) / max) * 250)
      x.fillStyle = ink.bar
      x.font = '500 22px ' + sceneFont
      x.textAlign = 'left'
      x.fillText(app.name.slice(0, 7), px + 20, yy + 22)
      x.fillStyle = palette.kind[app.type] ?? palette.kind.web_service
      x.fillRect(px + 180, yy, bw, 28)
      x.fillStyle = ink.title
      x.fillText(Math.round(app.memMB ?? 0) + ' MB', px + 190 + bw, yy + 22)
    })
    if (!running.length) {
      x.fillStyle = ink.label
      x.font = '500 26px ' + sceneFont
      x.fillText('现在没有软件在运行', px + 20, py + 110)
    }

    // 下方：全部软件状态点阵。
    x.textAlign = 'left'
    x.fillStyle = ink.label
    x.font = '500 24px ' + sceneFont
    x.fillText('状态一览', 48, 318)
    apps.slice(0, 12).forEach((app, i) => {
      const state = view(app)
      const bx = 48 + (i % 6) * 168
      const by = 342 + Math.floor(i / 6) * 86
      x.fillStyle = ink.panel
      x.fillRect(bx, by, 154, 70)
      x.fillStyle = state ? DOT_COLOR[state.tone] : ink.muted
      x.beginPath()
      x.arc(bx + 22, by + 24, 9, 0, 7)
      x.fill()
      x.fillStyle = ink.title
      x.font = '600 21px ' + sceneFont
      x.fillText(app.name.slice(0, 6), bx + 40, by + 31)
      x.fillStyle = ink.label
      x.font = '500 18px ' + sceneFont
      // 格子窄：写入活动异常只放状态名，速率留在头顶浮标与快捷卡里。
      const text = state
        ? state.kind === 'write-alert'
          ? state.label
          : labelText(app, state).replace(/ · .*/, '')
        : ''
      x.fillText(text.slice(0, 9), bx + 14, by + 58)
    })
    texture.needsUpdate = true
  }

  function dispose() {
    texture.dispose()
    mesh.geometry.dispose()
    ;(mesh.material as MeshBasicMaterial).dispose()
  }

  return { mesh, draw, dispose }
}

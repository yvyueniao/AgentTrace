import { Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import { ROOM } from './build'
import { FLOOR_CAPACITY } from './layout'
import { sceneFont, type SceneInk, type ScenePalette } from './scene-palette'
import { canvasTexture } from './textures'
import type { AppStateView } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'

const WIDTH = 1600
const HEIGHT = 544

function roundRect(x: CanvasRenderingContext2D, rx: number, ry: number, rw: number, rh: number, r: number) {
  const rad = Math.min(r, rw / 2, rh / 2)
  x.beginPath()
  x.moveTo(rx + rad, ry)
  x.lineTo(rx + rw - rad, ry)
  x.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rad)
  x.lineTo(rx + rw, ry + rh - rad)
  x.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rad, ry + rh)
  x.lineTo(rx + rad, ry + rh)
  x.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rad)
  x.lineTo(rx, ry + rad)
  x.quadraticCurveTo(rx, ry, rx + rad, ry)
  x.closePath()
}

// 后墙监控大屏：精简大字 HUD 看板，主视角一眼看清核心状态与 Top 4 内存占用。
export function createWallScreen() {
  const texture = canvasTexture(WIDTH, HEIGHT, () => {})
  const mesh = new Mesh(new PlaneGeometry(10, 3.4), new MeshBasicMaterial({ map: texture }))
  mesh.position.set(-0.6, 3.4, -ROOM.D / 2 + 0.13)
  let last = ''

  function draw(data: {
    apps: readonly AppSummary[]
    states: Map<string, AppStateView>
    palette: ScenePalette
    ink: SceneInk
    key: string
    floor?: number
    totalFloors?: number
    floorApps?: readonly AppSummary[]
  }) {
    const { apps, states, palette, floor, totalFloors, floorApps } = data
    const shownList = floorApps ?? apps
    const signature =
      data.key +
      '|' +
      String(floor ?? 0) +
      '|' +
      String(totalFloors ?? 0) +
      '|' +
      apps.map((app) => `${app.id}:${states.get(app.id)?.kind}:${Math.round(app.memMB ?? 0)}:${app.name}`).join('|') +
      '|' +
      shownList.map((app) => app.id).join(',')
    if (signature === last) return
    last = signature

    const canvas = texture.image as HTMLCanvasElement
    const x = canvas.getContext('2d')
    if (!x) return
    const w = canvas.width
    const h = canvas.height
    const ink = data.ink.wall

    const bg = x.createLinearGradient(0, 0, 0, h)
    bg.addColorStop(0, ink.top)
    bg.addColorStop(1, ink.bottom)
    x.fillStyle = bg
    x.fillRect(0, 0, w, h)

    // 细腻暗网格底纹
    x.strokeStyle = ink.grid
    x.lineWidth = 1
    for (let i = 0; i < w; i += 48) {
      x.beginPath()
      x.moveTo(i, 0)
      x.lineTo(i, h)
      x.stroke()
    }
    for (let j = 0; j < h; j += 48) {
      x.beginPath()
      x.moveTo(0, j)
      x.lineTo(w, j)
      x.stroke()
    }

    const view = (app: AppSummary) => states.get(app.id)
    const running = apps.filter((app) => view(app)?.running)
    const memory = running.reduce((sum, app) => sum + (app.memMB ?? 0), 0)
    const attention = apps.filter((app) => view(app)?.needsAttention).length

    // 顶栏：品牌标题 + LIVE 呼吸点 + 楼层胶囊
    x.fillStyle = ink.good
    x.beginPath()
    x.arc(62, 62, 10, 0, Math.PI * 2)
    x.fill()
    x.fillStyle = ink.title
    x.font = '800 46px ' + sceneFont
    x.textAlign = 'left'
    x.textBaseline = 'alphabetic'
    x.fillText('AgentTrace', 88, 76)

    roundRect(x, 356, 42, 86, 36, 18)
    x.fillStyle = 'rgba(16, 185, 129, 0.18)'
    x.fill()
    x.fillStyle = ink.good
    x.font = '700 22px ' + sceneFont
    x.textAlign = 'center'
    x.fillText('LIVE', 399, 68)

    const floorPillText = floor ? `当前 ${floor}F · 全楼 ${apps.length} 个软件` : `本机实时 · ${apps.length} 个软件`
    roundRect(x, w - 418, 38, 370, 44, 22)
    x.fillStyle = ink.panel
    x.fill()
    x.fillStyle = ink.subtitle
    x.font = '600 24px ' + sceneFont
    x.textAlign = 'center'
    x.fillText(floorPillText, w - 233, 68)

    // 左半屏上排 2 张超大圆角 KPI 卡（运行中 / 总内存）
    const cardY = 114
    const cardW = 384
    const cardH = 186
    const drawKpiCard = (cx: number, label: string, value: string, color: string, sub: string, ratio?: number) => {
      roundRect(x, cx, cardY, cardW, cardH, 20)
      x.fillStyle = ink.panel
      x.fill()
      roundRect(x, cx + 24, cardY, cardW - 48, 6, 3)
      x.fillStyle = color
      x.fill()

      x.textAlign = 'left'
      x.fillStyle = ink.label
      x.font = '600 26px ' + sceneFont
      x.fillText(label, cx + 28, cardY + 52)

      x.fillStyle = color
      x.font = '800 66px ' + sceneFont
      x.fillText(value, cx + 28, cardY + 128)

      if (ratio !== undefined) {
        roundRect(x, cx + 28, cardY + 150, cardW - 56, 12, 6)
        x.fillStyle = 'rgba(255,255,255,0.12)'
        x.fill()
        if (ratio > 0) {
          roundRect(x, cx + 28, cardY + 150, Math.max(16, (cardW - 56) * Math.min(1, ratio)), 12, 6)
          x.fillStyle = color
          x.fill()
        }
      } else {
        x.fillStyle = ink.subtitle
        x.font = '500 22px ' + sceneFont
        x.fillText(sub, cx + 28, cardY + 164)
      }
    }

    const ratio = apps.length > 0 ? running.length / apps.length : 0
    drawKpiCard(48, '运行中', `${running.length} / ${apps.length}`, ink.good, '', ratio)
    drawKpiCard(456, '总内存占用', `${Math.round(memory)} MB`, ink.info, '全部运行实例进程树汇总')

    // 左半屏下排：大字全局健康卡
    const healthY = 324
    const healthW = 792
    const healthH = 176
    const healthColor = attention > 0 ? ink.warn : ink.good
    roundRect(x, 48, healthY, healthW, healthH, 20)
    x.fillStyle = ink.panel
    x.fill()
    x.fillStyle = healthColor
    x.beginPath()
    x.arc(104, healthY + healthH / 2, 20, 0, Math.PI * 2)
    x.fill()
    x.textAlign = 'left'
    x.fillStyle = ink.title
    x.font = '800 40px ' + sceneFont
    x.fillText(attention > 0 ? `${attention} 个软件需要关注` : '运行状态良好 · 全部正常', 146, healthY + 80)
    x.fillStyle = ink.subtitle
    x.font = '500 24px ' + sceneFont
    x.fillText(
      attention > 0 ? '请查看办公室中带警示标志的工位或前往体检处理' : '未发现启动异常或高写入负载',
      146,
      healthY + 126,
    )

    // 右半屏：实时内存 Top 4（或 2F 空楼层预留提示）
    const rx = 872
    const rw = 680
    const rh = 386
    roundRect(x, rx, cardY, rw, rh, 20)
    x.fillStyle = ink.panel
    x.fill()

    if (floor && floorApps && floorApps.length === 0) {
      x.textAlign = 'center'
      x.fillStyle = ink.title
      x.font = '800 42px ' + sceneFont
      x.fillText(`${floor}F 扩展办公区`, rx + rw / 2, cardY + 170)
      x.fillStyle = ink.subtitle
      x.font = '500 24px ' + sceneFont
      x.fillText(`每层最多容纳 ${FLOOR_CAPACITY} 个软件，1F 满员后自动入驻`, rx + rw / 2, cardY + 225)
    } else {
      x.textAlign = 'left'
      x.fillStyle = ink.label
      x.font = '600 26px ' + sceneFont
      x.fillText('实时内存占用 Top 4', rx + 30, cardY + 52)
      const top4 = [...running].sort((a, b) => (b.memMB ?? 0) - (a.memMB ?? 0)).slice(0, 4)
      const maxMem = Math.max(100, ...top4.map((app) => app.memMB ?? 0))
      if (top4.length === 0) {
        x.textAlign = 'center'
        x.fillStyle = ink.subtitle
        x.font = '500 28px ' + sceneFont
        x.fillText('当前暂无运行中的软件', rx + rw / 2, cardY + 215)
      } else {
        top4.forEach((app, idx) => {
          const yy = cardY + 96 + idx * 70
          const mem = Math.round(app.memMB ?? 0)
          const barW = Math.max(12, Math.round(((app.memMB ?? 0) / maxMem) * 280))
          x.textAlign = 'left'
          x.fillStyle = ink.title
          x.font = '600 26px ' + sceneFont
          x.fillText(app.name.slice(0, 8), rx + 30, yy + 24)

          roundRect(x, rx + 258, yy + 2, 280, 24, 12)
          x.fillStyle = 'rgba(255,255,255,0.08)'
          x.fill()

          roundRect(x, rx + 258, yy + 2, barW, 24, 12)
          x.fillStyle = palette.kind[app.type] ?? palette.kind.web_service
          x.fill()

          x.textAlign = 'right'
          x.fillStyle = ink.title
          x.font = '700 26px ' + sceneFont
          x.fillText(`${mem} MB`, rx + rw - 28, yy + 24)
        })
      }
    }

    texture.needsUpdate = true
  }

  function dispose() {
    texture.dispose()
    mesh.geometry.dispose()
    ;(mesh.material as MeshBasicMaterial).dispose()
  }

  return { mesh, draw, dispose }
}

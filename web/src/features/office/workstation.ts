import {
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
} from 'three'
import { GEO, WORKSTATION_SCALE, batch, glow, lam } from './build'
import { layoutFloorSeats } from './layout'
import { resolveAppState } from './state'
import { bangTexture, screenTexture, sleepTexture, type ScreenKind } from './textures'
import type { Anchor, Character, OfficeKits, SceneThemeTokens } from './kits'
import type { AppStateKind, AppStateView } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'

export type Puff = { mesh: Mesh<BufferGeometry, MeshBasicMaterial>; x: number; z: number; p: number }
export type SleepMark = { sprite: Sprite; x: number; z: number; p: number }

export type Workstation = Anchor & {
  id: string
  app: AppSummary
  state: AppStateView
  character: Character
  proxy: Mesh
  ring: Mesh<BufferGeometry, MeshBasicMaterial>
  screen: Mesh<BufferGeometry, MeshBasicMaterial>
  bang: Sprite | null
  smoke: Puff[]
  sleeps: SleepMark[]
  baseAnchor: Vector3
  led?: Mesh<BufferGeometry, MeshBasicMaterial>
  sparks?: Puff[]
}

const SCREEN_KIND: Record<AppStateKind, ScreenKind> = {
  failed: 'bad',
  'write-alert': 'warn',
  external: 'off',
  running: 'on',
  idle: 'off',
  stopped: 'off',
}

// 浮标圆点用的语气名，与设计稿的胶囊配色一一对应。
export const TAG_TONE: Record<AppStateView['tone'], string> = {
  error: 'danger',
  warning: 'warning',
  info: 'info',
  success: 'success',
  neutral: 'muted',
}

function svgEl(tag: string, attrs: Record<string, string>) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  return el
}

function createStatusIcon(kind: AppStateKind | 'approval') {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: '13',
    height: '13',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  })
  if (kind === 'running') {
    svg.append(svgEl('polygon', { points: '6 4 20 12 6 20', fill: 'currentColor', stroke: 'none' }))
  } else if (kind === 'external') {
    svg.append(
      svgEl('path', { d: 'M15 3h6v6' }),
      svgEl('path', { d: 'M10 14 21 3' }),
      svgEl('path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }),
    )
  } else if (kind === 'failed') {
    svg.append(
      svgEl('circle', { cx: '12', cy: '12', r: '9' }),
      svgEl('line', { x1: '12', y1: '8', x2: '12', y2: '12' }),
      svgEl('circle', { cx: '12', cy: '16', r: '0.8', fill: 'currentColor' }),
    )
  } else if (kind === 'write-alert') {
    svg.append(
      svgEl('path', { d: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z' }),
      svgEl('line', { x1: '12', y1: '9', x2: '12', y2: '13' }),
      svgEl('circle', { cx: '12', cy: '17', r: '0.8', fill: 'currentColor' }),
    )
  } else if (kind === 'idle') {
    svg.append(svgEl('path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }))
  } else if (kind === 'approval') {
    svg.append(
      svgEl('path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }),
      svgEl('line', { x1: '12', y1: '8', x2: '12', y2: '12' }),
      svgEl('circle', { cx: '12', cy: '16', r: '0.8', fill: 'currentColor' }),
    )
  } else {
    svg.append(
      svgEl('rect', { x: '6', y: '6', width: '12', height: '12', rx: '2', fill: 'currentColor', stroke: 'none' }),
    )
  }
  return svg
}

export function createTag(
  id: string,
  tone: string,
  name: string,
  text: string,
  extra?: string,
  stateKind?: AppStateKind | 'approval',
) {
  const tag = document.createElement('button')
  tag.type = 'button'
  tag.className = extra ? 'officeTag ' + extra : 'officeTag'
  tag.dataset.id = id
  tag.dataset.tone = tone
  tag.dataset.state = stateKind ?? ''
  const iconWrap = document.createElement('span')
  iconWrap.className = 'officeTagIcon'
  iconWrap.append(createStatusIcon(stateKind ?? 'stopped'))
  const title = document.createElement('b')
  title.textContent = name
  tag.append(iconWrap, title)
  if (text) {
    const detail = document.createElement('span')
    detail.textContent = text
    tag.append(detail)
  }
  return tag
}

export function createStem(labels: HTMLElement) {
  const stem = document.createElement('i')
  stem.className = 'officeStem'
  labels.append(stem)
  return stem
}

// 工位、小人、特效：随软件列表整体重建；配色与小人全部来自注入的素材接口。
export function buildWorkstations(
  tokens: SceneThemeTokens,
  apps: readonly AppSummary[],
  states: Map<string, AppStateView>,
  labels: HTMLElement,
  kits: OfficeKits,
) {
  const th = tokens.palette
  const ink = tokens.ink
  const group = new Group()
  const b = batch()
  const spots = layoutFloorSeats(apps.length)
  const screenMaterials = new Map<ScreenKind, MeshBasicMaterial>()
  const screenMaterial = (kind: ScreenKind) => {
    let material = screenMaterials.get(kind)
    if (!material) {
      material = new MeshBasicMaterial({ map: screenTexture(kind, ink), transparent: kind === 'bad' })
      screenMaterials.set(kind, material)
    }
    return material
  }
  const chars: Workstation[] = []

  apps.forEach((app, i) => {
    const { x, z } = spots[i]
    const state = states.get(app.id) ?? resolveAppState(app)
    const kindColor = th.kind[app.type] ?? th.kind.web_service
    const accent = ink.accents[i % ink.accents.length]
    const unit = new Group()
    unit.position.set(x, 0, z)
    unit.scale.setScalar(WORKSTATION_SCALE)
    group.add(unit)
    b.base(
      new Matrix4().compose(
        new Vector3(x, 0, z),
        new Quaternion(),
        new Vector3(WORKSTATION_SCALE, WORKSTATION_SCALE, WORKSTATION_SCALE),
      ),
    )
    // 桌面、桌腿、显示器、键盘鼠标、文件、杯子、主机与椅子。
    const top = 0.99
    const cz = 0.92
    b.box(2.2, 0.08, 1.0, th.desk, 0, top - 0.04, 0)
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) b.box(0.07, top - 0.08, 0.07, th.deskLeg, sx * 1.0, (top - 0.08) / 2, sz * 0.42)
    b.box(0.44, 0.03, 0.26, th.monitor, 0, top + 0.015, -0.24)
    b.box(0.07, 0.36, 0.07, th.monitor, 0, top + 0.2, -0.28)
    b.box(1.02, 0.64, 0.06, th.monitor, 0, top + 0.55, -0.28)
    b.box(0.62, 0.03, 0.2, ink.keyboard, 0, top + 0.015, 0.24)
    b.box(0.1, 0.03, 0.15, ink.keyboard, 0.52, top + 0.015, 0.26)
    b.box(0.3, 0.02, 0.4, ink.paper, -0.62, top + 0.01, -0.05, 0, 0.3, 0)
    // 写入异常：桌角堆起一摞高高的日志纸堆
    if (state.kind === 'write-alert') {
      for (let stack = 0; stack < 5; stack++) {
        b.box(
          0.28,
          0.035,
          0.36,
          ink.paper,
          -0.64 + (stack % 2) * 0.02,
          top + 0.03 + stack * 0.036,
          -0.05,
          0,
          0.18 + stack * 0.14,
          0,
        )
      }
    }
    b.cyl(0.07, 0.14, accent, -0.86, top + 0.07, 0.22)
    b.box(0.24, 0.5, 0.5, th.monitor, 0.84, 0.26, -0.12)
    b.rbox(0.72, 0.1, 0.64, th.chair, 0, 0.56, cz)
    b.rbox(0.66, 0.4, 0.08, th.chair, 0, 0.86, cz + 0.32)
    b.box(0.66, 0.08, 0.02, accent, 0, 0.98, cz + 0.365)
    b.cyl(0.04, 0.42, th.chair, 0, 0.31, cz)
    b.cyl(0.36, 0.05, th.chair, 0, 0.06, cz)
    b.base(null)

    const screen = new Mesh(new PlaneGeometry(0.92, 0.54), screenMaterial(SCREEN_KIND[state.kind]))
    screen.position.set(0, top + 0.55, -0.245)
    unit.add(screen)

    // 外部启动：站在工位旁，抱着自己的笔记本干活。
    const standing = state.kind === 'external'
    const character = kits.character.build(app, kindColor, standing, ink)
    const lx = standing ? 1.42 : 0
    const lz = standing ? 0.5 : cz
    const baseRy = standing ? -Math.PI / 2 - 0.35 : 0
    character.root.position.set(lx, 0, lz)
    character.root.rotation.y = baseRy
    character.basePos = { x: lx, y: 0, z: lz, ry: baseRy, standing }
    character.seed = i * 1.7
    unit.add(character.root)
    if (standing) {
      const lap = new Mesh(GEO.box, lam(ink.laptop))
      lap.scale.set(0.5, 0.03, 0.34)
      lap.position.set(0, 1.22, -0.44)
      character.root.add(lap)
      const lid = new Mesh(GEO.box, lam(ink.laptopLid))
      lid.scale.set(0.5, 0.32, 0.02)
      lid.position.set(0, 1.37, -0.6)
      lid.rotation.x = 0.25
      character.root.add(lid)
      const logo = new Mesh(GEO.sphere, glow(ink.laptopLogo))
      logo.scale.setScalar(0.035)
      logo.position.set(0, 1.38, -0.585)
      character.root.add(logo)
    }

    // 看不见的点击热区：覆盖工位与起身打招呼侧步范围，避免悬浮时脱焦抖动。
    const proxy = new Mesh(GEO.box, new MeshBasicMaterial())
    proxy.scale.set(1.55, 1.9, 1.35)
    proxy.position.set(lx + (standing ? 0 : 0.25), 0.95, lz)
    proxy.visible = false
    proxy.userData.id = app.id
    unit.add(proxy)

    const ring = new Mesh(
      new RingGeometry(0.6, 0.76, 40),
      new MeshBasicMaterial({ color: kindColor, transparent: true, opacity: 0.85, depthWrite: false }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(lx, 0.035, lz)
    ring.visible = false
    unit.add(ring)

    // 外部启动：脚下常驻一圈柔和的蓝色外部实例光环
    if (standing) {
      const extRing = new Mesh(
        new RingGeometry(0.46, 0.56, 36),
        new MeshBasicMaterial({ color: th.status.external, transparent: true, opacity: 0.55, depthWrite: false }),
      )
      extRing.rotation.x = -Math.PI / 2
      extRing.position.set(lx, 0.025, lz)
      unit.add(extRing)
    }

    // 主机前置状态 LED 呼吸灯
    const ledColor =
      state.kind === 'running'
        ? th.status.running
        : state.kind === 'write-alert'
          ? th.status['write-alert']
          : state.kind === 'failed'
            ? th.status.failed
            : null
    let led: Mesh<BufferGeometry, MeshBasicMaterial> | undefined
    if (ledColor) {
      led = new Mesh(GEO.sphere, new MeshBasicMaterial({ color: ledColor, transparent: true, opacity: 0.9 }))
      led.scale.setScalar(0.032)
      led.position.set(0.84, 0.42, 0.14)
      unit.add(led)
    }

    const headTop = state.kind === 'idle' ? 1.5 : 2.02
    const baseAnchor = new Vector3(
      x + lx * WORKSTATION_SCALE,
      headTop * WORKSTATION_SCALE,
      z + (state.kind === 'idle' ? 0.2 : lz) * WORKSTATION_SCALE,
    )
    const anchor = baseAnchor.clone()

    let bang: Sprite | null = null
    const smoke: Puff[] = []
    const sparks: Puff[] = []
    const sleeps: SleepMark[] = []
    if (state.kind === 'failed' || state.kind === 'write-alert') {
      bang = new Sprite(
        new SpriteMaterial({ map: bangTexture(th.status[state.kind], ink), depthTest: false, transparent: true }),
      )
      bang.scale.setScalar(0.42)
      bang.position.set(lx + 0.5, 1.9, lz)
      unit.add(bang)
      const count = state.kind === 'failed' ? 6 : 3
      for (let k = 0; k < count; k++) {
        const mesh = new Mesh(
          GEO.sphere,
          new MeshBasicMaterial({ color: th.smoke, transparent: true, opacity: 0.5, depthWrite: false }),
        )
        unit.add(mesh)
        smoke.push({ mesh, x: 0.84, z: -0.12, p: k / count })
      }
      if (state.kind === 'failed') {
        for (let k = 0; k < 3; k++) {
          const spark = new Mesh(
            GEO.sphere,
            new MeshBasicMaterial({ color: th.status.failed, transparent: true, opacity: 0.9, depthWrite: false }),
          )
          unit.add(spark)
          sparks.push({ mesh: spark, x: 0.84, z: -0.12, p: k / 3 })
        }
      }
    }
    if (state.kind === 'idle') {
      for (let k = 0; k < 3; k++) {
        const sprite = new Sprite(new SpriteMaterial({ map: sleepTexture(ink), depthTest: false, transparent: true }))
        unit.add(sprite)
        sleeps.push({ sprite, x: 0.3, z: 0.1, p: k / 3 })
      }
    }

    const tag = createTag(app.id, TAG_TONE[state.tone], app.name, '', undefined, state.kind)
    labels.append(tag)
    chars.push({
      id: app.id,
      app,
      state,
      character,
      proxy,
      ring,
      screen,
      bang,
      smoke,
      sparks,
      led,
      sleeps,
      baseAnchor,
      anchor,
      tag,
      stem: createStem(labels),
      w: 0,
      h: 0,
      sx: 0,
      sy: 0,
      tx: 0,
      ty: 0,
      depth: 0,
    })
  })
  if (apps.length > 0) group.add(b.build(true))

  return { group, chars }
}

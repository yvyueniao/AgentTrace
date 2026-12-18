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
import { buildCharacter, type Character } from './character'
import { layoutSeats } from './layout'
import { labelText, resolveAppState } from './state'
import { sceneInk, type ScenePalette } from './scene-palette'
import { bangTexture, screenTexture, sleepTexture, type ScreenKind } from './textures'
import type { AppStateKind, AppStateView } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'

export type Puff = { mesh: Mesh<BufferGeometry, MeshBasicMaterial>; x: number; z: number; p: number }
export type SleepMark = { sprite: Sprite; x: number; z: number; p: number }

// 浮标与连线共用同一份屏幕坐标缓存，摆放时只读不写。
export type Anchor = { anchor: Vector3; tag: HTMLButtonElement; stem: HTMLElement; w: number; h: number; sx: number; sy: number; depth: number }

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

export function createTag(id: string, tone: string, name: string, text: string, extra?: string) {
  const tag = document.createElement('button')
  tag.type = 'button'
  tag.className = extra ? 'officeTag ' + extra : 'officeTag'
  tag.dataset.id = id
  tag.dataset.tone = tone
  const dot = document.createElement('i')
  dot.className = 'officeDot'
  const title = document.createElement('b')
  title.textContent = name
  const detail = document.createElement('span')
  detail.textContent = text
  tag.append(dot, title, detail)
  return tag
}

export function createStem(labels: HTMLElement) {
  const stem = document.createElement('i')
  stem.className = 'officeStem'
  labels.append(stem)
  return stem
}

// 工位、小人、特效：随软件列表整体重建。
export function buildWorkstations(
  th: ScenePalette,
  apps: readonly AppSummary[],
  states: Map<string, AppStateView>,
  labels: HTMLElement,
) {
  const group = new Group()
  const b = batch()
  const spots = layoutSeats(apps.length)
  const screenMaterials = new Map<ScreenKind, MeshBasicMaterial>()
  const screenMaterial = (kind: ScreenKind) => {
    let material = screenMaterials.get(kind)
    if (!material) {
      material = new MeshBasicMaterial({ map: screenTexture(kind), transparent: kind === 'bad' })
      screenMaterials.set(kind, material)
    }
    return material
  }
  const chars: Workstation[] = []

  apps.slice(0, 12).forEach((app, i) => {
    const { x, z } = spots[i]
    const state = states.get(app.id) ?? resolveAppState(app)
    const kindColor = th.kind[app.type] ?? th.kind.web_service
    const accent = sceneInk.accents[i % sceneInk.accents.length]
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
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.07, top - 0.08, 0.07, th.deskLeg, sx * 1.0, (top - 0.08) / 2, sz * 0.42)
    b.box(0.44, 0.03, 0.26, th.monitor, 0, top + 0.015, -0.24)
    b.box(0.07, 0.36, 0.07, th.monitor, 0, top + 0.2, -0.28)
    b.box(1.02, 0.64, 0.06, th.monitor, 0, top + 0.55, -0.28)
    b.box(0.62, 0.03, 0.2, sceneInk.keyboard, 0, top + 0.015, 0.24)
    b.box(0.1, 0.03, 0.15, sceneInk.keyboard, 0.52, top + 0.015, 0.26)
    b.box(0.3, 0.02, 0.4, sceneInk.paper, -0.62, top + 0.01, -0.05, 0, 0.3, 0)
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
    const character = buildCharacter(app, kindColor, standing)
    const lx = standing ? 1.42 : 0
    const lz = standing ? 0.5 : cz
    character.root.position.set(lx, 0, lz)
    if (standing) character.root.rotation.y = -Math.PI / 2 - 0.35
    character.seed = i * 1.7
    unit.add(character.root)
    if (standing) {
      const lap = new Mesh(GEO.box, lam(sceneInk.laptop))
      lap.scale.set(0.5, 0.03, 0.34)
      lap.position.set(0, 1.22, -0.44)
      character.root.add(lap)
      const lid = new Mesh(GEO.box, lam(sceneInk.laptopLid))
      lid.scale.set(0.5, 0.32, 0.02)
      lid.position.set(0, 1.37, -0.6)
      lid.rotation.x = 0.25
      character.root.add(lid)
      const logo = new Mesh(GEO.sphere, glow(sceneInk.laptopLogo))
      logo.scale.setScalar(0.035)
      logo.position.set(0, 1.38, -0.585)
      character.root.add(logo)
    }

    // 看不见的点击热区：比小人更宽，鼠标更容易点中。
    const proxy = new Mesh(GEO.box, new MeshBasicMaterial())
    proxy.scale.set(1.0, 1.8, 1.0)
    proxy.position.set(lx, 0.9, lz)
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

    const headTop = state.kind === 'idle' ? 1.5 : 2.02
    const anchor = new Vector3(
      x + lx * WORKSTATION_SCALE,
      headTop * WORKSTATION_SCALE,
      z + (state.kind === 'idle' ? 0.2 : lz) * WORKSTATION_SCALE,
    )

    let bang: Sprite | null = null
    const smoke: Puff[] = []
    const sleeps: SleepMark[] = []
    if (state.kind === 'failed' || state.kind === 'write-alert') {
      bang = new Sprite(
        new SpriteMaterial({ map: bangTexture(th.status[state.kind]), depthTest: false, transparent: true }),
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
    }
    if (state.kind === 'idle') {
      for (let k = 0; k < 3; k++) {
        const sprite = new Sprite(new SpriteMaterial({ map: sleepTexture(), depthTest: false, transparent: true }))
        unit.add(sprite)
        sleeps.push({ sprite, x: 0.3, z: 0.1, p: k / 3 })
      }
    }

    const tag = createTag(app.id, TAG_TONE[state.tone], app.name, labelText(app, state))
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
      sleeps,
      anchor,
      tag,
      stem: createStem(labels),
      w: 0,
      h: 0,
      sx: 0,
      sy: 0,
      depth: 0,
    })
  })
  group.add(b.build(true))

  return { group, chars }
}

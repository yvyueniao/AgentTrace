import { Group, Mesh, MeshBasicMaterial, type BufferGeometry, type Material } from 'three'
import { GEO, capsule, lam } from './build'
import type { Character, CharacterArm } from './kits'
import type { SceneInk } from './scene-palette'
import type { AppStateKind } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'

// 默认小人套件支持的 6 种状态动作，与下面的 POSE 一一对应。
export const CHARACTER_ACTIONS: readonly AppStateKind[] = [
  'running',
  'write-alert',
  'failed',
  'stopped',
  'idle',
  'external',
]

// 精细化程序化小人：多发型、三套情绪表情、形态专属配饰、领口袖口与鞋底细节。
export function buildCharacter(app: AppSummary, kindColor: string, standing: boolean, ink: SceneInk): Character {
  const root = new Group()
  const upper = new Group()
  upper.position.y = standing ? 0.84 : 0.62
  root.add(upper)

  const shirt = lam(kindColor)
  const collarMat = lam('#f8fafc')
  const dark = lam(ink.pants)
  const shoeSoleMat = lam('#f1f5f9')
  const cheekMat = lam('#f4a6a6')
  const highlightMat = new MeshBasicMaterial({ color: '#ffffff' })
  const sweatMat = new MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.9 })
  const bubbleMat = new MeshBasicMaterial({ color: '#bae6fd', transparent: true, opacity: 0.72 })

  const hash = app.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7) + app.name.length * 13
  const skin = lam(ink.skin[Math.abs(hash) % ink.skin.length])
  const hairColor = ink.hair[Math.abs(hash >> 2) % ink.hair.length]
  const hair = lam(hairColor)
  const hairStyle = Math.abs(hash >> 4) % 4

  const part = (
    parent: Group,
    geo: BufferGeometry,
    mat: Material,
    x: number,
    y: number,
    z: number,
    sx?: number,
    sy?: number,
    sz?: number,
  ) => {
    const mesh = new Mesh(geo, mat)
    mesh.position.set(x, y, z)
    if (sx !== undefined) mesh.scale.set(sx, sy ?? sx, sz ?? sx)
    mesh.castShadow = true
    parent.add(mesh)
    return mesh
  }

  // 上衣躯干 + 白色衣领 + 胸前工牌（script 形态更醒目，其他形态也有精致小口袋感）
  part(upper, capsule(0.27, 0.2), shirt, 0, 0.36, 0)
  part(upper, GEO.cyl, collarMat, 0, 0.69, 0, 0.16, 0.06, 0.15)
  if (app.type === 'script') {
    part(upper, GEO.box, collarMat, 0.11, 0.42, -0.26, 0.14, 0.18, 0.03)
    part(upper, GEO.box, lam('#38bdf8'), 0.11, 0.46, -0.275, 0.1, 0.04, 0.01)
  }

  // 头部 + 多样发型 + 形态专属饰品 + 三套表情
  const head = new Group()
  head.position.set(0, 1.0, 0)
  upper.add(head)
  part(head, GEO.sphere, skin, 0, 0, 0, 0.33)

  // 基础发冠 + 4 种发型变化
  part(head, GEO.cap, hair, 0, 0.015, 0.02, 0.348).rotation.x = -0.42
  if (hairStyle === 0) {
    // 齐刘海短发
    part(head, GEO.box, hair, 0, 0.18, -0.24, 0.44, 0.11, 0.12)
  } else if (hairStyle === 1) {
    // 侧分蓬松
    part(head, GEO.sphere, hair, -0.1, 0.24, -0.16, 0.2, 0.13, 0.18)
    part(head, GEO.sphere, hair, 0.14, 0.22, -0.14, 0.16, 0.11, 0.16)
  } else if (hairStyle === 2) {
    // 可爱丸子头
    part(head, GEO.sphere, hair, 0, 0.36, 0.08, 0.15, 0.14, 0.15)
  } else {
    // 微卷两侧鬓角
    for (const sx of [-1, 1]) part(head, GEO.sphere, hair, sx * 0.28, 0.04, 0.04, 0.12, 0.18, 0.14)
  }

  // 4 类软件形态专属配饰
  if (app.type === 'web_service') {
    // 头戴式耳机
    const bandMat = lam('#1e293b')
    part(head, GEO.cyl, bandMat, 0, 0.35, 0, 0.37, 0.04, 0.1).rotation.z = Math.PI / 2
    for (const sx of [-1, 1]) {
      part(head, GEO.cyl, bandMat, sx * 0.34, 0.03, 0, 0.1, 0.07, 0.1).rotation.z = Math.PI / 2
      part(head, GEO.cyl, lam('#38bdf8'), sx * 0.37, 0.03, 0, 0.07, 0.03, 0.07).rotation.z = Math.PI / 2
    }
  } else if (app.type === 'static_web') {
    // 圆框眼镜
    const frameMat = lam('#334155')
    for (const sx of [-1, 1]) {
      part(head, GEO.cyl, frameMat, sx * 0.12, 0.03, -0.315, 0.08, 0.02, 0.08).rotation.x = Math.PI / 2
    }
    part(head, GEO.box, frameMat, 0, 0.04, -0.32, 0.1, 0.015, 0.02)
  } else if (app.type === 'portable_exe') {
    // 鸭舌帽
    const capMat = lam('#7c3aed')
    part(head, GEO.cap, capMat, 0, 0.09, 0.01, 0.355, 0.3, 0.355).rotation.x = -0.25
    part(head, GEO.box, capMat, 0, 0.16, -0.31, 0.38, 0.04, 0.22)
  }

  // 腮红（所有表情共用）
  for (const sx of [-1, 1]) {
    part(head, GEO.sphere, cheekMat, sx * 0.19, -0.06, -0.265, 0.055, 0.035, 0.03)
  }

  // 表情 1：normal（高光大眼）
  const normalFace = new Group()
  head.add(normalFace)
  const eyeMat = lam(ink.eye)
  for (const sx of [-1, 1]) {
    part(normalFace, GEO.sphere, eyeMat, sx * 0.12, 0.03, -0.3, 0.046)
    part(normalFace, GEO.sphere, highlightMat, sx * 0.12 + 0.014, 0.046, -0.336, 0.016)
  }

  // 表情 2：panic（报错焦急 > < 眼 + 汗滴）
  const panicFace = new Group()
  panicFace.visible = false
  head.add(panicFace)
  for (const sx of [-1, 1]) {
    const a = part(panicFace, GEO.box, eyeMat, sx * 0.12, 0.045, -0.31, 0.085, 0.022, 0.02)
    a.rotation.z = sx * 0.45
    const b = part(panicFace, GEO.box, eyeMat, sx * 0.12, 0.01, -0.31, 0.085, 0.022, 0.02)
    b.rotation.z = -sx * 0.45
  }
  const sweat = part(panicFace, GEO.sphere, sweatMat, 0.26, 0.14, -0.22, 0.036, 0.055, 0.036)

  // 表情 3：sleep（闭眼弯弧线 + 鼻涕泡）
  const sleepFace = new Group()
  sleepFace.visible = false
  head.add(sleepFace)
  for (const sx of [-1, 1]) {
    part(sleepFace, GEO.box, eyeMat, sx * 0.12, 0.02, -0.31, 0.09, 0.02, 0.02)
  }
  const bubble = part(sleepFace, GEO.sphere, bubbleMat, 0.06, -0.09, -0.35, 0.06)

  // 手臂（含袖口白环细节）
  const arms: CharacterArm[] = []
  for (const sx of [-1, 1]) {
    const sh = new Group()
    sh.position.set(sx * 0.34, 0.58, 0)
    sh.rotation.order = 'YXZ'
    upper.add(sh)
    part(sh, capsule(0.08, 0.2), shirt, 0, -0.17, 0)
    const el = new Group()
    el.position.set(0, -0.36, 0)
    el.rotation.order = 'YXZ'
    sh.add(el)
    part(el, capsule(0.072, 0.18), shirt, 0, -0.14, 0)
    part(el, GEO.cyl, collarMat, 0, -0.24, 0, 0.078, 0.035, 0.078)
    part(el, GEO.sphere, skin, 0, -0.3, 0, 0.09)
    arms.push({ sh, el, sx })
  }

  // 腿部与运动鞋（坐姿大腿+小腿双关节枢轴：坐着时大腿前伸、小腿垂下；起身打招呼时双腿自然伸直站立）
  const thighs: Group[] = []
  const legs: Group[] = []
  if (standing) {
    for (const sx of [-1, 1]) {
      part(root, capsule(0.1, 0.5), dark, sx * 0.13, 0.43, 0)
      part(root, GEO.box, dark, sx * 0.13, 0.09, -0.05, 0.18, 0.09, 0.32)
      part(root, GEO.box, shoeSoleMat, sx * 0.13, 0.035, -0.05, 0.19, 0.035, 0.33)
    }
  } else {
    for (const sx of [-1, 1]) {
      const thigh = new Group()
      thigh.position.set(sx * 0.14, 0.72, -0.06)
      thigh.rotation.x = Math.PI / 2
      root.add(thigh)
      part(thigh, capsule(0.1, 0.24), dark, 0, -0.15, 0)
      const knee = new Group()
      knee.position.set(0, -0.32, 0)
      knee.rotation.x = -Math.PI / 2
      thigh.add(knee)
      part(knee, capsule(0.09, 0.24), dark, 0, -0.18, 0)
      part(knee, GEO.box, dark, 0, -0.46, -0.06, 0.17, 0.09, 0.28)
      part(knee, GEO.box, shoeSoleMat, 0, -0.51, -0.06, 0.18, 0.035, 0.29)
      thighs.push(thigh)
      legs.push(knee)
    }
  }

  return {
    root,
    upper,
    head,
    arms,
    legs,
    thighs,
    greet: 0,
    face: { normal: normalFace, panic: panicFace, sleep: sleepFace, sweat, bubble },
    seed: 0,
    lookYaw: 0,
  }
}

// 六种状态各一套姿态：打字、狂敲、抱头摇晃、靠椅晃腿、趴桌呼吸、站立敲笔记本。
const POSE: Record<AppStateKind, { upper: number; sh: number; el: number; head: number }> = {
  running: { upper: 0.08, sh: 0.82, el: 1.02, head: 0.03 },
  'write-alert': { upper: 0.22, sh: 0.98, el: 1.18, head: 0.12 },
  failed: { upper: -0.18, sh: 2.68, el: 2.05, head: -0.14 },
  stopped: { upper: -0.26, sh: -0.16, el: 0.28, head: 0.18 },
  idle: { upper: 1.08, sh: 0.5, el: 0.12, head: 0.25 },
  external: { upper: 0.06, sh: 0.88, el: 0.98, head: 0.22 },
}

export function applyPose(ch: Character, kind: AppStateKind, t: number, hover: boolean, still: boolean) {
  const p = POSE[kind] ?? POSE.stopped
  const work = kind === 'running' || kind === 'write-alert'

  // 悬停打招呼平滑插值（g: 0 = 原位工作/休息，1 = 起身侧步、面向镜头挥手）
  const targetGreet = hover ? 1 : 0
  const curGreet = ch.greet ?? 0
  const g = still ? targetGreet : curGreet + (targetGreet - curGreet) * 0.14
  ch.greet = Math.abs(targetGreet - g) < 0.002 ? targetGreet : g

  if (ch.basePos) {
    if (ch.basePos.standing) {
      ch.root.position.set(ch.basePos.x, ch.basePos.y, ch.basePos.z)
      ch.root.rotation.y = ch.basePos.ry + g * (Math.PI - ch.basePos.ry)
    } else {
      ch.root.position.x = ch.basePos.x + g * 0.72
      ch.root.position.y = ch.basePos.y + g * 0.18
      ch.root.position.z = ch.basePos.z + g * 0.16
      ch.root.rotation.y = ch.basePos.ry + g * Math.PI
    }
    ch.upper.position.y = ch.basePos.standing ? 0.84 : 0.62 + g * 0.22
  }

  // 状态表情切换与微动画（起身打招呼时露出开心高光眼）
  if (ch.face) {
    const showGreetingFace = g > 0.35
    ch.face.normal.visible = showGreetingFace || (kind !== 'failed' && kind !== 'idle')
    ch.face.panic.visible = !showGreetingFace && kind === 'failed'
    ch.face.sleep.visible = !showGreetingFace && kind === 'idle'
    if (!showGreetingFace && kind === 'failed' && ch.face.sweat) {
      ch.face.sweat.position.y = 0.14 + Math.abs(Math.sin(t * 7 + ch.seed)) * 0.04
    }
    if (!showGreetingFace && kind === 'idle' && ch.face.bubble) {
      const breath = 0.75 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.8 + ch.seed))
      ch.face.bubble.scale.setScalar(0.06 * breath)
    }
  }

  // 上半身前倾与呼吸起伏（起身时挺直腰板）
  const breathe =
    kind === 'idle'
      ? Math.sin(t * 1.8 + ch.seed) * 0.035
      : work
        ? Math.sin(t * (kind === 'write-alert' ? 3.5 : 1.3) + ch.seed) * 0.025
        : Math.sin(t * 1.1 + ch.seed) * 0.015
  ch.upper.rotation.x = (p.upper + breathe) * (1 - g) + Math.sin(t * 2.2) * 0.02 * g

  // 手臂动画：正常姿势与「起身右手高举挥手打招呼」平滑混合
  const typeSpeed = kind === 'write-alert' ? 18 : 9
  const typeAmp = kind === 'write-alert' ? 0.14 : 0.09
  const wave = still ? 0 : Math.sin(t * 10)
  const waveEl = still ? 0 : Math.sin(t * 10 - 0.6)
  ch.arms.forEach((a, i) => {
    const typing = work ? Math.sin(t * typeSpeed + i * 2.2 + ch.seed) * typeAmp : 0
    const stretch = kind === 'stopped' ? Math.sin(t * 1.1 + ch.seed) * 0.06 : 0
    const baseShX = p.sh + typing + stretch
    const baseElX = p.el - typing * 0.6
    const baseShZ = kind === 'failed' ? a.sx * 0.48 : kind === 'stopped' ? a.sx * 0.14 : a.sx * 0.06
    const baseShY = kind === 'idle' ? a.sx * 0.75 : kind === 'failed' ? -a.sx * 0.25 : 0

    // 面朝镜头时 sx === 1 的手是画面左侧/人物左手，sx === -1 是人物右手；举起其中一个手臂高举挥手
    const isWavingArm = a.sx === -1
    const greetShX = isWavingArm ? 0.15 : 0.05
    const greetElX = isWavingArm ? 0.25 : 0.22
    const greetShZ = isWavingArm ? -2.45 + wave * 0.24 : 0.14
    const greetElZ = isWavingArm ? -0.22 + waveEl * 0.28 : 0

    a.sh.rotation.x = baseShX * (1 - g) + greetShX * g
    a.el.rotation.x = baseElX * (1 - g) + greetElX * g
    a.sh.rotation.z = baseShZ * (1 - g) + greetShZ * g
    a.el.rotation.z = greetElZ * g
    a.sh.rotation.y = baseShY * (1 - g)
  })

  // 腿部：坐姿大腿平放+小腿晃动 ↔ 站立双腿伸直
  if (ch.thighs && ch.legs) {
    ch.thighs.forEach((thigh) => {
      thigh.rotation.x = (Math.PI / 2) * (1 - g)
    })
    ch.legs.forEach((leg, i) => {
      const idleSwing = kind === 'stopped' && !still ? Math.sin(t * 2.4 + i * Math.PI + ch.seed) * 0.16 : 0
      leg.rotation.x = (-Math.PI / 2 + idleSwing) * (1 - g)
    })
  } else if (ch.legs) {
    ch.legs.forEach((leg, i) => {
      leg.rotation.x = kind === 'stopped' && !still ? Math.sin(t * 2.4 + i * Math.PI + ch.seed) * 0.16 * (1 - g) : 0
    })
  }

  // 头部：不再 180° 拧脖子，而是整个人转身面向镜头并带俏皮微歪头
  const idleLook = kind === 'failed' ? Math.sin(t * 5.2 + ch.seed) * 0.35 : Math.sin(t * 0.45 + ch.seed) * 0.38
  const targetHeadY = idleLook * 0.75 * (1 - g)
  const targetUpperY = idleLook * 0.2 * (1 - g)
  if (still) {
    ch.head.rotation.y = targetHeadY
    ch.upper.rotation.y = targetUpperY
  } else {
    ch.head.rotation.y += (targetHeadY - ch.head.rotation.y) * 0.14
    ch.upper.rotation.y += (targetUpperY - ch.upper.rotation.y) * 0.14
  }
  const panicTilt = kind === 'failed' ? Math.sin(t * 6.5 + ch.seed) * 0.12 : 0
  const greetTilt = still ? 0 : Math.sin(t * 3.2 + ch.seed) * 0.06
  ch.head.rotation.z = panicTilt * (1 - g) + greetTilt * g
  ch.head.rotation.x =
    (p.head +
      (kind === 'failed' ? Math.sin(t * 6) * 0.06 : 0) +
      (work ? Math.sin(t * (kind === 'write-alert' ? 5.2 : 2.1) + ch.seed) * 0.025 : 0)) *
      (1 - g) -
    0.04 * g
}

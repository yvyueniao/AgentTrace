import { Group, Mesh, type BufferGeometry, type Material } from 'three'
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

// 圆头 + 胶囊身体的小人：衬衫颜色 = 软件形态，发色肤色由 id 稳定派生。
export function buildCharacter(app: AppSummary, kindColor: string, standing: boolean, ink: SceneInk): Character {
  const root = new Group()
  const upper = new Group()
  upper.position.y = standing ? 0.84 : 0.62
  root.add(upper)
  const shirt = lam(kindColor)
  const dark = lam(ink.pants)
  const skin = lam(ink.skin[app.id.charCodeAt(app.id.length - 1) % ink.skin.length])
  const hair = lam(ink.hair[(app.id.charCodeAt(0) + app.name.length) % ink.hair.length])
  // 建一个零件并挂到父节点上：先设好缩放再返回。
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
  part(upper, capsule(0.27, 0.2), shirt, 0, 0.36, 0)
  const head = new Group()
  head.position.set(0, 1.0, 0)
  upper.add(head)
  part(head, GEO.sphere, skin, 0, 0, 0, 0.33)
  part(head, GEO.cap, hair, 0, 0.012, 0.02, 0.348).rotation.x = -0.42
  for (const sx of [-1, 1]) part(head, GEO.sphere, lam(ink.eye), sx * 0.12, 0.03, -0.3, 0.04)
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
    part(el, GEO.sphere, skin, 0, -0.3, 0, 0.09)
    arms.push({ sh, el, sx })
  }
  if (standing) {
    for (const sx of [-1, 1]) {
      part(root, capsule(0.1, 0.5), dark, sx * 0.13, 0.43, 0)
      part(root, GEO.box, dark, sx * 0.13, 0.07, -0.05, 0.18, 0.12, 0.32)
    }
  } else {
    for (const sx of [-1, 1]) {
      part(root, capsule(0.1, 0.26), dark, sx * 0.14, 0.7, -0.2).rotation.x = Math.PI / 2
      part(root, capsule(0.09, 0.26), dark, sx * 0.14, 0.44, -0.42)
      part(root, GEO.box, dark, sx * 0.14, 0.12, -0.48, 0.17, 0.12, 0.28)
    }
  }
  return { root, upper, head, arms, seed: 0, lookYaw: 0 }
}

// 六种状态各一套姿态：打字、举手、趴桌、打瞌睡、抱着笔记本站着。
const POSE: Record<AppStateKind, { upper: number; sh: number; el: number; head: number }> = {
  running: { upper: 0.07, sh: 0.8, el: 1.0, head: 0.02 },
  'write-alert': { upper: 0.07, sh: 0.8, el: 1.0, head: 0.02 },
  failed: { upper: -0.14, sh: 2.75, el: 1.9, head: -0.12 },
  stopped: { upper: -0.24, sh: -0.12, el: 0.3, head: 0.22 },
  idle: { upper: 1.08, sh: 0.5, el: 0.12, head: 0.25 },
  external: { upper: 0.04, sh: 0.85, el: 0.95, head: 0.2 },
}

export function applyPose(ch: Character, kind: AppStateKind, t: number, hover: boolean, still: boolean) {
  const p = POSE[kind] ?? POSE.stopped
  const work = kind === 'running' || kind === 'write-alert'
  ch.upper.rotation.x = p.upper + (work ? Math.sin(t * 1.3 + ch.seed) * 0.02 : 0)
  ch.arms.forEach((a, i) => {
    const typing = work ? Math.sin(t * 9 + i * 2.2 + ch.seed) * 0.09 : 0
    a.sh.rotation.x = p.sh + typing
    a.el.rotation.x = p.el - typing * 0.6
    a.sh.rotation.z = kind === 'failed' ? a.sx * 0.55 : a.sx * 0.06
    // 打瞌睡：两臂在桌面上向内合拢，垫住脑袋。
    a.sh.rotation.y = kind === 'idle' ? a.sx * 0.75 : 0
  })
  // 被鼠标悬浮时，小人回头看你（身体转两成、头转八成）。
  const look = hover ? ch.lookYaw : Math.sin(t * 0.45 + ch.seed) * 0.5
  if (still) {
    ch.head.rotation.y = look * 0.8
    ch.upper.rotation.y = look * 0.2
  } else {
    ch.head.rotation.y += (look * 0.8 - ch.head.rotation.y) * 0.12
    ch.upper.rotation.y += (look * 0.2 - ch.upper.rotation.y) * 0.12
  }
  ch.head.rotation.x =
    p.head + (kind === 'failed' ? Math.sin(t * 6) * 0.05 : 0) + (work ? Math.sin(t * 2.1 + ch.seed) * 0.02 : 0)
}

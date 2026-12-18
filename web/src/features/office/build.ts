import {
  AmbientLight,
  BoxGeometry,
  BufferAttribute,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  PointLight,
  Quaternion,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { sceneInk, type ScenePalette } from './scene-palette'
import { doorSignTexture, floorTexture, seeded, windowTexture, woodTexture } from './textures'

// 房间尺寸（场景单位）：宽 20、深 13、高 6。
export const ROOM = { W: 20, D: 13, H: 6 }

// 工位整体放大系数：让小人在画面里足够醒目。
export const WORKSTATION_SCALE = 1.22

/* ---------- 几何体与材质缓存 ---------- */
export const GEO = {
  box: new BoxGeometry(1, 1, 1),
  rbox: new RoundedBoxGeometry(1, 1, 1, 3, 0.16),
  cyl: new CylinderGeometry(1, 1, 1, 24),
  cone: new ConeGeometry(1, 1, 18),
  sphere: new SphereGeometry(1, 24, 16),
  cap: new SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
}
const capsuleCache = new Map<string, CapsuleGeometry>()

export function capsule(radius: number, height: number) {
  const key = radius + '|' + height
  let geometry = capsuleCache.get(key)
  if (!geometry) {
    geometry = new CapsuleGeometry(radius, height, 6, 14)
    capsuleCache.set(key, geometry)
  }
  return geometry
}

const materialCache = new Map<string, MeshLambertMaterial>()

export function lam(color: string) {
  let material = materialCache.get(color)
  if (!material) {
    material = new MeshLambertMaterial({ color })
    materialCache.set(color, material)
  }
  return material
}

export const glow = (color: string) => new MeshBasicMaterial({ color })

const isSharedGeometry = (geometry: BufferGeometry) =>
  Object.values(GEO).includes(geometry as never) || [...capsuleCache.values()].includes(geometry as never)
const isSharedMaterial = (material: Material) => [...materialCache.values()].includes(material as never)

// 释放一棵子树：共享缓存里的几何体与材质留着，其余连同贴图一起释放。
export function releaseTree(root: Object3D) {
  root.traverse((node) => {
    const mesh = node as Mesh
    if (mesh.geometry && !isSharedGeometry(mesh.geometry)) mesh.geometry.dispose()
    const material = (node as { material?: Material | Material[] }).material
    if (!material) return
    for (const item of Array.isArray(material) ? material : [material]) {
      const map = (item as { map?: { dispose: () => void } }).map
      if (map) map.dispose()
      if (!isSharedMaterial(item)) item.dispose()
    }
  })
}

/* ---------- 静态几何体按顶点色合并：整间屋子的家具只占 1 次绘制调用 ---------- */
export function batch() {
  const geos: BufferGeometry[] = []
  const m = new Matrix4()
  const q = new Quaternion()
  const e = new Euler()
  const p = new Vector3()
  const s = new Vector3()
  const c = new Color()
  let base: Matrix4 | null = null
  const add = (
    geo: BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone()
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name)
    e.set(rx, ry, rz)
    q.setFromEuler(e)
    p.set(x, y, z)
    s.set(sx, sy, sz)
    m.compose(p, q, s)
    if (base) m.premultiply(base)
    g.applyMatrix4(m)
    c.set(color)
    const n = g.attributes.position.count
    const arr = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r
      arr[i * 3 + 1] = c.g
      arr[i * 3 + 2] = c.b
    }
    g.setAttribute('color', new BufferAttribute(arr, 3))
    geos.push(g)
  }
  return {
    add,
    // 之后加入的几何体统一套一层变换（工位整体缩放用）。
    base: (matrix: Matrix4 | null) => {
      base = matrix
    },
    box: (w: number, h: number, d: number, color: string, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number) =>
      add(GEO.box, color, x, y, z, rx, ry, rz, w, h, d),
    rbox: (w: number, h: number, d: number, color: string, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number) =>
      add(GEO.rbox, color, x, y, z, rx, ry, rz, w, h, d),
    cyl: (r: number, h: number, color: string, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number) =>
      add(GEO.cyl, color, x, y, z, rx, ry, rz, r, h, r),
    cone: (r: number, h: number, color: string, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number) =>
      add(GEO.cone, color, x, y, z, rx, ry, rz, r, h, r),
    sph: (
      r: number,
      color: string,
      x: number,
      y: number,
      z: number,
      sx?: number,
      sy?: number,
      sz?: number,
      rx?: number,
      ry?: number,
      rz?: number,
    ) => add(GEO.sphere, color, x, y, z, rx, ry, rz, r * (sx ?? 1), r * (sy ?? 1), r * (sz ?? 1)),
    build: (cast: boolean) => {
      const merged = mergeGeometries(geos, false)
      geos.forEach((g) => g.dispose())
      if (!merged) throw new Error('3D 场景的几何体没能合并')
      const mesh = new Mesh(merged, new MeshLambertMaterial({ vertexColors: true }))
      mesh.castShadow = cast
      mesh.receiveShadow = true
      return mesh
    },
  }
}

export type RoomLights = {
  hemi: HemisphereLight
  amb: AmbientLight
  sun: DirectionalLight
  lamps: PointLight[]
}

export type Room = {
  group: Group
  lights: RoomLights
  clockHands: Group[]
}

// 房间与全部家具：地板、木纹、格窗、书架、沙发、茶几、地毯、落地灯、绿植、矮柜与饮水机、门与门牌、挂钟、吊灯。
export function buildRoom(th: ScenePalette): Room {
  const { W, D, H } = ROOM
  const g = new Group()
  const shell = batch()
  const props = batch()

  const ground = new Mesh(new CircleGeometry(34, 48), new MeshBasicMaterial({ color: th.ground }))
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.53
  g.add(ground)

  shell.box(W + 0.9, 0.5, D + 0.9, th.base, 0, -0.26, 0)
  shell.box(0.4, H, D + 0.4, th.wall, -W / 2 - 0.2, H / 2, 0)
  shell.box(W + 0.4, H, 0.4, th.wall, 0, H / 2, -D / 2 - 0.2)
  shell.box(0.56, 0.22, D + 0.56, th.wallCap, -W / 2 - 0.2, H + 0.11, 0)
  shell.box(W + 0.56, 0.22, 0.56, th.wallCap, 0, H + 0.11, -D / 2 - 0.2)
  shell.box(W + 0.4, 0.16, 1.7, th.ceiling, 0, H + 0.3, -D / 2 + 0.65)

  const floor = new Mesh(new PlaneGeometry(W, D), new MeshLambertMaterial({ map: floorTexture(th) }))
  floor.rotation.x = -Math.PI / 2
  floor.position.y = 0.01
  floor.receiveShadow = true
  g.add(floor)
  const wood = new Mesh(new PlaneGeometry(3.8, 5.9), new MeshLambertMaterial({ map: woodTexture(th) }))
  wood.rotation.x = -Math.PI / 2
  wood.position.set(-8.1, 0.02, 3.55)
  wood.receiveShadow = true
  g.add(wood)

  // 三扇蓝天格窗：左墙两扇落地窗 + 后墙一扇。
  const paneMaterial = new MeshBasicMaterial({ map: windowTexture(th) })
  const pane = (w: number, h: number, x: number, y: number, z: number, ry: number) => {
    const mesh = new Mesh(new PlaneGeometry(w, h), paneMaterial)
    mesh.position.set(x, y, z)
    mesh.rotation.y = ry
    g.add(mesh)
  }
  // su/sv：沿墙水平/垂直尺寸；lu/lv：沿墙偏移。
  const frame = (w: number, h: number, x: number, y: number, z: number, alongZ: boolean) => {
    const t = 0.14
    const d = 0.1
    const ou = d / 2
    const B = (su: number, sv: number, lu: number, lv: number) =>
      alongZ ? shell.box(d, sv, su, th.trim, x + ou, y + lv, z + lu) : shell.box(su, sv, d, th.trim, x + lu, y + lv, z + ou)
    B(w + 2 * t, t, 0, h / 2 + t / 2)
    B(w + 2 * t, t, 0, -h / 2 - t / 2)
    B(t, h, -w / 2 - t / 2, 0)
    B(t, h, w / 2 + t / 2, 0)
    for (const k of [-1, 1]) {
      B(t * 0.6, h, (k * w) / 6, 0)
      B(w, t * 0.6, 0, (k * h) / 6)
    }
  }
  for (const zc of [-3.6, 1.0]) {
    pane(3.6, 2.9, -W / 2 + 0.02, 3.3, zc, Math.PI / 2)
    frame(3.6, 2.9, -W / 2, 3.3, zc, true)
    shell.box(0.34, 0.08, 4.2, th.trim, -W / 2 + 0.17, 1.72, zc)
  }
  pane(2.5, 2.7, 8.1, 3.3, -D / 2 + 0.02, 0)
  frame(2.5, 2.7, 8.1, 3.3, -D / 2, false)

  // 彩色书架。
  const sx = -9.55
  const sz = -1.3
  const sw = 2.8
  props.box(0.1, 2.1, sw, th.shelf, sx - 0.26, 1.05, sz)
  for (const s of [-1, 1]) props.box(0.62, 2.1, 0.1, th.shelf, sx, 1.05, sz + s * (sw / 2 - 0.05))
  for (const y of [0.06, 0.72, 1.38, 2.06]) props.box(0.62, 0.08, sw, th.shelf, sx, y, sz)
  const r = seeded(23)
  for (const y of [0.1, 0.76, 1.42]) {
    for (let z = sz - sw / 2 + 0.2; z < sz + sw / 2 - 0.3; ) {
      const bw = 0.1 + r() * 0.1
      const bh = 0.36 + r() * 0.18
      props.box(0.34, bh, bw, sceneInk.books[Math.floor(r() * sceneInk.books.length)], sx + 0.06, y + bh / 2, z + bw / 2)
      z += bw + 0.02
    }
  }

  // 蓝沙发、茶几、红地毯、落地灯。
  props.rbox(1.0, 0.46, 2.5, th.sofa, -9.2, 0.3, 2.5)
  props.rbox(0.28, 0.95, 2.5, th.sofa, -9.62, 0.62, 2.5)
  for (const s of [-1, 1]) props.rbox(1.0, 0.7, 0.24, th.sofa, -9.2, 0.42, 2.5 + s * 1.25)
  for (const s of [-1, 1]) props.rbox(0.72, 0.16, 1.02, th.sofaLight, -9.12, 0.6, 2.5 + s * 0.55)
  props.box(2.9, 0.02, 3.0, th.rug, -8.2, 0.03, 2.6)
  props.cyl(0.6, 0.07, th.wood, -7.7, 0.52, 2.6)
  props.cyl(0.07, 0.5, th.trim, -7.7, 0.25, 2.6)
  props.cyl(0.3, 0.04, th.trim, -7.7, 0.03, 2.6)
  props.box(0.42, 0.06, 0.3, sceneInk.books[0], -7.72, 0.59, 2.5, 0, 0.4, 0)
  props.cyl(0.08, 0.12, sceneInk.paper, -7.45, 0.62, 2.85)
  props.cyl(0.035, 2.3, th.rod, -9.4, 1.15, 4.0)
  props.cone(0.42, 0.6, sceneInk.lampShade, -9.4, 2.45, 4.0)
  props.cyl(0.26, 0.05, th.rod, -9.4, 0.03, 4.0)

  // 五盆多叶绿植。
  const plant = (x: number, z: number, k: number, big: boolean) => {
    props.cyl(0.3, 0.5, th.pot, x, 0.25, z)
    props.cyl(0.33, 0.06, th.pot, x, 0.5, z)
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + k
      const tilt = 0.42 + (i % 2) * 0.22
      const len = (big ? 1.0 : 0.8) + (i % 3) * 0.16
      props.sph(
        0.3,
        i % 2 ? th.leaf : th.leafDark,
        x + Math.sin(a) * 0.2 * len,
        0.62 + len * 0.42,
        z + Math.cos(a) * 0.2 * len,
        0.62,
        len,
        0.3,
        Math.cos(a) * tilt,
        0,
        -Math.sin(a) * tilt,
      )
    }
  }
  plant(-9.3, -5.8, 0.3, true)
  plant(-6.5, -5.9, 1.1, false)
  plant(9.3, 5.8, 0.7, true)
  plant(9.35, -5.8, 1.9, false)
  plant(-9.35, 6.15, 2.4, false)

  // 右侧矮柜与饮水机。
  props.box(0.8, 0.9, 2.4, th.shelf, 9.45, 0.45, 1.2)
  props.box(0.86, 0.06, 2.5, th.trim, 9.45, 0.93, 1.2)
  props.cyl(0.2, 0.5, sceneInk.glass, 9.45, 1.25, 0.5)
  props.cyl(0.24, 0.08, sceneInk.paper, 9.45, 1.52, 0.5)
  props.cyl(0.16, 0.2, sceneInk.paper, 9.45, 1.08, 1.7)

  // 蓝门、门垫与「AgentTrace 办公室」门牌。
  const dz = 5.0
  shell.box(0.2, 3.5, 0.2, th.trim, -W / 2 + 0.1, 1.75, dz - 0.95)
  shell.box(0.2, 3.5, 0.2, th.trim, -W / 2 + 0.1, 1.75, dz + 0.95)
  shell.box(0.2, 0.2, 2.1, th.trim, -W / 2 + 0.1, 3.6, dz)
  props.box(0.08, 3.4, 1.7, th.door, -W / 2 + 0.04, 1.7, dz)
  props.box(0.05, 0.5, 0.5, sceneInk.glass, -W / 2 + 0.09, 2.5, dz)
  props.cyl(0.06, 0.06, sceneInk.knob, -W / 2 + 0.12, 1.6, dz + 0.62, 0, 0, Math.PI / 2)
  props.box(1.5, 0.03, 1.9, th.mat, -8.9, 0.035, dz)
  const doorSign = new Mesh(new PlaneGeometry(2.3, 0.58), new MeshBasicMaterial({ map: doorSignTexture() }))
  doorSign.position.set(-W / 2 + 0.13, 4.25, dz)
  doorSign.rotation.y = Math.PI / 2
  g.add(doorSign)

  // 监控大屏边框与 12 刻度挂钟。
  shell.box(10.36, 3.76, 0.12, sceneInk.frame, -0.6, 3.4, -D / 2 + 0.06)
  props.cyl(0.66, 0.1, th.rod, 5.75, 4.35, -D / 2 + 0.06, Math.PI / 2, 0, 0)
  props.cyl(0.58, 0.11, th.clock, 5.75, 4.35, -D / 2 + 0.07, Math.PI / 2, 0, 0)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    props.box(
      0.04,
      i % 3 ? 0.09 : 0.16,
      0.02,
      i % 3 ? sceneInk.tick : sceneInk.tickMajor,
      5.75 + Math.sin(a) * 0.46,
      4.35 + Math.cos(a) * 0.46,
      -D / 2 + 0.13,
      0,
      0,
      -a,
    )
  }

  // 黄色吊灯：挂在剖开的顶棚高度上；灯罩不投影（免得地上出现悬空的黑斑）；位置避开后墙大屏的视线。
  const lamps: [number, number][] = [
    [-1.6, 0.6],
    [5.0, 0.6],
    [-1.6, 3.2],
    [5.0, 3.2],
  ]
  for (const [x, z] of lamps) {
    shell.cyl(0.025, H - 5.0, th.rod, x, (H + 5.0) / 2, z)
    shell.cone(0.5, 0.44, th.lamp, x, 5.0, z)
    const bulb = new Mesh(GEO.sphere, new MeshBasicMaterial({ color: th.bulb }))
    bulb.scale.setScalar(0.15)
    bulb.position.set(x, 4.82, z)
    g.add(bulb)
  }
  g.add(shell.build(false))
  g.add(props.build(true))

  // 挂钟指针：走真实时间。
  const clockHands: Group[] = []
  for (const [len, wid, color] of [
    [0.3, 0.06, sceneInk.hand],
    [0.44, 0.045, sceneInk.hand],
    [0.48, 0.02, sceneInk.secondHand],
  ] as const) {
    const pivot = new Group()
    pivot.position.set(5.75, 4.35, -D / 2 + 0.15)
    const hand = new Mesh(GEO.box, new MeshBasicMaterial({ color }))
    hand.scale.set(wid, len, 0.02)
    hand.position.y = len / 2 - 0.04
    pivot.add(hand)
    g.add(pivot)
    clockHands.push(pivot)
  }

  const lights: RoomLights = {
    hemi: new HemisphereLight(th.hemiSky, th.hemiGround, th.hemiI),
    amb: new AmbientLight(th.ambColor, th.amb),
    sun: new DirectionalLight(th.sun, th.sunI),
    lamps: [],
  }
  lights.sun.position.set(9, 18, -7)
  lights.sun.castShadow = true
  lights.sun.shadow.mapSize.set(2048, 2048)
  Object.assign(lights.sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 60 })
  lights.sun.shadow.bias = -0.0006
  lights.sun.shadow.normalBias = 0.03
  for (const [x, z] of lamps) {
    const light = new PointLight(th.lampColor, th.lampI, 14, 1.5)
    light.position.set(x, 4.5, z)
    lights.lamps.push(light)
  }

  return { group: g, lights, clockHands }
}

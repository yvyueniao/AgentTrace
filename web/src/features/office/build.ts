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
import type { SceneThemeTokens } from './kits'
import {
  artPosterTexture,
  doorSignTexture,
  floorTexture,
  groundAlphaTexture,
  seeded,
  sunPatchTexture,
  windowTexture,
  woodTexture,
} from './textures'

// 房间尺寸（场景单位）：宽 20、深 14.2、高 6（黄金比例适度加宽，3×3 舒展入画）。
export const ROOM = { W: 20, D: 14.2, H: 6 }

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
    box: (
      w: number,
      h: number,
      d: number,
      color: string,
      x: number,
      y: number,
      z: number,
      rx?: number,
      ry?: number,
      rz?: number,
    ) => add(GEO.box, color, x, y, z, rx, ry, rz, w, h, d),
    rbox: (
      w: number,
      h: number,
      d: number,
      color: string,
      x: number,
      y: number,
      z: number,
      rx?: number,
      ry?: number,
      rz?: number,
    ) => add(GEO.rbox, color, x, y, z, rx, ry, rz, w, h, d),
    cyl: (
      r: number,
      h: number,
      color: string,
      x: number,
      y: number,
      z: number,
      rx?: number,
      ry?: number,
      rz?: number,
    ) => add(GEO.cyl, color, x, y, z, rx, ry, rz, r, h, r),
    cone: (
      r: number,
      h: number,
      color: string,
      x: number,
      y: number,
      z: number,
      rx?: number,
      ry?: number,
      rz?: number,
    ) => add(GEO.cone, color, x, y, z, rx, ry, rz, r, h, r),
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
      if (geos.length === 0) return new Group()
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
  clouds?: Group[]
  stars?: Mesh[]
  serverLeds?: Mesh<BufferGeometry, MeshBasicMaterial>[]
}

// 房间与全部家具：极简柔光沙盘底座、羽化地面、踢脚线、装饰挂画、后墙嵌墙电梯、服务器机柜、门牌与挂钟。
export function buildRoom(tokens: SceneThemeTokens, options: { floor?: number } = {}): Room {
  const floorNum = Math.max(1, options.floor ?? 1)
  const th = tokens.palette
  const ink = tokens.ink
  const { W, D, H } = ROOM
  const g = new Group()
  const shell = batch()
  const props = batch()
  const serverLeds: Mesh<BufferGeometry, MeshBasicMaterial>[] = []

  // 边缘羽化渐隐地面（保留 CircleGeometry 与 th.ground，自然融入柔光摄影棚背景）
  const ground = new Mesh(
    new CircleGeometry(36, 56),
    new MeshBasicMaterial({
      color: th.ground,
      alphaMap: groundAlphaTexture(),
      transparent: true,
      depthWrite: false,
    }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.53
  g.add(ground)

  // 微缩建筑沙盘双层圆角底座（2F 以上露出下层建筑轮廓线）
  shell.rbox(W + 0.9, 0.48, D + 0.9, th.base, 0, -0.25, 0)
  shell.rbox(W + 1.5, 0.14, D + 1.5, th.trim, 0, -0.46, 0)
  if (floorNum > 1) {
    shell.rbox(W + 0.6, 0.24, D + 0.6, th.wall, 0, -0.4, 0)
  }

  // 白天从左侧两扇大窗斜投落到地板上的柔光羽化光斑
  if (!th.night) {
    const sunPatchMat = new MeshBasicMaterial({
      map: sunPatchTexture(),
      transparent: true,
      depthWrite: false,
    })
    for (const zc of [-3.9, 0.9]) {
      const patch = new Mesh(new PlaneGeometry(4.4, 3.4), sunPatchMat)
      patch.rotation.x = -Math.PI / 2
      patch.position.set(-5.4, 0.024, zc + 0.5)
      g.add(patch)
    }
  }
  shell.box(0.4, H, D + 0.4, th.wall, -W / 2 - 0.2, H / 2, 0)
  shell.box(W + 0.4, H, 0.4, th.wall, 0, H / 2, -D / 2 - 0.2)
  shell.box(0.56, 0.22, D + 0.56, th.wallCap, -W / 2 - 0.2, H + 0.11, 0)
  shell.box(W + 0.56, 0.22, 0.56, th.wallCap, 0, H + 0.11, -D / 2 - 0.2)
  shell.box(W + 0.4, 0.16, 1.7, th.ceiling, 0, H + 0.3, -D / 2 + 0.65)
  // 室内极简踢脚线
  shell.box(0.08, 0.18, D, th.trim, -W / 2 + 0.04, 0.09, 0)
  shell.box(W, 0.18, 0.08, th.trim, 0, 0.09, -D / 2 + 0.04)

  const floor = new Mesh(new PlaneGeometry(W, D), new MeshLambertMaterial({ map: floorTexture(th) }))
  floor.rotation.x = -Math.PI / 2
  floor.position.y = 0.01
  floor.receiveShadow = true
  g.add(floor)
  const wood = new Mesh(new PlaneGeometry(3.8, 6.4), new MeshLambertMaterial({ map: woodTexture(th) }))
  wood.rotation.x = -Math.PI / 2
  wood.position.set(-8.1, 0.02, 3.7)
  wood.receiveShadow = true
  g.add(wood)

  // 三扇蓝天格窗：左墙两扇落地窗 + 后墙一扇。
  const paneMaterial = new MeshBasicMaterial({ map: windowTexture(th, ink) })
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
      alongZ
        ? shell.box(d, sv, su, th.trim, x + ou, y + lv, z + lu)
        : shell.box(su, sv, d, th.trim, x + lu, y + lv, z + ou)
    B(w + 2 * t, t, 0, h / 2 + t / 2)
    B(w + 2 * t, t, 0, -h / 2 - t / 2)
    B(t, h, -w / 2 - t / 2, 0)
    B(t, h, w / 2 + t / 2, 0)
    for (const k of [-1, 1]) {
      B(t * 0.6, h, (k * w) / 6, 0)
      B(w, t * 0.6, 0, (k * h) / 6)
    }
  }
  for (const zc of [-3.9, 0.9]) {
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
    for (let z = sz - sw / 2 + 0.2; z < sz + sw / 2 - 0.3;) {
      const bw = 0.1 + r() * 0.1
      const bh = 0.36 + r() * 0.18
      props.box(0.34, bh, bw, ink.books[Math.floor(r() * ink.books.length)], sx + 0.06, y + bh / 2, z + bw / 2)
      z += bw + 0.02
    }
  }

  // 1F：蓝沙发+茶几+红地毯+落地灯；2F 及以上：高脚咖啡吧台+吧椅，一眼区分楼层。
  if (floorNum === 1) {
    props.rbox(1.0, 0.46, 2.5, th.sofa, -9.2, 0.3, 2.5)
    props.rbox(0.28, 0.95, 2.5, th.sofa, -9.62, 0.62, 2.5)
    for (const s of [-1, 1]) props.rbox(1.0, 0.7, 0.24, th.sofa, -9.2, 0.42, 2.5 + s * 1.25)
    for (const s of [-1, 1]) props.rbox(0.72, 0.16, 1.02, th.sofaLight, -9.12, 0.6, 2.5 + s * 0.55)
    props.box(2.9, 0.02, 3.0, th.rug, -8.2, 0.03, 2.6)
    props.cyl(0.6, 0.07, th.wood, -7.7, 0.52, 2.6)
    props.cyl(0.07, 0.5, th.trim, -7.7, 0.25, 2.6)
    props.cyl(0.3, 0.04, th.trim, -7.7, 0.03, 2.6)
    props.box(0.42, 0.06, 0.3, ink.books[0], -7.72, 0.59, 2.5, 0, 0.4, 0)
    props.cyl(0.08, 0.12, ink.paper, -7.45, 0.62, 2.85)
  } else {
    // 2F+ 吧台休息角
    props.box(2.8, 0.03, 3.2, th.mat, -8.2, 0.03, 2.5)
    props.box(0.75, 1.05, 2.6, th.shelf, -9.35, 0.525, 2.4)
    props.box(0.88, 0.08, 2.75, th.wood, -9.3, 1.08, 2.4)
    props.box(0.42, 0.52, 0.38, th.monitor, -9.35, 1.38, 1.75)
    props.cyl(0.09, 0.14, ink.paper, -9.2, 1.19, 2.4)
    for (const bz of [1.9, 2.9]) {
      props.cyl(0.24, 0.07, th.sofaLight, -8.25, 0.72, bz)
      props.cyl(0.05, 0.7, th.rod, -8.25, 0.36, bz)
      props.cyl(0.2, 0.04, th.rod, -8.25, 0.03, bz)
    }
  }
  props.cyl(0.035, 2.3, th.rod, -9.4, 1.15, 4.0)
  props.cyl(0.26, 0.05, th.rod, -9.4, 0.03, 4.0)
  const lampShadeMesh = new Mesh(GEO.cone, th.night ? new MeshBasicMaterial({ color: th.bulb }) : lam(ink.lampShade))
  lampShadeMesh.scale.set(0.42, 0.6, 0.42)
  lampShadeMesh.position.set(-9.4, 2.45, 4.0)
  g.add(lampShadeMesh)

  // 五盆多叶绿植（避让后墙左侧电梯门）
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
  plant(-9.3, -D / 2 + 0.75, 0.3, true)
  plant(-5.5, -D / 2 + 0.7, 1.1, false)
  plant(9.3, D / 2 - 0.7, 0.7, true)
  plant(9.35, -D / 2 + 0.75, 1.9, false)
  plant(-9.35, D / 2 - 0.65, 2.4, false)

  // 右侧矮柜、迷你服务器机柜（带呼吸灯）与饮水机。
  props.box(0.8, 0.9, 2.4, th.shelf, 9.45, 0.45, 1.2)
  props.box(0.86, 0.06, 2.5, th.trim, 9.45, 0.93, 1.2)
  props.cyl(0.2, 0.5, ink.glass, 9.45, 1.25, 0.5)
  props.cyl(0.24, 0.08, ink.paper, 9.45, 1.52, 0.5)
  props.cyl(0.16, 0.2, ink.paper, 9.45, 1.08, 1.7)

  // 迷你服务器机柜（右墙后侧）
  props.box(0.75, 2.0, 0.95, th.monitor, 9.48, 1.0, -2.5)
  props.box(0.78, 0.06, 0.98, th.wallCap, 9.48, 2.03, -2.5)
  for (let row = 0; row < 4; row++) {
    const led = new Mesh(
      GEO.box,
      new MeshBasicMaterial({
        color: row % 2 === 0 ? th.status.running : th.accent,
        transparent: true,
        opacity: 0.9,
      }),
    )
    led.scale.set(0.03, 0.05, 0.36)
    led.position.set(9.09, 0.5 + row * 0.38, -2.5)
    led.userData.phase = row * 1.4
    g.add(led)
    serverLeds.push(led)
  }

  // 后墙左侧嵌墙电梯门（各层 Z 深度严格错开 ≥ 0.05，彻底杜绝 Z-Fighting 闪烁）
  const ex = -7.5
  shell.box(2.1, 3.45, 0.16, th.trim, ex, 1.725, -D / 2 + 0.08)
  props.box(0.86, 3.2, 0.06, th.desk, ex - 0.46, 1.6, -D / 2 + 0.19)
  props.box(0.86, 3.2, 0.06, th.desk, ex + 0.46, 1.6, -D / 2 + 0.19)
  props.box(0.03, 3.2, 0.02, th.monitor, ex, 1.6, -D / 2 + 0.23)
  props.box(0.6, 0.28, 0.08, th.monitor, ex, 3.68, -D / 2 + 0.14)
  const elevLed = new Mesh(
    GEO.box,
    new MeshBasicMaterial({ color: th.status.running, transparent: true, opacity: 0.92 }),
  )
  elevLed.scale.set(0.28, 0.12, 0.02)
  elevLed.position.set(ex, 3.68, -D / 2 + 0.19)
  g.add(elevLed)

  // 室内极简几何装饰挂画（提升墙面精致度）
  const poster0 = new Mesh(new PlaneGeometry(1.15, 1.45), new MeshBasicMaterial({ map: artPosterTexture(0, th, ink) }))
  poster0.position.set(5.75, 2.35, -D / 2 + 0.06)
  g.add(poster0)
  const poster1 = new Mesh(new PlaneGeometry(1.05, 1.35), new MeshBasicMaterial({ map: artPosterTexture(1, th, ink) }))
  poster1.position.set(-W / 2 + 0.06, 3.3, -1.3)
  poster1.rotation.y = Math.PI / 2
  g.add(poster1)

  // 蓝门、门垫与「AgentTrace 办公室 · XF」门牌。
  const dz = 5.2
  shell.box(0.2, 3.5, 0.2, th.trim, -W / 2 + 0.1, 1.75, dz - 0.95)
  shell.box(0.2, 3.5, 0.2, th.trim, -W / 2 + 0.1, 1.75, dz + 0.95)
  shell.box(0.2, 0.2, 2.1, th.trim, -W / 2 + 0.1, 3.6, dz)
  props.box(0.08, 3.4, 1.7, th.door, -W / 2 + 0.04, 1.7, dz)
  props.box(0.05, 0.5, 0.5, ink.glass, -W / 2 + 0.09, 2.5, dz)
  props.cyl(0.06, 0.06, ink.knob, -W / 2 + 0.12, 1.6, dz + 0.62, 0, 0, Math.PI / 2)
  props.box(1.5, 0.03, 1.9, th.mat, -8.9, 0.035, dz)
  const doorSign = new Mesh(
    new PlaneGeometry(2.3, 0.58),
    new MeshBasicMaterial({ map: doorSignTexture(ink, floorNum) }),
  )
  doorSign.position.set(-W / 2 + 0.13, 4.25, dz)
  doorSign.rotation.y = Math.PI / 2
  g.add(doorSign)

  // 监控大屏边框与 12 刻度挂钟。
  shell.box(10.36, 3.76, 0.12, ink.frame, -0.6, 3.4, -D / 2 + 0.06)
  props.cyl(0.66, 0.1, th.rod, 5.75, 4.35, -D / 2 + 0.06, Math.PI / 2, 0, 0)
  props.cyl(0.58, 0.11, th.clock, 5.75, 4.35, -D / 2 + 0.07, Math.PI / 2, 0, 0)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    props.box(
      0.04,
      i % 3 ? 0.09 : 0.16,
      0.02,
      i % 3 ? ink.tick : ink.tickMajor,
      5.75 + Math.sin(a) * 0.46,
      4.35 + Math.cos(a) * 0.46,
      -D / 2 + 0.13,
      0,
      0,
      -a,
    )
  }

  // 顶部柔和照明点光源坐标（不再放置吊灯实体，避免遮挡监控大屏与窗户视线）。
  const lamps: [number, number][] = [
    [-1.6, 0.6],
    [5.0, 0.6],
    [-1.6, 3.2],
    [5.0, 3.2],
  ]
  g.add(shell.build(false))
  g.add(props.build(true))

  // 挂钟指针：走真实时间。
  const clockHands: Group[] = []
  for (const [len, wid, color] of [
    [0.3, 0.06, ink.hand],
    [0.44, 0.045, ink.hand],
    [0.48, 0.02, ink.secondHand],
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
  if (th.night) {
    const floorLampLight = new PointLight(th.lampColor, 26, 10, 1.6)
    floorLampLight.position.set(-8.9, 2.3, 3.8)
    lights.lamps.push(floorLampLight)
  }

  return { group: g, lights, clockHands, serverLeds }
}

import {
  BoxGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  SphereGeometry,
  type Material,
} from 'three'
import type { AppStateView } from '../apps/status'
import type { AppSummary, AppType } from '../../domain/agenttrace'
import type { ScenePalette } from './scene-palette'

export type PersonRef = {
  group: Group
  body: Group
  head: Group
  leftArm: Group
  rightArm: Group
  smoke: Group | null
  alert: Mesh | null
  phase: number
  seat: { x: number; z: number }
}

function hash(value: string) {
  let output = 0
  for (let index = 0; index < value.length; index += 1) output = (output * 31 + value.charCodeAt(index)) >>> 0
  return output
}

function material(color: number, roughness = 0.72) {
  return new MeshStandardMaterial({ color, roughness, metalness: 0.04 })
}

function box(width: number, height: number, depth: number, color: number, roughness?: number) {
  const mesh = new Mesh(new BoxGeometry(width, height, depth), material(color, roughness))
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function sphere(radius: number, color: number, widthSegments = 20) {
  const mesh = new Mesh(new SphereGeometry(radius, widthSegments, 14), material(color))
  mesh.castShadow = true
  return mesh
}

// 房间：地板、后墙、侧墙、地毯。宽度 20、深度 13、高度 6 个场景单位。
export function buildRoom(palette: ScenePalette) {
  const room = new Group()
  const floor = new Mesh(new PlaneGeometry(20, 13), material(palette.floor, 0.92))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  room.add(floor)

  const rug = new Mesh(new PlaneGeometry(11.6, 8.2), material(palette.rug, 0.98))
  rug.rotation.x = -Math.PI / 2
  rug.position.set(1.6, 0.01, -0.2)
  rug.receiveShadow = true
  room.add(rug)

  const back = box(20, 6, 0.28, palette.wall)
  back.position.set(0, 3, -6.56)
  room.add(back)
  const side = box(0.28, 6, 13, palette.wallSide)
  side.position.set(-10.04, 3, 0)
  room.add(side)
  const sideRight = box(0.28, 6, 13, palette.wallSide)
  sideRight.position.set(10.04, 3, 0)
  room.add(sideRight)

  const baseboard = box(20, 0.22, 0.08, palette.deskEdge)
  baseboard.position.set(0, 0.11, -6.4)
  room.add(baseboard)

  // 角落绿植，让房间不是空盒子。
  for (const [x, z] of [
    [-8.6, -5.6],
    [8.6, -5.6],
  ]) {
    const pot = new Mesh(new CylinderGeometry(0.42, 0.32, 0.6, 16), material(palette.deskEdge))
    pot.position.set(x, 0.3, z)
    pot.castShadow = true
    room.add(pot)
    const leaves = sphere(0.72, palette.shirt.static_web, 16)
    leaves.position.set(x, 1.15, z)
    leaves.scale.set(1, 0.9, 1)
    room.add(leaves)
  }
  return room
}

// 工位：桌面、桌腿、显示器与椅子；屏幕面朝镜头。
export function buildDesk(palette: ScenePalette) {
  const desk = new Group()
  const top = box(2.5, 0.14, 1.15, palette.desk, 0.62)
  top.position.y = 1.08
  desk.add(top)

  for (const x of [-1.05, 1.05]) {
    for (const z of [-0.42, 0.42]) {
      const leg = new Mesh(new CylinderGeometry(0.055, 0.055, 1.02, 10), material(palette.metal, 0.4))
      leg.position.set(x, 0.51, z)
      leg.castShadow = true
      desk.add(leg)
    }
  }

  const monitorStand = box(0.34, 0.22, 0.24, palette.metal)
  monitorStand.position.set(0, 1.26, 0.24)
  desk.add(monitorStand)
  const screen = box(1.16, 0.66, 0.05, palette.screenFrame, 0.35)
  screen.position.set(0, 1.64, 0.22)
  desk.add(screen)
  const glow = box(1.02, 0.54, 0.02, palette.status.running, 0.9)
  glow.position.set(0, 1.64, 0.255)
  glow.material = new MeshStandardMaterial({
    color: palette.status.running,
    emissive: palette.status.running,
    emissiveIntensity: 0.35,
    roughness: 0.6,
  })
  desk.add(glow)

  const chairSeat = box(0.82, 0.12, 0.78, palette.chair, 0.8)
  chairSeat.position.set(0, 0.62, -0.92)
  desk.add(chairSeat)
  const chairBack = box(0.82, 0.86, 0.1, palette.chair, 0.8)
  chairBack.position.set(0, 1.02, -1.28)
  desk.add(chairBack)
  const pole = new Mesh(new CylinderGeometry(0.06, 0.06, 0.56, 10), material(palette.metal, 0.4))
  pole.position.set(0, 0.3, -0.92)
  desk.add(pole)
  return desk
}

function buildPersonMesh(palette: ScenePalette, app: AppSummary, state: AppStateView) {
  const seed = hash(app.id)
  const skin = palette.skin[seed % palette.skin.length]
  const hair = palette.hair[(seed >>> 3) % palette.hair.length]
  const shirt = palette.shirt[app.type as AppType] ?? palette.shirt.web_service
  const person = new Group()

  const seated = state.kind !== 'external'
  const body = new Mesh(new CapsuleGeometry(0.3, 0.5, 8, 16), material(shirt))
  body.castShadow = true
  body.position.y = seated ? 1.02 : 1.16
  person.add(body)

  const head = new Group()
  head.position.y = seated ? 1.6 : 1.78
  const face = sphere(0.3, skin, 22)
  head.add(face)
  const cap = sphere(0.315, hair, 18)
  cap.position.y = 0.07
  cap.scale.set(1, 0.72, 1)
  head.add(cap)
  person.add(head)

  const arms: Group[] = []
  for (const side of [-1, 1]) {
    const shoulder = new Group()
    shoulder.position.set(side * 0.34, seated ? 1.28 : 1.42, 0)
    const arm = new Mesh(new CapsuleGeometry(0.08, 0.5, 6, 10), material(shirt))
    arm.position.y = -0.25
    arm.castShadow = true
    shoulder.add(arm)
    const hand = sphere(0.09, skin, 12)
    hand.position.y = -0.55
    shoulder.add(hand)
    person.add(shoulder)
    arms.push(shoulder)
  }

  if (seated) {
    for (const side of [-1, 1]) {
      const thigh = new Mesh(new CapsuleGeometry(0.11, 0.42, 6, 10), material(shirt))
      thigh.rotation.x = Math.PI / 2
      thigh.position.set(side * 0.16, 0.62, 0.2)
      person.add(thigh)
      const shin = new Mesh(new CapsuleGeometry(0.09, 0.5, 6, 10), material(palette.metal))
      shin.position.set(side * 0.16, 0.3, 0.42)
      person.add(shin)
    }
  } else {
    for (const side of [-1, 1]) {
      const leg = new Mesh(new CapsuleGeometry(0.1, 0.55, 6, 10), material(palette.metal))
      leg.position.set(side * 0.15, 0.42, 0)
      person.add(leg)
    }
    const laptop = box(0.78, 0.06, 0.52, palette.laptop, 0.5)
    laptop.position.set(0, 1.12, 0.38)
    person.add(laptop)
    const lid = box(0.78, 0.5, 0.05, palette.laptop, 0.5)
    lid.position.set(0, 1.38, 0.62)
    lid.rotation.x = -0.28
    person.add(lid)
  }

  // 姿态：启动异常举手仰头；久未使用趴桌；外部启动抱着笔记本站着。
  if (state.kind === 'failed') {
    for (const arm of arms) {
      arm.rotation.x = -2.3
      arm.rotation.z = arm.position.x > 0 ? 0.25 : -0.25
    }
    head.rotation.x = -0.3
  } else if (state.kind === 'idle') {
    head.rotation.x = 0.5
    head.position.y = 1.5
  } else if (seated) {
    for (const arm of arms) arm.rotation.x = -0.75
  }

  return { person, head, leftArm: arms[0], rightArm: arms[1] }
}

// 一个完整工位：桌子 + 小人 + 告警烟雾 + 头顶感叹号。
export function buildWorkstation(
  palette: ScenePalette,
  app: AppSummary,
  state: AppStateView,
  seat: { x: number; z: number },
): PersonRef {
  const group = new Group()
  group.position.set(seat.x, 0, seat.z)
  const desk = buildDesk(palette)
  group.add(desk)

  const pose = buildPersonMesh(palette, app, state)
  pose.person.position.set(state.kind === 'external' ? 1.35 : 0, 0, state.kind === 'external' ? 0.1 : -0.3)
  if (state.kind === 'external') pose.person.rotation.y = -0.35
  group.add(pose.person)

  let smoke: Group | null = null
  if (state.kind === 'failed' || state.kind === 'write-alert') {
    smoke = new Group()
    for (let index = 0; index < 3; index += 1) {
      const puff = sphere(0.13 + index * 0.03, palette.smoke, 12)
      puff.material = new MeshStandardMaterial({ color: palette.smoke, roughness: 1, transparent: true, opacity: 0.55 })
      puff.position.set(0.55 + index * 0.06, 1.42 + index * 0.22, 0.1)
      smoke.add(puff)
    }
    group.add(smoke)
  }

  let alert: Mesh | null = null
  if (state.needsAttention) {
    alert = new Mesh(
      new OctahedronGeometry(0.17, 0),
      new MeshStandardMaterial({
        color: palette.status[state.kind],
        emissive: palette.status[state.kind],
        emissiveIntensity: 0.6,
        roughness: 0.4,
      }),
    )
    alert.position.set(0, 2.28, -0.2)
    group.add(alert)
  }

  return {
    group,
    body: pose.person,
    head: pose.head,
    leftArm: pose.leftArm,
    rightArm: pose.rightArm,
    smoke,
    alert,
    phase: (hash(app.id) % 100) / 100,
    seat,
  }
}

// 供 disposer 统一释放。
export function disposeObject(root: Group) {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return
    node.geometry.dispose()
    const materials = Array.isArray(node.material) ? node.material : [node.material]
    for (const item of materials as Material[]) item.dispose()
  })
}

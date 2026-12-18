import {
  AdditiveBlending,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PointLight,
  RingGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three'
import { GEO, glow, lam } from './build'
import { sceneInk, type ScenePalette } from './scene-palette'
import { signTexture } from './textures'
import { createStem, createTag, type Anchor } from './workstation'

export type RobotRequest = { appName: string; uninstall: boolean; count: number }
export type Robot = Anchor & {
  group: Group
  ball: Mesh
  halo: Mesh<BufferGeometry, MeshBasicMaterial>
  sign: Mesh
}

// 门口举牌机器人访客：有待审批的 AI 请求时才出现。
export function buildRobot(th: ScenePalette, request: RobotRequest, labels: HTMLElement): Robot {
  const group = new Group()
  group.position.set(-7.5, 0, 4.6)
  group.rotation.y = -Math.PI / 2 - 0.55
  group.scale.setScalar(1.3)
  const body = lam(th.robot)
  const dark = lam(th.robotDark)
  const accent = th.accent
  const add = (
    geo: BufferGeometry,
    mat: Material,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
  ) => {
    const mesh = new Mesh(geo, mat)
    mesh.position.set(x, y, z)
    mesh.scale.set(sx, sy, sz)
    mesh.castShadow = true
    group.add(mesh)
    return mesh
  }
  add(GEO.cyl, dark, 0, 0.12, 0, 0.3, 0.2, 0.3)
  add(GEO.rbox, body, 0, 0.72, 0, 0.72, 0.8, 0.52)
  add(GEO.rbox, body, 0, 1.42, 0, 0.66, 0.48, 0.5)
  add(GEO.box, dark, 0, 1.44, -0.255, 0.5, 0.22, 0.02)
  for (const s of [-1, 1]) add(GEO.box, glow(sceneInk.robotEye), s * 0.12, 1.44, -0.27, 0.09, 0.09, 0.02)
  add(GEO.cyl, dark, 0, 1.78, 0, 0.02, 0.26, 0.02)
  const ball = add(GEO.sphere, glow(accent), 0, 1.94, 0, 0.07, 0.07, 0.07)
  add(GEO.box, dark, -0.44, 0.82, 0, 0.1, 0.5, 0.1)
  add(GEO.box, dark, 0.5, 0.95, -0.1, 0.1, 0.1, 0.5)
  add(GEO.cyl, dark, 0.84, 0.9, -0.34, 0.03, 0.5, 0.03)
  const sign = add(GEO.box, lam(th.sign), 0.84, 1.4, -0.34, 1.15, 0.72, 0.04)

  const verb = request.uninstall ? '卸载「' : '越界「'
  const face = new Mesh(
    new PlaneGeometry(1.09, 0.66),
    new MeshBasicMaterial({ map: signTexture(['AI 申请', verb + request.appName.slice(0, 6) + '」', '点我处理']) }),
  )
  face.position.set(0.84, 1.4, -0.365)
  face.rotation.y = Math.PI
  group.add(face)

  const halo = new Mesh(
    new RingGeometry(0.42, 0.62, 40),
    new MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  )
  halo.rotation.x = -Math.PI / 2
  halo.position.y = 0.035
  group.add(halo)

  const light = new PointLight(accent, th.night ? 9 : 3, 5, 1.8)
  light.position.set(0, 1.5, -0.6)
  group.add(light)

  const proxy = new Mesh(GEO.box, new MeshBasicMaterial())
  proxy.scale.set(1.7, 2.6, 1.5)
  proxy.position.set(0, 1.3, -0.15)
  proxy.visible = false
  proxy.userData.approval = true
  group.add(proxy)

  const tag = createTag(
    '',
    'accent',
    '待审批',
    request.count > 1 ? request.count + ' 条待处理' : request.appName,
    'approval',
    'approval',
  )
  labels.append(tag)

  return {
    group,
    ball,
    halo,
    sign,
    tag,
    stem: createStem(labels),
    anchor: new Vector3(-7.5, 3.45, 4.6),
    w: 0,
    h: 0,
    sx: 0,
    sy: 0,
    tx: 0,
    ty: 0,
    depth: 0,
  }
}

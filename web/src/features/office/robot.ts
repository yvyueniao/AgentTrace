import {
  CanvasTexture,
  CapsuleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
} from 'three'
import type { ScenePalette } from './scene-palette'

const SIGN_WIDTH = 512
const SIGN_HEIGHT = 320

// 门口审批机器人：举牌、脚下光环、天线微光；有待审批请求时才出现。
export function buildRobot(palette: ScenePalette) {
  const group = new Group()
  const bodyMaterial = new MeshStandardMaterial({ color: palette.accent, roughness: 0.5, metalness: 0.2 })
  const shellMaterial = new MeshStandardMaterial({ color: palette.wall, roughness: 0.4, metalness: 0.1 })

  const body = new Mesh(new CapsuleGeometry(0.36, 0.72, 8, 16), bodyMaterial)
  body.position.y = 1.1
  body.castShadow = true
  group.add(body)

  const head = new Mesh(new SphereGeometry(0.34, 22, 16), shellMaterial)
  head.position.y = 1.86
  head.castShadow = true
  group.add(head)

  const visor = new Mesh(
    new SphereGeometry(0.35, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new MeshStandardMaterial({ color: palette.status.external, roughness: 0.25, metalness: 0.3 }),
  )
  visor.rotation.x = Math.PI / 2
  visor.position.set(0, 1.91, 0.08)
  group.add(visor)

  const antenna = new Mesh(new CylinderGeometry(0.02, 0.02, 0.34, 8), bodyMaterial)
  antenna.position.y = 2.26
  group.add(antenna)
  const antennaLight = new Mesh(
    new SphereGeometry(0.07, 12, 10),
    new MeshStandardMaterial({ color: palette.accent, emissive: palette.accent, emissiveIntensity: 1.1 }),
  )
  antennaLight.position.y = 2.46
  group.add(antennaLight)

  for (const side of [-1, 1]) {
    const arm = new Mesh(new CapsuleGeometry(0.07, 0.5, 6, 10), bodyMaterial)
    arm.position.set(side * 0.4, 1.14, 0.12)
    arm.rotation.z = side * 0.34
    group.add(arm)
  }

  const ring = new Mesh(
    new TorusGeometry(0.78, 0.045, 10, 48),
    new MeshStandardMaterial({ color: palette.accent, emissive: palette.accent, emissiveIntensity: 0.8 }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.04
  group.add(ring)

  const canvas = document.createElement('canvas')
  canvas.width = SIGN_WIDTH
  canvas.height = SIGN_HEIGHT
  const context = canvas.getContext('2d')
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  const sign = new Mesh(
    new PlaneGeometry(1.16, 0.72),
    new MeshStandardMaterial({ map: texture, roughness: 0.7, side: 2 }),
  )
  sign.position.set(0, 1.66, 0.44)
  group.add(sign)

  function setSign(lines: string[]) {
    if (!context) return
    context.fillStyle = '#f8fafc'
    context.fillRect(0, 0, SIGN_WIDTH, SIGN_HEIGHT)
    context.strokeStyle = '#2563eb'
    context.lineWidth = 10
    context.strokeRect(10, 10, SIGN_WIDTH - 20, SIGN_HEIGHT - 20)
    context.fillStyle = '#0f172a'
    context.textAlign = 'center'
    lines.slice(0, 3).forEach((line, index) => {
      context.font = index === 0 ? '700 54px "Microsoft YaHei", sans-serif' : '600 44px "Microsoft YaHei", sans-serif'
      context.fillText(line, SIGN_WIDTH / 2, 96 + index * 78)
    })
    texture.needsUpdate = true
  }

  setSign(['AI 申请', '待你处理', '点我前往'])

  function dispose() {
    group.traverse((node) => {
      if (!(node instanceof Mesh)) return
      node.geometry.dispose()
      const materials = Array.isArray(node.material) ? node.material : [node.material]
      for (const item of materials) item.dispose()
    })
    texture.dispose()
  }

  return { group, setSign, dispose, ring, antennaLight }
}

import { CanvasTexture, SRGBColorSpace } from 'three'
import { sceneFont, type SceneInk, type ScenePalette } from './scene-palette'

// 全部贴图都用 2D 画布现画，没有任何外部图片；颜色全部来自注入的配色接口。
export function canvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) draw(context, width, height)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

// 固定种子的伪随机：同一张贴图每次画出来都一样。
export function seeded(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

export type ScreenKind = 'on' | 'warn' | 'bad' | 'off'

export function floorTexture(th: ScenePalette) {
  return canvasTexture(1024, 666, (x, w, h) => {
    x.fillStyle = th.floor
    x.fillRect(0, 0, w, h)
    x.strokeStyle = th.floorLine
    x.lineWidth = 2
    for (let i = 0; i <= w; i += 64) {
      x.beginPath()
      x.moveTo(i, 0)
      x.lineTo(i, h)
      x.stroke()
    }
    for (let j = 0; j <= h; j += 64) {
      x.beginPath()
      x.moveTo(0, j)
      x.lineTo(w, j)
      x.stroke()
    }
  })
}

export function woodTexture(th: ScenePalette) {
  return canvasTexture(512, 512, (x, w, h) => {
    x.fillStyle = th.wood
    x.fillRect(0, 0, w, h)
    const r = seeded(11)
    for (let i = 0; i < 8; i++) {
      x.fillStyle = th.woodLine
      x.globalAlpha = i % 2 ? 0.35 : 0
      x.fillRect(0, i * 64, w, 64)
      x.globalAlpha = 1
      x.strokeStyle = th.woodLine
      x.lineWidth = 3
      x.beginPath()
      x.moveTo(0, i * 64)
      x.lineTo(w, i * 64)
      x.stroke()
      for (let k = Math.floor(r() * 200); k < w; k += 256) {
        x.beginPath()
        x.moveTo(k, i * 64)
        x.lineTo(k, i * 64 + 64)
        x.stroke()
      }
    }
  })
}

export function windowTexture(th: ScenePalette, ink: SceneInk) {
  return canvasTexture(512, 400, (x, w, h) => {
    const sky = x.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, th.skyTop)
    sky.addColorStop(1, th.skyBottom)
    x.fillStyle = sky
    x.fillRect(0, 0, w, h)
    x.fillStyle = th.cloud
    for (const [cx, cy, r] of [
      [110, 92, 34],
      [152, 102, 26],
      [372, 74, 30],
      [412, 86, 22],
    ]) {
      x.beginPath()
      x.arc(cx, cy, r, 0, 7)
      x.fill()
    }
    if (th.night) {
      x.fillStyle = ink.moon
      x.beginPath()
      x.arc(430, 60, 20, 0, 7)
      x.fill()
      x.fillStyle = th.skyTop
      x.beginPath()
      x.arc(439, 54, 18, 0, 7)
      x.fill()
    }
    const r = seeded(7)
    for (let i = 0; i < 9; i++) {
      const bw = 40 + r() * 40
      const bh = 110 + r() * 150
      const bx = i * 58 - 10
      x.fillStyle = i % 2 ? th.cityA : th.cityB
      x.fillRect(bx, h - bh - 50, bw, bh + 50)
      if (th.night) {
        x.fillStyle = ink.windowLit
        for (let yy = h - bh - 36; yy < h - 60; yy += 26) {
          for (let xx = bx + 8; xx < bx + bw - 10; xx += 16) if (r() > 0.45) x.fillRect(xx, yy, 8, 12)
        }
      }
    }
    x.fillStyle = th.tree
    for (let i = 0; i < 7; i++) {
      x.beginPath()
      x.arc(30 + i * 76, h - 22, 36, 0, 7)
      x.fill()
    }
  })
}

export function screenTexture(kind: ScreenKind, ink: SceneInk) {
  return canvasTexture(160, 92, (x, w, h) => {
    x.fillStyle = ink.screen[kind]
    x.fillRect(0, 0, w, h)
    if (kind === 'off') return
    x.fillStyle = 'rgba(255,255,255,0.82)'
    const r = seeded(kind.length * 13 + 5)
    for (let i = 0; i < 6; i++) x.fillRect(14, 12 + i * 12, 30 + r() * 90, 6)
  })
}

export function bangTexture(color: string, ink: SceneInk) {
  return canvasTexture(96, 96, (x) => {
    x.fillStyle = color
    x.beginPath()
    x.arc(48, 48, 40, 0, 7)
    x.fill()
    x.fillStyle = ink.bangMark
    x.font = '800 62px ' + sceneFont
    x.textAlign = 'center'
    x.textBaseline = 'middle'
    x.fillText('!', 48, 51)
  })
}

export function sleepTexture(ink: SceneInk) {
  return canvasTexture(64, 64, (x) => {
    x.font = '800 50px ' + sceneFont
    x.textAlign = 'center'
    x.textBaseline = 'middle'
    x.lineWidth = 8
    x.strokeStyle = ink.zStroke
    x.strokeText('Z', 32, 34)
    x.fillStyle = ink.zFill
    x.fillText('Z', 32, 34)
  })
}

// 机器人举的牌子：三行字，分别是标题、申请内容与行动提示。
export function signTexture(lines: [string, string, string], ink: SceneInk) {
  return canvasTexture(320, 200, (x, w, h) => {
    x.fillStyle = ink.signBoard
    x.fillRect(0, 0, w, h)
    x.strokeStyle = ink.signLine
    x.lineWidth = 8
    x.strokeRect(6, 6, w - 12, h - 12)
    x.textAlign = 'center'
    x.fillStyle = ink.signTitle
    x.font = '800 46px ' + sceneFont
    x.fillText(lines[0], w / 2, 70)
    x.fillStyle = ink.signText
    x.font = '600 34px ' + sceneFont
    x.fillText(lines[1], w / 2, 122)
    x.fillStyle = ink.signHint
    x.font = '500 26px ' + sceneFont
    x.fillText(lines[2], w / 2, 166)
  })
}

export function doorSignTexture(ink: SceneInk) {
  return canvasTexture(512, 128, (x, w, h) => {
    x.fillStyle = ink.doorSignBoard
    x.fillRect(0, 0, w, h)
    x.fillStyle = ink.doorSignText
    x.font = '700 58px ' + sceneFont
    x.textAlign = 'center'
    x.textBaseline = 'middle'
    x.fillText('AgentTrace 办公室', w / 2, h / 2 + 4)
  })
}

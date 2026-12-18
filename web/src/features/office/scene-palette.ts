import type { AppStateKind } from '../apps/status'
import type { AppType } from '../../domain/agenttrace'

// 3D 场景专用色板：固定在本目录内，不进全站 token，也不参与样式检查。
export type SceneTheme = 'day' | 'night'
export type ScenePalette = {
  background: number
  wall: number
  wallSide: number
  floor: number
  rug: number
  desk: number
  deskEdge: number
  metal: number
  chair: number
  screenFrame: number
  ambient: number
  sun: number
  lamp: number
  accent: number
  status: Record<AppStateKind, number>
  shirt: Record<AppType, number>
  skin: number[]
  hair: number[]
  smoke: number
  laptop: number
}

const DAY: ScenePalette = {
  background: 0xeef3fa,
  wall: 0xf7f9fc,
  wallSide: 0xe6ecf5,
  floor: 0xe8e2d6,
  rug: 0xd7e2ef,
  desk: 0xd9b98c,
  deskEdge: 0xb98f5d,
  metal: 0x8794a8,
  chair: 0x9fb0c8,
  screenFrame: 0x2b3a55,
  ambient: 0xffffff,
  sun: 0xf7e7c8,
  lamp: 0xfff4dc,
  accent: 0x2563eb,
  status: {
    running: 0x047857,
    'write-alert': 0x92400e,
    external: 0x1d4ed8,
    failed: 0xbe123c,
    idle: 0x475569,
    stopped: 0x475569,
  },
  shirt: {
    web_service: 0x2563eb,
    static_web: 0x098474,
    script: 0xbd6306,
    portable_exe: 0x7954d5,
  },
  skin: [0xf2c9a0, 0xd9a06b, 0xb97a4a, 0x8a5a34],
  hair: [0x2b211b, 0x4a3527, 0x1f2937, 0x6b4a2f],
  smoke: 0x9aa4b2,
  laptop: 0x334155,
}

// 深夜：更暗的墙地与更亮的灯，状态色用深色主题的高对比版本。
const NIGHT: ScenePalette = {
  background: 0x0d1523,
  wall: 0x233149,
  wallSide: 0x1a2537,
  floor: 0x32323d,
  rug: 0x2c3e56,
  desk: 0x7a6038,
  deskEdge: 0x5f4a2c,
  metal: 0x64718a,
  chair: 0x41506b,
  screenFrame: 0x0b1220,
  ambient: 0x9fb3d1,
  sun: 0x33445f,
  lamp: 0xffd9a0,
  accent: 0x80b4ff,
  status: {
    running: 0x6ee7b7,
    'write-alert': 0xfde68a,
    external: 0xbfdbfe,
    failed: 0xfda4af,
    idle: 0xcbd5e1,
    stopped: 0xcbd5e1,
  },
  shirt: {
    web_service: 0x80b4ff,
    static_web: 0x52dfc7,
    script: 0xffbd69,
    portable_exe: 0xb7a3ff,
  },
  skin: [0xf2c9a0, 0xd9a06b, 0xb97a4a, 0x8a5a34],
  hair: [0x2b211b, 0x4a3527, 0x1f2937, 0x6b4a2f],
  smoke: 0x64748b,
  laptop: 0x1f2937,
}

export const scenePalette: Record<SceneTheme, ScenePalette> = { day: DAY, night: NIGHT }

import type { AppStateKind } from '../apps/status'
import type { AppType } from '../../domain/agenttrace'

// 3D 场景专用色板：固定在本目录内，不进全站 token，也不参与样式检查。
export type SceneTheme = 'day' | 'night'

export type ScenePalette = {
  night: boolean
  bg: string
  ground: string
  floor: string
  floorLine: string
  wood: string
  woodLine: string
  base: string
  wall: string
  wallCap: string
  ceiling: string
  trim: string
  shelf: string
  desk: string
  deskLeg: string
  monitor: string
  chair: string
  sofa: string
  sofaLight: string
  pot: string
  leaf: string
  leafDark: string
  lamp: string
  rod: string
  bulb: string
  clock: string
  door: string
  mat: string
  rug: string
  robot: string
  robotDark: string
  sign: string
  skyTop: string
  skyBottom: string
  cloud: string
  cityA: string
  cityB: string
  tree: string
  hemiSky: string
  hemiGround: string
  hemiI: number
  sun: string
  sunI: number
  ambColor: string
  amb: number
  lampI: number
  lampColor: string
  smoke: string
  accent: string
  status: Record<AppStateKind, string>
  kind: Record<AppType, string>
}

const DAY: ScenePalette = {
  night: false,
  bg: '#dbe8f6',
  ground: '#eaf2fa',
  floor: '#e4ecf5',
  floorLine: '#d3deea',
  wood: '#dca76d',
  woodLine: '#c58c54',
  base: '#a8673a',
  wall: '#f1f5fa',
  wallCap: '#2f6fd6',
  ceiling: '#e3ecf7',
  trim: '#8b5a2b',
  shelf: '#9a6233',
  desk: '#f4eddf',
  deskLeg: '#2a2f3a',
  monitor: '#23272f',
  chair: '#262b36',
  sofa: '#2f6fd6',
  sofaLight: '#5b93e8',
  pot: '#c8452f',
  leaf: '#2f9e58',
  leafDark: '#238047',
  lamp: '#e3a52b',
  rod: '#2a2f3a',
  bulb: '#fff4cf',
  clock: '#ffffff',
  door: '#2f6fd6',
  mat: '#3b4a63',
  rug: '#c8452f',
  robot: '#eef2f7',
  robotDark: '#2a3346',
  sign: '#ffffff',
  skyTop: '#7fbdf0',
  skyBottom: '#d7ecfb',
  cloud: '#ffffff',
  cityA: '#a9c1dd',
  cityB: '#8eabcf',
  tree: '#5cb56a',
  hemiSky: '#ffffff',
  hemiGround: '#c8d5e6',
  hemiI: 1.35,
  sun: '#fff3df',
  sunI: 2.0,
  ambColor: '#ffffff',
  amb: 0.25,
  lampI: 0,
  lampColor: '#ffcf8a',
  smoke: '#8a94a6',
  accent: '#2563eb',
  status: {
    running: '#047857',
    'write-alert': '#92400e',
    external: '#1d4ed8',
    failed: '#be123c',
    idle: '#475569',
    stopped: '#475569',
  },
  kind: {
    web_service: '#2f7de1',
    static_web: '#1fa67a',
    script: '#e0921a',
    portable_exe: '#8a5bd6',
  },
}

// 深夜：更暗的墙地与更亮的灯，状态色用深色主题的高对比版本。
const NIGHT: ScenePalette = {
  night: true,
  bg: '#0c1422',
  ground: '#111b2d',
  floor: '#27344e',
  floorLine: '#303f5d',
  wood: '#5b4737',
  woodLine: '#4a382b',
  base: '#3a2a20',
  wall: '#2a3653',
  wallCap: '#24406f',
  ceiling: '#222d47',
  trim: '#4a3524',
  shelf: '#4d3523',
  desk: '#5a6170',
  deskLeg: '#151922',
  monitor: '#131720',
  chair: '#161a23',
  sofa: '#1f3f7a',
  sofaLight: '#2a52a0',
  pot: '#7a2c20',
  leaf: '#1f6a3d',
  leafDark: '#17522f',
  lamp: '#c98f22',
  rod: '#151922',
  bulb: '#ffe7a8',
  clock: '#cfd8e6',
  door: '#1f3f7a',
  mat: '#1d2738',
  rug: '#7a2c20',
  robot: '#b3bfd2',
  robotDark: '#1a2233',
  sign: '#dfe7f3',
  skyTop: '#0a1530',
  skyBottom: '#1b2b4e',
  cloud: '#22335a',
  cityA: '#1a2742',
  cityB: '#141f36',
  tree: '#123524',
  hemiSky: '#5f7bb0',
  hemiGround: '#1a2236',
  hemiI: 0.62,
  sun: '#8fb0ff',
  sunI: 0.38,
  ambColor: '#ffffff',
  amb: 0.16,
  lampI: 34,
  lampColor: '#ffcf8a',
  smoke: '#aab4c6',
  accent: '#80b4ff',
  status: {
    running: '#6ee7b7',
    'write-alert': '#fde68a',
    external: '#bfdbfe',
    failed: '#fda4af',
    idle: '#cbd5e1',
    stopped: '#cbd5e1',
  },
  kind: {
    web_service: '#5b9bff',
    static_web: '#34c79a',
    script: '#f0a93a',
    portable_exe: '#a986f0',
  },
}

export const scenePalette: Record<SceneTheme, ScenePalette> = { day: DAY, night: NIGHT }

// 不随昼夜变化的小物件颜色：书脊、工位点缀、贴图里的字与底。
export const sceneInk = {
  books: ['#d6453d', '#2f6fd6', '#e3a52b', '#2f9e58', '#8a5bd6', '#f1f5fa', '#e07a3f'],
  accents: ['#d6453d', '#2f6fd6', '#e3a52b', '#2f9e58'],
  keyboard: '#cdd4df',
  paper: '#ffffff',
  glass: '#bfe0ff',
  knob: '#ffd166',
  lampShade: '#e8763a',
  frame: '#16233a',
  tick: '#2a2f3a',
  tickMajor: '#d6453d',
  hand: '#16233a',
  secondHand: '#d6453d',
  pants: '#2a2f3a',
  eye: '#1b1f2a',
  robotEye: '#8fe3ff',
  laptop: '#cfd6e2',
  laptopLid: '#aeb7c6',
  laptopLogo: '#7fc4ff',
  skin: ['#f3cfa8', '#e8b88f', '#c98f66', '#f7dcc0'],
  hair: ['#2a2320', '#4a3324', '#1c1c24', '#7a5236'],
  screen: { on: '#2fbf71', warn: '#f0a020', bad: '#e5483f', off: '#1a2030' },
  moon: '#f4f0d8',
  windowLit: '#ffd27a',
  bangMark: '#ffffff',
  zStroke: '#16233a',
  zFill: '#ffffff',
  signBoard: '#16233a',
  signLine: '#ffd166',
  signTitle: '#ffd166',
  signText: '#ffffff',
  signHint: '#9fc2ff',
  doorSignBoard: '#16233a',
  doorSignText: '#ffffff',
  wall: {
    top: '#0e1e3c',
    bottom: '#15305c',
    grid: 'rgba(120,160,220,0.16)',
    panel: 'rgba(255,255,255,0.07)',
    title: '#ffffff',
    subtitle: '#8fb4e8',
    label: '#9fb9e0',
    bar: '#dbe7fb',
    good: '#5fe0a0',
    info: '#7fc4ff',
    warn: '#ffd166',
    bad: '#ff6b61',
    muted: '#5c6f92',
  },
} as const

export type SceneInk = typeof sceneInk

export const sceneFont = '"PingFang SC","Microsoft YaHei UI","Noto Sans CJK SC","Noto Sans SC",system-ui,sans-serif'

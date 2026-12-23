import type { BufferGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import type { AppStateKind } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'
import type { SceneInk, ScenePalette, SceneTheme } from './scene-palette'

/* ---------- 素材接口：舞台与工位只认这里的接口，默认实现见 default-kits.ts ---------- */

// 浮标与连线共用同一份屏幕坐标缓存，摆放时只读不写。
export type Anchor = {
  anchor: Vector3
  tag: HTMLButtonElement
  stem: HTMLElement
  w: number
  h: number
  sx: number
  sy: number
  tx: number
  ty: number
  depth: number
}

export type CharacterArm = { sh: Group; el: Group; sx: number }

// 小人模型：舞台只通过这几个节点驱动姿势，换模型时保持同样的节点即可。
export type Character = {
  root: Group
  upper: Group
  head: Group
  arms: CharacterArm[]
  seed: number
  lookYaw: number
  legs?: Group[]
  thighs?: Group[]
  greet?: number
  basePos?: { x: number; y: number; z: number; ry: number; standing: boolean }
  face?: {
    normal: Group
    panic: Group
    sleep: Group
    sweat?: Mesh
    bubble?: Mesh
  }
}

// 一套场景主题解析出来的全部配色：房间家具色板 + 不随昼夜变化的小物件颜色。
export type SceneThemeTokens = { palette: ScenePalette; ink: SceneInk }

/** 房间与家具的主题配色接口：换皮肤只需要换这一份实现。 */
export type SceneThemeKit = {
  themes: readonly SceneTheme[]
  resolve(theme: SceneTheme): SceneThemeTokens
}

/** 小人模型与 6 种状态动作接口。 */
export type CharacterKit = {
  actions: readonly AppStateKind[]
  build(app: AppSummary, kindColor: string, standing: boolean, ink: SceneInk): Character
  pose(character: Character, kind: AppStateKind, t: number, hover: boolean, still: boolean): void
}

export type RobotRequest = { appName: string; uninstall: boolean; count: number }
export type Robot = Anchor & {
  group: Group
  ball: Mesh
  halo: Mesh<BufferGeometry, MeshBasicMaterial>
  sign: Mesh
}

/** 门口审批机器人接口。 */
export type ApprovalRobotKit = {
  build(tokens: SceneThemeTokens, request: RobotRequest, labels: HTMLElement): Robot
}

export type OfficeKits = {
  theme: SceneThemeKit
  character: CharacterKit
  robot: ApprovalRobotKit
}

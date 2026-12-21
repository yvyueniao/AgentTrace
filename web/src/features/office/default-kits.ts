import { CHARACTER_ACTIONS, applyPose, buildCharacter } from './character'
import { buildRobot } from './robot'
import { sceneInk, scenePalette } from './scene-palette'
import type { ApprovalRobotKit, CharacterKit, OfficeKits, SceneThemeKit } from './kits'

/* ---------- 默认素材实现：与改造前逐像素一致；换皮肤只改这里，或用 createOfficeKits 覆盖 ---------- */

export const defaultThemeKit: SceneThemeKit = {
  themes: ['day', 'night'],
  resolve: (theme) => ({ palette: scenePalette[theme], ink: sceneInk }),
}

export const defaultCharacterKit: CharacterKit = {
  actions: CHARACTER_ACTIONS,
  build: buildCharacter,
  pose: applyPose,
}

export const defaultRobotKit: ApprovalRobotKit = { build: buildRobot }

export const defaultOfficeKits: OfficeKits = {
  theme: defaultThemeKit,
  character: defaultCharacterKit,
  robot: defaultRobotKit,
}

/** 在默认素材上覆盖任意一套接口，扩展新皮肤时不用改舞台与工位。 */
export function createOfficeKits(overrides: Partial<OfficeKits> = {}): OfficeKits {
  return { ...defaultOfficeKits, ...overrides }
}

import { buildWorkstations } from './workstation'
import type { OfficeKits, Robot, SceneThemeTokens } from './kits'
import type { AppStateView } from '../apps/status'
import type { AppSummary, Approval } from '../../domain/agenttrace'

/**
 * 舞台的动态内容：工位、小人与门口审批机器人。
 * 这里只做组装，小人、机器人与配色全部经由注入的素材接口创建。
 */
export function buildSceneContent(
  tokens: SceneThemeTokens,
  input: {
    apps: readonly AppSummary[]
    states: Map<string, AppStateView>
    approvals: readonly Approval[]
    allApps: readonly AppSummary[]
  },
  labels: HTMLElement,
  kits: OfficeKits,
) {
  const workstations = buildWorkstations(tokens, input.apps, input.states, labels, kits)
  let robot: Robot | null = null
  const pending = input.approvals
  if (pending.length > 0) {
    const first = pending[0]
    const name = input.allApps.find((app) => app.id === first.appId)?.name ?? first.appId ?? '这个软件'
    robot = kits.robot.build(
      tokens,
      { appName: name, uninstall: first.kind === 'uninstall', count: pending.length },
      labels,
    )
    workstations.group.add(robot.group)
  }
  return { group: workstations.group, chars: workstations.chars, robot }
}

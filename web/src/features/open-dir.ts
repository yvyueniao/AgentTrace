import type { AgentTraceRepository, OpenDirTarget } from '../domain/agenttrace'
import { failureText } from '../services/agenttrace-api'
import { plainText } from './plain'

export const DEMO_OPEN_HINT = '演示模式不能打开你电脑上的文件夹，装到你自己电脑上就能用了'
export const DEMO_PICK_HINT = '演示模式不能改目录，装到你自己电脑上就能选了'

type Toast = (kind: 'info' | 'error', text: string) => void

// 目录只能按白名单 key 打开；演示模式没有本机能力，只给一句温和提示，不假装打开。
export function dirOpener(repository: AgentTraceRepository | null | undefined, toast: Toast) {
  return async (target: OpenDirTarget) => {
    if (!repository?.openDirectory) {
      toast('info', DEMO_OPEN_HINT)
      return
    }
    try {
      await repository.openDirectory(target)
    } catch (error) {
      toast('error', plainText(failureText(error)))
    }
  }
}

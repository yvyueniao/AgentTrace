import {
  AppWindow,
  BarChart3,
  BookOpen,
  FileCode2,
  FilePenLine,
  FolderSync,
  NotebookPen,
  Package,
  Zap,
} from 'lucide-react'
import type { AppType } from '../../domain/agenttrace'

export const TYPE_ICONS: Record<AppType, typeof AppWindow> = {
  web_service: AppWindow,
  static_web: FileCode2,
  script: Zap,
  portable_exe: Package,
}

const USAGE_RULES: { match: RegExp; icon: typeof AppWindow }[] = [
  { match: /笔记|课程|备忘|文档|note/i, icon: NotebookPen },
  { match: /可视化|图表|数据|统计|chart/i, icon: BarChart3 },
  { match: /改名|重命名|论文|编辑|rename/i, icon: FilePenLine },
  { match: /词典|翻译|学术|阅读|dict/i, icon: BookOpen },
  { match: /同步|备份|归档|sync/i, icon: FolderSync },
]

export function resolveUsageIcon(type: AppType | undefined, name?: string, id?: string) {
  const haystack = `${name ?? ''} ${id ?? ''}`
  if (haystack.trim()) {
    const matched = USAGE_RULES.find((rule) => rule.match.test(haystack))
    if (matched) return matched.icon
  }
  return (type && TYPE_ICONS[type]) || Package
}

// 四类软件形态的语义柔色图标：底座颜色锁死类型四色，图形优先体现用途。
export function TypeIcon({
  type,
  small = false,
  size,
  name,
  id,
}: {
  type: AppType | undefined
  small?: boolean
  size?: 'sm' | 'md' | 'lg'
  name?: string
  id?: string
}) {
  const mode = size ?? (small ? 'sm' : 'md')
  const Icon = resolveUsageIcon(type, name, id)
  const iconSize = mode === 'sm' ? 13 : mode === 'lg' ? 22 : 16
  const cls = 'appIcon' + (mode === 'sm' ? ' appIcon--small' : mode === 'lg' ? ' appIcon--lg' : '')
  return (
    <span className={cls} data-type={type} aria-hidden="true">
      <Icon size={iconSize} strokeWidth={mode === 'lg' ? 1.65 : 1.6} />
    </span>
  )
}

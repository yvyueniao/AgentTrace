import {
  AppWindow,
  BarChart3,
  BookOpen,
  Bot,
  Brain,
  Calculator,
  Calendar,
  Camera,
  Clock,
  Code2,
  Database,
  FileCode2,
  FilePenLine,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderSync,
  Globe,
  GraduationCap,
  Image as ImageIcon,
  Languages,
  Microscope,
  Music,
  NotebookPen,
  Package,
  Rocket,
  Search,
  Sparkles,
  SquareTerminal,
  Video,
  Wrench,
  Zap,
} from 'lucide-react'
import type { AppIconSpec, AppType, BuiltinIconName, IconBase } from '../../domain/agenttrace'

export const TYPE_ICONS: Record<AppType, typeof AppWindow> = {
  web_service: AppWindow,
  static_web: FileCode2,
  script: Zap,
  portable_exe: Package,
}

// 装机向导里的 28 个内置图标：顺序与后端白名单一致，底座由 data-base 决定。
export const BUILTIN_ICON_MAP: Record<BuiltinIconName, typeof AppWindow> = {
  notebook: NotebookPen,
  book: BookOpen,
  pen: FilePenLine,
  chart: BarChart3,
  sync: FolderSync,
  search: Search,
  translate: Languages,
  graduation: GraduationCap,
  microscope: Microscope,
  calculator: Calculator,
  image: ImageIcon,
  sheet: FileSpreadsheet,
  terminal: SquareTerminal,
  globe: Globe,
  bot: Bot,
  sparkles: Sparkles,
  brain: Brain,
  code: Code2,
  database: Database,
  'file-text': FileText,
  folder: Folder,
  music: Music,
  video: Video,
  camera: Camera,
  clock: Clock,
  calendar: Calendar,
  wrench: Wrench,
  rocket: Rocket,
}
export const BUILTIN_ICON_LABELS: Record<BuiltinIconName, string> = {
  notebook: '笔记本',
  book: '书本',
  pen: '笔',
  chart: '图表',
  sync: '同步',
  search: '搜索',
  translate: '翻译',
  graduation: '学位',
  microscope: '显微镜',
  calculator: '计算器',
  image: '图片',
  sheet: '表格',
  terminal: '终端',
  globe: '地球',
  bot: '助手',
  sparkles: '灵感',
  brain: '思考',
  code: '代码',
  database: '数据',
  'file-text': '文档',
  folder: '文件夹',
  music: '音频',
  video: '视频',
  camera: '拍照',
  clock: '计时',
  calendar: '日程',
  wrench: '工具',
  rocket: '启动',
}
export const ICON_BASE_LABELS: Record<IconBase, string> = {
  blue: '海盐蓝',
  teal: '青绿',
  orange: '暖橙',
  purple: '薰衣草',
  emerald: '翡翠绿',
  rose: '珊瑚红',
  indigo: '靛青',
  slate: '石墨灰',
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
// 传入 icon 时以说明书为准：内置图标用 BUILTIN_ICON_MAP + data-base，自定义图标用 <img>。
export function TypeIcon({
  type,
  small = false,
  size,
  name,
  id,
  icon,
  iconUrl,
}: {
  type: AppType | undefined
  small?: boolean
  size?: 'sm' | 'md' | 'lg'
  name?: string
  id?: string
  icon?: AppIconSpec | null
  iconUrl?: string | null
}) {
  const mode = size ?? (small ? 'sm' : 'md')
  const Icon = (icon?.kind === 'builtin' ? BUILTIN_ICON_MAP[icon.name] : null) ?? resolveUsageIcon(type, name, id)
  const iconSize = mode === 'sm' ? 13 : mode === 'lg' ? 22 : 16
  const cls = 'appIcon' + (mode === 'sm' ? ' appIcon--small' : mode === 'lg' ? ' appIcon--lg' : '')
  const base = icon?.kind === 'builtin' ? icon.base : undefined
  return (
    <span className={cls} data-type={type} data-base={base} aria-hidden="true">
      {icon?.kind === 'custom' && iconUrl ? (
        <img className="appIconImg" src={iconUrl} alt="" aria-hidden />
      ) : (
        <Icon size={iconSize} strokeWidth={mode === 'lg' ? 1.65 : 1.6} />
      )}
    </span>
  )
}

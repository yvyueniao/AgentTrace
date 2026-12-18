import { AppWindow, FileCode2, Package, Zap } from 'lucide-react'
import type { AppType } from '../../domain/agenttrace'

const TYPE_ICONS: Record<AppType, typeof AppWindow> = {
  web_service: AppWindow,
  static_web: FileCode2,
  script: Zap,
  portable_exe: Package,
}

// 四类软件形态的语义柔色图标：每类一种颜色，最多四种。
export function TypeIcon({ type, small = false }: { type: AppType | undefined; small?: boolean }) {
  const Icon = (type && TYPE_ICONS[type]) || Package
  return (
    <span className={'appIcon' + (small ? ' appIcon--small' : '')} data-type={type} aria-hidden="true">
      <Icon size={small ? 13 : 16} strokeWidth={1.6} />
    </span>
  )
}

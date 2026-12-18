// 全站去黑话：技术原码只出现在「详情」浮层，页面表面一律说人话。
const JARGON: [RegExp, string][] = [
  [/\bEADDRINUSE\b/gi, '端口被别的软件占用了'],
  [/\bENOSPC\b|\bEDQUOT\b|\bquota exceeded\b/gi, '空间不够了'],
  [/\bEACCES\b|\bEPERM\b/gi, '没有权限访问这个文件夹'],
  [/\bENOENT\b/gi, '找不到这个程序，可能被删掉了'],
  [/\bENOTDIR\b/gi, '这个位置不是文件夹'],
  [/\bEMFILE\b/gi, '打开的文件太多了'],
  [/\bETIMEDOUT\b/gi, '等待回应超时了'],
  [/\bmanifest\b/gi, '配置文件'],
  [/\bskillDir\b/gi, '技能安装位置'],
  [/\borphan processes?\b/gi, '没关干净的后台程序'],
  [/\bhealthz?\b|\bhealth check\b/gi, '运行情况'],
  [/\b409\b\s*Conflict/gi, '它现在的状态做不了这个操作'],
  [/\bappsDir\b/gi, '软件存放目录'],
  [/\bdesktopDir\b/gi, '快捷方式目录'],
  [/\bdataRoot\b/gi, '数据根目录'],
  [/\bdaemon\b/gi, '后台服务'],
  [/\bpids?\b/gi, '运行编号'],
  [/笼子/g, '软件文件夹'],
  [/应用/g, '软件'],
  // I/O 展示口径：后端采样的是进程读写，这里只换中文说法，字段名与采样逻辑不动。
  [/磁盘写入速率/g, '进程 I/O 写入速率'],
  [/采样写入速率/g, '采样进程 I/O 写入速率'],
  [/磁盘写入异常/g, '写入活动异常'],
  [/疯狂写盘/g, '写入活动异常'],
]

export function plainText(text: string | null | undefined) {
  let output = text ?? ''
  for (const [pattern, words] of JARGON) output = output.replace(pattern, words)
  return output
}

const CHECKUP_TITLES: Record<string, string> = {
  孤儿进程: '有后台程序没关干净',
  疑似偷跑: '一直在后台运行，你也许并不知道',
  磁盘写入异常: '写入活动异常',
  端口冲突: '端口被别的软件占用了',
  日志体积异常: '日志文件占的空间太大了',
  磁盘占用过大: '这个软件占的空间太大了',
  久未使用: '很久没有用了',
}

export function checkupTitle(title: string) {
  return CHECKUP_TITLES[title] ?? plainText(title)
}

const ACTION_LABELS: Record<string, string> = {
  'app.create': '新建软件',
  'app.update': '修改软件',
  'app.start': '启动',
  'app.stop': '停止',
  'app.run': '运行一次',
  'app.shortcut.create': '生成桌面快捷方式',
  'app.shortcut.delete': '移除桌面快捷方式',
  'app.uninstall': '卸载',
  'desktop.shortcut.create': '生成启动快捷方式',
  'skill.install': '安装装机技能',
  checkup: '一键体检',
  'config.update': '修改设置',
  'fs.pick': '选择目录',
  'fs.open': '打开目录',
  'policy.update': '修改 AI 权限',
  'approval.requested': '收到审批申请',
  'approval.approve': '同意申请',
  'approval.reject': '拒绝申请',
  'approval.timeout': '申请超时，自动拒绝',
  'custom_action.requested': 'AI 申请越界操作',
  'custom_action.executed': '执行越界操作',
  'custom_action.blocked': '拦截越界操作',
  'install.preflight': '安装前检查',
  'install.scaffold': '准备安装目录',
  'install.deps': '安装依赖',
  'install.finalize': '试跑验收',
  'install.rollback': '回滚安装',
  list_apps: '查看软件列表',
  get_app_detail: '查看软件情况',
  get_app_logs: '查看运行日志',
  run_checkup: '一键体检',
  preflight_install: '安装前检查',
  scaffold_app: '准备安装目录',
  finalize_install: '试跑验收',
  control_app: '启停软件',
  uninstall_app: '卸载软件',
  get_policy: '查看 AI 权限',
  request_custom_action: '申请越界操作',
}

// 已知动作给人话；未知动作也不把原码摆到表面，原码留在展开的明细里。
export function actionLabel(action: string) {
  return ACTION_LABELS[action] ?? '其他操作'
}

export function relativeTime(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return '还没有检查过'
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000))
  if (minutes < 1) return '刚刚检查过'
  if (minutes < 60) return `${minutes} 分钟前检查`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前检查`
  return `${Math.floor(hours / 24)} 天前检查`
}

// 「运行一次」的结果：说清楚有没有正常完成，退出码只在有异常时顺带说明。
export function runResultText(
  name: string,
  result: { exitCode: number | null; error: string | null; timedOut: boolean },
) {
  if (result.timedOut) return `「${name}」运行时间太长，已自动停止`
  if (result.error) return `「${name}」没能运行：${plainText(result.error)}`
  if (result.exitCode === 0) return `「${name}」运行完成`
  return `「${name}」运行结束了，但没有正常完成`
}

export function daemonStateText(health: { pid: number; node: string; uptimeSec: number } | null) {
  if (!health) return '还没连上后台服务'
  const minutes = Math.max(1, Math.round(health.uptimeSec / 60))
  return `后台服务已运行 ${minutes >= 60 ? Math.round(minutes / 60) + ' 小时' : minutes + ' 分钟'}`
}

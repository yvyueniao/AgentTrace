import path from 'node:path'
import { AppError } from './errors.mjs'
import { isInside } from './fsx.mjs'

// 图标白名单与校验：内置 72 个图标 + 8 套渐变底座（或 #RRGGBB 自定义底色）；自定义图标只接受 4 种格式且上限 512KB。
export const BUILTIN_ICON_NAMES = Object.freeze([
  'notebook',
  'book',
  'pen',
  'chart',
  'sync',
  'search',
  'translate',
  'graduation',
  'microscope',
  'calculator',
  'image',
  'sheet',
  'terminal',
  'globe',
  'bot',
  'sparkles',
  'brain',
  'code',
  'database',
  'file-text',
  'folder',
  'music',
  'video',
  'camera',
  'clock',
  'calendar',
  'wrench',
  'rocket',
  'cpu',
  'server',
  'cloud',
  'wifi',
  'shield',
  'lock',
  'key',
  'bug',
  'flame',
  'compass',
  'map-pin',
  'lightbulb',
  'palette',
  'pen-tool',
  'layers',
  'scissors',
  'headphones',
  'mic',
  'film',
  'gamepad',
  'trophy',
  'heart',
  'star',
  'bookmark',
  'tag',
  'mail',
  'message',
  'bell',
  'link',
  'download',
  'archive',
  'clipboard',
  'check-square',
  'timer',
  'trending-up',
  'pie-chart',
  'receipt',
  'wallet',
  'briefcase',
  'leaf',
  'sun',
  'moon',
  'coffee',
  'flask',
])

export const ICON_BASES = Object.freeze(['blue', 'teal', 'orange', 'purple', 'emerald', 'rose', 'indigo', 'slate'])
export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

export function isValidIconBase(value) {
  return typeof value === 'string' && (ICON_BASES.includes(value) || HEX_COLOR_PATTERN.test(value))
}

export const ICON_EXTENSIONS = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
})

export const MAX_ICON_BYTES = 512 * 1024

const ICON_FILE = /^icon\.(png|jpg|svg|ico)$/
const MIME_TO_EXT = Object.freeze({
  ...Object.fromEntries(Object.entries(ICON_EXTENSIONS).map(([ext, mime]) => [mime, ext])),
  'image/vnd.microsoft.icon': 'ico',
})
export const SUPPORTED_ICON_MIMES = Object.freeze(Object.keys(MIME_TO_EXT))

export function validateIconSpec(input) {
  if (input === null || input === undefined) return null
  if (typeof input !== 'object' || Array.isArray(input)) throw new AppError('INVALID_ICON', '图标格式不正确', 400)
  if (input.kind === 'builtin') {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    const base = typeof input.base === 'string' ? input.base.trim() : ''
    if (!BUILTIN_ICON_NAMES.includes(name)) {
      throw new AppError('INVALID_ICON', `内置图标只能是：${BUILTIN_ICON_NAMES.join(' / ')}`, 400)
    }
    if (!isValidIconBase(base)) {
      throw new AppError(
        'INVALID_ICON',
        `图标底座只能是预设色（${ICON_BASES.join(' / ')}）或 #RRGGBB 十六进制色值`,
        400,
      )
    }
    const normalizedBase = HEX_COLOR_PATTERN.test(base) ? base.toLowerCase() : base
    return { kind: 'builtin', name, base: normalizedBase }
  }
  if (input.kind === 'custom') {
    const file = typeof input.file === 'string' ? input.file.trim() : ''
    const match = ICON_FILE.exec(file)
    if (!match) {
      throw new AppError('INVALID_ICON', '自定义图标文件名只能是 icon.png / icon.jpg / icon.svg / icon.ico', 400)
    }
    const bytes = Number(input.bytes)
    return {
      kind: 'custom',
      file,
      bytes: Number.isFinite(bytes) && bytes >= 0 ? Math.trunc(bytes) : 0,
      mime: ICON_EXTENSIONS[match[1]],
    }
  }
  throw new AppError('INVALID_ICON', '图标类型只能是内置图标或自定义图标', 400)
}

function normalizeContentType(value) {
  return String(value ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase()
}

// 按声明的 Content-Type 核对真实文件头；扩展名与实际内容不符一律拒收。
export function sniffIcon(buffer, contentType) {
  if (!Buffer.isBuffer(buffer)) throw new AppError('ICON_FORMAT_UNSUPPORTED', '图标内容格式不正确', 415)
  const mime = normalizeContentType(contentType)
  const ext = MIME_TO_EXT[mime]
  if (!ext) throw new AppError('ICON_FORMAT_UNSUPPORTED', '只支持 PNG、JPG、SVG、ICO 四种图标格式', 415)
  if (ext === 'svg') {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '')
    if (!/<svg[\s>]/i.test(text)) throw new AppError('ICON_FORMAT_UNSUPPORTED', '文件内容与声明的 SVG 格式不符', 415)
    return { ext, mime, text }
  }
  const matched =
    ext === 'png'
      ? buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
      : ext === 'jpg'
        ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
        : buffer.length >= 4 && buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00
  if (!matched) throw new AppError('ICON_FORMAT_UNSUPPORTED', '文件内容与声明的图标格式不符', 415)
  return { ext, mime }
}

const UNSAFE_SVG_PATTERNS = [
  /<script/i,
  /javascript:/i,
  /\bon[a-z]+\s*=/i,
  /<foreignobject/i,
  /href\s*=\s*["']?\s*(https?:)?\/\//i,
  /url\(\s*["']?https?:/i,
]

export function assertSafeSvg(text) {
  const value = String(text ?? '')
  for (const pattern of UNSAFE_SVG_PATTERNS) {
    if (pattern.test(value)) {
      throw new AppError('ICON_UNSAFE_SVG', 'SVG 图标包含脚本、事件属性或外部资源引用，已拒绝', 400)
    }
  }
}

// 固定文件名 + 目录归属复核，防路径穿越。
export function iconFileFor(dir, file) {
  const name = typeof file === 'string' ? file.trim() : ''
  if (!ICON_FILE.test(name)) throw new AppError('ICON_NOT_FOUND', '图标文件不存在', 404)
  const base = path.resolve(dir)
  const abs = path.resolve(base, name)
  if (!isInside(base, abs) || path.dirname(abs) !== base) throw new AppError('ICON_NOT_FOUND', '图标文件不存在', 404)
  return abs
}

export function iconMimeFor(file) {
  const match = ICON_FILE.exec(typeof file === 'string' ? file.trim() : '')
  return match ? ICON_EXTENSIONS[match[1]] : null
}

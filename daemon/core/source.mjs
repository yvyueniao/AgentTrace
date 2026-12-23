import fs from 'node:fs'
import path from 'node:path'
import { AppError } from './errors.mjs'

export const SCAN_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.venv',
  '__pycache__',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
])

// 复制阶段保留 dist/、build/ 等已构建静态产物，只跳过依赖缓存与版本库。
export const COPY_SKIP_DIRS = new Set(['node_modules', '.git', '.venv', '__pycache__'])

export const WRAPPER_ENTRIES = new Set(['__MACOSX', '.DS_Store', 'Thumbs.db', 'desktop.ini'])

export const IGNORABLE_OUTER_FILES = new Set([
  'README.md',
  'readme.md',
  'README.txt',
  'LICENSE',
  'LICENSE.txt',
  '.gitignore',
  '说明.txt',
  '使用说明.txt',
])

export const UNSUPPORTED_ARCHIVE_EXTS = new Set(['.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.xz'])

const CODE_OR_MANIFEST_NAMES = new Set(['package.json', 'requirements.txt', 'pyproject.toml', 'index.html'])
const CODE_OR_ENTRY_EXTS = new Set(['.py', '.js', '.mjs', '.cjs', '.ps1', '.exe'])

export function isAllowedGitUrl(url) {
  if (/^https?:\/\//i.test(url)) return true
  if (/^git@[^:]+:/i.test(url)) return true
  if (/^[a-z]:[\\/]/i.test(url)) return true
  if (url.startsWith('/') || url.startsWith('\\') || url.startsWith('./') || url.startsWith('../')) return true
  if (url.includes('://') || url.includes('::')) return false
  if (url.startsWith('-')) return false
  return true
}

export function normalizeSource(source) {
  if (!source || typeof source !== 'object') {
    throw new AppError('INVALID_SOURCE', 'source 必须是 { kind, path | url }', 400)
  }
  const kind = source.kind
  if (!['local', 'zip', 'git'].includes(kind)) {
    throw new AppError('INVALID_SOURCE', 'source.kind 只能是 local / zip / git', 400)
  }
  if (kind === 'git') {
    if (typeof source.url !== 'string' || source.url.trim() === '') {
      throw new AppError('INVALID_SOURCE', 'git 来源必须给 url', 400)
    }
    const url = source.url.trim()
    if (!isAllowedGitUrl(url)) {
      throw new AppError('INVALID_SOURCE', 'git 来源只允许 https://、http://、git@ 或本地仓库路径，已拒绝非常规协议', 400)
    }
    return { kind, url, ref: typeof source.ref === 'string' ? source.ref.trim() : null }
  }
  if (typeof source.path !== 'string' || source.path.trim() === '') {
    throw new AppError('INVALID_SOURCE', `${kind} 来源必须给 path`, 400)
  }
  const resolved = path.resolve(source.path.trim())
  if (!fs.existsSync(resolved)) {
    throw new AppError('SOURCE_NOT_FOUND', `来源路径不存在：${resolved}`, 404)
  }
  if (kind === 'local') {
    const ext = path.extname(resolved).toLowerCase()
    if (ext === '.zip') {
      throw new AppError(
        'SOURCE_KIND_MISMATCH',
        '这是一个 .zip 压缩包，请把 source 改成 { kind: "zip", path: "..." } 再交给 AgentTrace',
        400,
      )
    }
  }
  if (kind === 'zip') {
    const ext = path.extname(resolved).toLowerCase()
    if (ext !== '.zip') {
      throw new AppError(
        'UNSUPPORTED_ARCHIVE',
        `暂只支持 .zip 压缩包；检测到 ${ext || '未知格式'}，请先解压为文件夹再交给 AgentTrace`,
        400,
      )
    }
  }
  return { kind, path: resolved }
}

function hasOuterCodeOrManifest(files) {
  return files.some((entry) => {
    const lower = entry.name.toLowerCase()
    if (CODE_OR_MANIFEST_NAMES.has(lower)) return true
    const ext = path.extname(lower)
    return CODE_OR_ENTRY_EXTS.has(ext)
  })
}

// 穿透压缩包常见单层包装目录（允许外层附带 __MACOSX / .DS_Store / README 等说明文件）。
export function resolveContentRoot(dir, maxDepth = 3) {
  if (!dir || maxDepth <= 0) return dir
  let stat
  try {
    stat = fs.statSync(dir)
  } catch {
    return dir
  }
  if (!stat.isDirectory()) return dir

  let current = dir
  for (let depth = 0; depth < maxDepth; depth += 1) {
    let entries
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      return current
    }
    const visible = entries.filter((entry) => !COPY_SKIP_DIRS.has(entry.name) && !WRAPPER_ENTRIES.has(entry.name))
    const dirs = visible.filter((entry) => entry.isDirectory())
    const files = visible.filter((entry) => entry.isFile())

    if (
      dirs.length === 1 &&
      ['dist', 'build', 'out'].includes(dirs[0].name.toLowerCase()) &&
      fs.existsSync(path.join(current, dirs[0].name, 'index.html'))
    ) {
      break
    }

    if (dirs.length === 1 && files.length === 0) {
      current = path.join(current, dirs[0].name)
      continue
    }
    if (
      dirs.length === 1 &&
      files.length > 0 &&
      !hasOuterCodeOrManifest(files) &&
      files.every((entry) => IGNORABLE_OUTER_FILES.has(entry.name) || IGNORABLE_OUTER_FILES.has(entry.name.toLowerCase()))
    ) {
      current = path.join(current, dirs[0].name)
      continue
    }
    break
  }
  return current
}

export function detectPrebuiltStaticDir(root) {
  if (!root) return null
  for (const dir of ['dist', 'build', 'out']) {
    const indexPath = path.join(root, dir, 'index.html')
    try {
      if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
        return { dir, index: 'index.html', indexPath }
      }
    } catch {
      /* ignore */
    }
  }
  return null
}

// npm start 若指向 Vite 这类不读取 PORT 环境变量的开发服务器，必须显式补 --port ${PORT}。
export function npmStartArgsFor(scriptText) {
  const script = typeof scriptText === 'string' ? scriptText : ''
  if (/\bvite\b/i.test(script) && !/\bbuild\b/i.test(script) && !/--port\b/i.test(script)) {
    return ['start', '--', '--port', '${PORT}']
  }
  return ['start']
}

// 兼容 Windows PowerShell 默认生成的 UTF-16 LE / UTF-8 BOM 文本（常见于 pip freeze > requirements.txt）。
export function readTextSmart(filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: buf.subarray(2).toString('utf16le'), encoding: 'utf16le' }
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2))
    for (let i = 0; i + 1 < body.length; i += 2) {
      const tmp = body[i]
      body[i] = body[i + 1]
      body[i + 1] = tmp
    }
    return { text: body.toString('utf16le'), encoding: 'utf16be' }
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.subarray(3).toString('utf8'), encoding: 'utf8-bom' }
  }
  const sampleLen = Math.min(buf.length, 64)
  if (sampleLen > 0) {
    let nulls = 0
    for (let i = 0; i < sampleLen; i += 1) {
      if (buf[i] === 0x00) nulls += 1
    }
    if (nulls / sampleLen > 0.2) {
      return { text: buf.toString('utf16le'), encoding: 'utf16le' }
    }
  }
  return { text: buf.toString('utf8'), encoding: 'utf8' }
}

// 仅在笼子副本内自动转码为纯 UTF-8，确保 pip install 不因 UTF-16 BOM 报错。
export function sanitizeRequirementsFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { rewritten: false, fromEncoding: null }
  }
  const { text, encoding } = readTextSmart(filePath)
  if (encoding !== 'utf8') {
    fs.writeFileSync(filePath, text, 'utf8')
    return { rewritten: true, fromEncoding: encoding }
  }
  return { rewritten: false, fromEncoding: 'utf8' }
}

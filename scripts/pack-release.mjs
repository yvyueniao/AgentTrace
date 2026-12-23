#!/usr/bin/env node
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST_INDEX = path.join(ROOT_DIR, 'web', 'dist', 'index.html')
const RELEASE_DIR = path.join(ROOT_DIR, 'release')
const CACHE_DIR = path.join(ROOT_DIR, '.cache', 'node-runtime')
const DEFAULT_NODE_VERSION = '22.20.0'
const DEFAULT_NODE_ARCH = 'x64'

const INCLUDE = [
  'daemon/core',
  'daemon/scripts',
  'daemon/cli.mjs',
  'daemon/http-server.mjs',
  'mcp/server.mjs',
  'skill/agenttrace-install',
  'web/dist',
  'scripts/setup.mjs',
  'scripts/install-node.ps1',
  '一键安装并启动.cmd',
  'package.json',
  'README.md',
]

function parseArgs(argv) {
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true
    } else {
      flags[key] = next
      index += 1
    }
  }
  return flags
}

function scanFiles(dir, hits = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) scanFiles(full, hits)
    else hits.push(full)
  }
  return hits
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex').toLowerCase()
}

function parseExpectedSha256(shasumsText, fileName) {
  for (const line of String(shasumsText).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split(/\s+/)
    if (parts.length >= 2 && parts[1] === fileName) {
      return parts[0].toLowerCase()
    }
  }
  return null
}

async function fetchToFile(url, destFile, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} (${url})`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  fs.mkdirSync(path.dirname(destFile), { recursive: true })
  fs.writeFileSync(destFile, buffer)
  return buffer
}

async function runPowerShellEncoded(script, timeoutMs = 180000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: timeoutMs },
  )
}

async function ensurePortableNodeZip({ version, arch, localZip }) {
  const zipName = `node-v${version}-win-${arch}.zip`
  if (localZip) {
    const resolved = path.resolve(localZip)
    if (!fs.existsSync(resolved)) {
      throw new Error(`指定的本地 Node 压缩包不存在：${resolved}`)
    }
    return { zipPath: resolved, zipName, sha256: sha256File(resolved), fromCache: true }
  }

  const versionCacheDir = path.join(CACHE_DIR, `v${version}`)
  const cachedZip = path.join(versionCacheDir, zipName)
  const cachedSha = path.join(versionCacheDir, 'SHASUMS256.txt')

  if (fs.existsSync(cachedZip) && fs.existsSync(cachedSha)) {
    const expected = parseExpectedSha256(fs.readFileSync(cachedSha, 'utf8'), zipName)
    const actual = sha256File(cachedZip)
    if (expected && actual === expected) {
      console.log(`命中本地便携版 Node 缓存：${cachedZip} (SHA-256 校验通过)`)
      return { zipPath: cachedZip, zipName, sha256: actual, fromCache: true }
    }
    console.log('本地 Node 缓存校验未通过，准备重新下载…')
  }

  const mirrors = [
    `https://registry.npmmirror.com/-/binary/node/v${version}/`,
    `https://nodejs.org/dist/v${version}/`,
  ]

  fs.mkdirSync(versionCacheDir, { recursive: true })
  const tempZip = `${cachedZip}.tmp`
  const tempSha = `${cachedSha}.tmp`
  let lastError = null

  for (const baseUrl of mirrors) {
    try {
      console.log(`正在下载便携版 Node.js v${version} (${arch})：${baseUrl}`)
      const shaBuf = await fetchToFile(`${baseUrl}SHASUMS256.txt`, tempSha, 30000)
      const expected = parseExpectedSha256(shaBuf.toString('utf8'), zipName)
      if (!expected) {
        throw new Error(`SHASUMS256.txt 中未找到 ${zipName}`)
      }
      await fetchToFile(`${baseUrl}${zipName}`, tempZip, 180000)
      const actual = sha256File(tempZip)
      if (actual !== expected) {
        throw new Error(`SHA-256 校验失败（预期 ${expected}，实际 ${actual}）`)
      }
      fs.renameSync(tempSha, cachedSha)
      fs.renameSync(tempZip, cachedZip)
      console.log(`便携版 Node.js 下载并校验完成：${actual}`)
      return { zipPath: cachedZip, zipName, sha256: actual, fromCache: false }
    } catch (error) {
      lastError = error
      fs.rmSync(tempZip, { force: true })
      fs.rmSync(tempSha, { force: true })
      console.log(`镜像源失败，切换下一个源：${error.message}`)
    }
  }

  throw new Error(`无法下载便携版 Node.js v${version}：${lastError?.message ?? '未知错误'}`)
}

async function extractPortableNode(zipPath, version, arch, destDir) {
  const extractTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'agenttrace-node-ext-'))
  try {
    const psZip = zipPath.replace(/'/g, "''")
    const psDest = extractTemp.replace(/'/g, "''")
    await runPowerShellEncoded(
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${psZip}', '${psDest}')`,
      180000,
    )
    const expectedInner = path.join(extractTemp, `node-v${version}-win-${arch}`)
    let sourceDir = expectedInner
    if (!fs.existsSync(path.join(sourceDir, 'node.exe'))) {
      const entries = fs.readdirSync(extractTemp, { withFileTypes: true })
      const candidate = entries.find((e) => e.isDirectory() && fs.existsSync(path.join(extractTemp, e.name, 'node.exe')))
      if (!candidate) throw new Error('解压后的 Node 压缩包中未找到 node.exe')
      sourceDir = path.join(extractTemp, candidate.name)
    }
    if (!fs.existsSync(path.join(sourceDir, 'npm.cmd'))) {
      throw new Error('解压后的 Node 目录缺少 npm.cmd')
    }
    fs.mkdirSync(path.dirname(destDir), { recursive: true })
    fs.cpSync(sourceDir, destDir, { recursive: true })
  } finally {
    fs.rmSync(extractTemp, { recursive: true, force: true })
  }
}

async function buildPackage({ withNode, nodeInfo, nodeVersion, nodeArch }) {
  const outName = withNode ? 'AgentTrace-win-standalone.zip' : 'AgentTrace-win.zip'
  const outZip = path.join(RELEASE_DIR, outName)
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'agenttrace-pack-'))

  try {
    for (const rel of INCLUDE) {
      const src = path.join(ROOT_DIR, rel)
      const dst = path.join(stage, rel)
      if (!fs.existsSync(src)) {
        throw new Error(`缺少打包必需文件：${rel}`)
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true })
      fs.cpSync(src, dst, { recursive: true })
    }

    if (withNode) {
      await extractPortableNode(nodeInfo.zipPath, nodeVersion, nodeArch, path.join(stage, 'runtime', 'node'))
    }

    const files = scanFiles(stage)
    const bad = []
    let totalBytes = 0
    const user = os.userInfo().username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const leakPattern = new RegExp(`C:\\\\Users\\\\${user}|\\/Users\\/${user}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}`)

    for (const file of files) {
      const rel = path.relative(stage, file).replace(/\\/g, '/')
      totalBytes += fs.statSync(file).size
      const inBundledNode = withNode && rel.startsWith('runtime/node/')
      if (inBundledNode) continue

      if (rel.includes('node_modules/') || rel.endsWith('.map')) {
        bad.push(`禁止包含：${rel}`)
      }
      if (/\.cmd$/i.test(file)) {
        const raw = fs.readFileSync(file)
        for (let i = 0; i < raw.length; i += 1) {
          if (raw[i] >= 0x80) {
            bad.push(`.cmd 文件包含非 ASCII 字节（易在中文 Windows 乱码）：${rel}`)
            break
          }
          if (raw[i] === 0x0a && (i === 0 || raw[i - 1] !== 0x0d)) {
            bad.push(`.cmd 文件包含裸 LF 换行（必须严格 CRLF）：${rel}`)
            break
          }
        }
      }
      if (/\.(js|mjs|css|html|json|md|cmd|ps1|vbs)$/i.test(file)) {
        const text = fs.readFileSync(file, 'utf8')
        if (leakPattern.test(text)) {
          bad.push(`疑似包含本机用户名或密钥：${rel}`)
        }
      }
    }

    if (bad.length > 0) {
      throw new Error(`打包安全巡检未通过：\n${bad.join('\n')}`)
    }

    fs.mkdirSync(RELEASE_DIR, { recursive: true })
    if (fs.existsSync(outZip)) fs.rmSync(outZip, { force: true })

    if (process.platform !== 'win32') {
      throw new Error('当前打包脚本使用 .NET ZipFile，请在 Windows 上运行')
    }

    const psStage = stage.replace(/'/g, "''")
    const psOut = outZip.replace(/'/g, "''")
    await runPowerShellEncoded(
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${psStage}', '${psOut}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
      180000,
    )

    const zipBytes = fs.statSync(outZip).size
    const zipMB = (zipBytes / (1024 * 1024)).toFixed(2)
    const rawMB = (totalBytes / (1024 * 1024)).toFixed(2)
    const zipSha = sha256File(outZip).toUpperCase()
    const modeLabel = withNode ? `离线一体版（内置 Node.js v${nodeVersion} ${nodeArch}）` : '轻量自动版（零 node_modules）'
    console.log(`打包完成 [${modeLabel}]：${outZip}`)
    console.log(`  包含文件：${files.length} 个 | 解压体积：${rawMB} MB | 压缩包：${zipMB} MB`)
    console.log(`  SHA-256 ：${zipSha}`)
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}

async function main() {
  if (!fs.existsSync(DIST_INDEX)) {
    throw new Error('找不到 web/dist/index.html，请先运行 npm run web:build')
  }

  const flags = parseArgs(process.argv.slice(2))
  const both = Boolean(flags.both)
  const withNodeOnly = Boolean(flags['with-node'])
  const nodeVersion = typeof flags['node-version'] === 'string' ? flags['node-version'] : DEFAULT_NODE_VERSION
  const nodeArch = typeof flags.arch === 'string' ? flags.arch : DEFAULT_NODE_ARCH
  const localZip = typeof flags['node-zip'] === 'string' ? flags['node-zip'] : ''

  const needStandalone = both || withNodeOnly
  const needLite = both || !withNodeOnly

  let nodeInfo = null
  if (needStandalone) {
    nodeInfo = await ensurePortableNodeZip({ version: nodeVersion, arch: nodeArch, localZip })
  }

  if (needLite) {
    await buildPackage({ withNode: false, nodeInfo: null, nodeVersion, nodeArch })
  }
  if (needStandalone) {
    await buildPackage({ withNode: true, nodeInfo, nodeVersion, nodeArch })
  }
}

main().catch((error) => {
  console.error(`[打包失败] ${error.message}`)
  process.exit(1)
})

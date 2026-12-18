#!/usr/bin/env node
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST_INDEX = path.join(ROOT_DIR, 'web', 'dist', 'index.html')
const RELEASE_DIR = path.join(ROOT_DIR, 'release')
const OUT_ZIP = path.join(RELEASE_DIR, 'AgentTrace-win.zip')

const INCLUDE = [
  'daemon/core',
  'daemon/scripts',
  'daemon/cli.mjs',
  'daemon/http-server.mjs',
  'mcp/server.mjs',
  'skill/agenttrace-install/SKILL.md',
  'web/dist',
  'scripts/setup.mjs',
  'scripts/install-node.ps1',
  '一键安装并启动.cmd',
  'package.json',
  'README.md',
]

function scanFiles(dir, hits = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) scanFiles(full, hits)
    else hits.push(full)
  }
  return hits
}

async function main() {
  if (!fs.existsSync(DIST_INDEX)) {
    throw new Error('找不到 web/dist/index.html，请先运行 npm run web:build')
  }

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

    const files = scanFiles(stage)
    const bad = []
    let totalBytes = 0
    const user = os.userInfo().username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const leakPattern = new RegExp(`C:\\\\Users\\\\${user}|\\/Users\\/${user}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}`)
    for (const file of files) {
      const rel = path.relative(stage, file).replace(/\\/g, '/')
      totalBytes += fs.statSync(file).size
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
      if (/\.(js|mjs|css|html|json|md|cmd|ps1)$/i.test(file)) {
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
    if (fs.existsSync(OUT_ZIP)) fs.rmSync(OUT_ZIP, { force: true })

    if (process.platform !== 'win32') {
      throw new Error('当前打包脚本使用 PowerShell Compress-Archive，请在 Windows 上运行')
    }
    const script = `Compress-Archive -Path '${stage.replace(/'/g, "''")}\\*' -DestinationPath '${OUT_ZIP.replace(/'/g, "''")}' -Force`
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 60000 },
    )

    const zipMB = (fs.statSync(OUT_ZIP).size / (1024 * 1024)).toFixed(2)
    const rawMB = (totalBytes / (1024 * 1024)).toFixed(2)
    console.log(`打包完成：${OUT_ZIP}`)
    console.log(`包含文件：${files.length} 个（解压体积 ${rawMB} MB，压缩包 ${zipMB} MB，零 node_modules）`)
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(`[打包失败] ${error.message}`)
  process.exit(1)
})

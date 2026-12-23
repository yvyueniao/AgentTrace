import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AppError } from './errors.mjs'
import { writeTextAtomic } from './fsx.mjs'

// 固定白名单：只允许写入已知 AI 客户端的 MCP 配置文件，不接受任意路径。
export const MCP_TARGETS = Object.freeze([
  {
    id: 'trae-cn',
    label: 'TRAE（国内版）',
    format: 'json',
    configPath: ({ appDataDir }) => path.join(appDataDir, 'Trae CN', 'User', 'mcp.json'),
    detectPaths: ({ appDataDir, homeDir }) => [
      path.join(appDataDir, 'Trae CN'),
      path.join(homeDir, '.trae-cn'),
    ],
  },
  {
    id: 'trae',
    label: 'TRAE（国际版）',
    format: 'json',
    configPath: ({ appDataDir }) => path.join(appDataDir, 'Trae', 'User', 'mcp.json'),
    detectPaths: ({ appDataDir, homeDir }) => [
      path.join(appDataDir, 'Trae'),
      path.join(homeDir, '.trae'),
    ],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    format: 'json',
    configPath: ({ homeDir }) => path.join(homeDir, '.cursor', 'mcp.json'),
    detectPaths: ({ homeDir }) => [path.join(homeDir, '.cursor')],
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    format: 'json',
    configPath: ({ appDataDir }) => path.join(appDataDir, 'Claude', 'claude_desktop_config.json'),
    detectPaths: ({ appDataDir }) => [path.join(appDataDir, 'Claude')],
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    format: 'json',
    configPath: ({ homeDir }) => path.join(homeDir, '.claude.json'),
    detectPaths: ({ homeDir }) => [path.join(homeDir, '.claude'), path.join(homeDir, '.claude.json')],
  },
  {
    id: 'codex',
    label: 'Codex',
    format: 'toml',
    configPath: ({ homeDir }) => path.join(homeDir, '.codex', 'config.toml'),
    detectPaths: ({ homeDir }) => [path.join(homeDir, '.codex')],
  },
])

export function resolveMcpDirs(env = process.env) {
  const homeCustom = env.AGENTTRACE_MCP_HOME?.trim()
  const homeDir = homeCustom ? path.resolve(homeCustom) : os.homedir()
  const appDataCustom = env.AGENTTRACE_MCP_APPDATA?.trim()
  const appDataDir = appDataCustom
    ? path.resolve(appDataCustom)
    : env.APPDATA?.trim()
      ? path.resolve(env.APPDATA.trim())
      : path.join(homeDir, 'AppData', 'Roaming')
  return { homeDir, appDataDir }
}

export function buildAgentTraceEntry({ nodePath, serverPath, port }) {
  return {
    command: nodePath,
    args: [serverPath],
    env: { AGENTTRACE_PORT: String(port) },
  }
}

function readTextIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function backupExistingFile(file) {
  if (!fs.existsSync(file)) return null
  const backupFile = `${file}.agenttrace.bak`
  fs.copyFileSync(file, backupFile)
  return backupFile
}

function parseJsonObject(raw, label, configFile) {
  const clean = String(raw).replace(/^\uFEFF/, '').trim()
  if (clean === '') return {}
  let parsed
  try {
    parsed = JSON.parse(clean)
  } catch (error) {
    throw new AppError(
      'MCP_CONFIG_PARSE_FAILED',
      `${label} 的配置文件不是合法 JSON，为避免覆盖原有配置已中止：${configFile}（${error.message}）`,
      422,
      { configFile },
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(
      'MCP_CONFIG_PARSE_FAILED',
      `${label} 的配置文件根节点不是 JSON 对象，已中止写入：${configFile}`,
      422,
      { configFile },
    )
  }
  return parsed
}

function jsonEntryMatches(existing, expected) {
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return false
  if (existing.command !== expected.command) return false
  const a = Array.isArray(existing.args) ? existing.args : []
  if (a.length !== expected.args.length || a.some((v, i) => v !== expected.args[i])) return false
  const env = existing.env && typeof existing.env === 'object' ? existing.env : {}
  return String(env.AGENTTRACE_PORT ?? '') === String(expected.env.AGENTTRACE_PORT)
}

function tomlString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function buildCodexTomlSection(entry) {
  return [
    '[mcp_servers.agenttrace]',
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map((item) => tomlString(item)).join(', ')}]`,
    `env = { AGENTTRACE_PORT = ${tomlString(entry.env.AGENTTRACE_PORT)} }`,
  ].join('\n')
}

function findTomlSectionRange(lines) {
  const headerRe = /^\s*\[mcp_servers\.agenttrace\]\s*(?:#.*)?$/
  const anyHeaderRe = /^\s*\[[^\]]+\]\s*(?:#.*)?$/
  let start = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (headerRe.test(lines[i])) {
      start = i
      break
    }
  }
  if (start === -1) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (anyHeaderRe.test(lines[i])) {
      end = i
      break
    }
  }
  return { start, end }
}

function inspectSingleTarget(target, dirs, entry) {
  const configFile = target.configPath(dirs)
  const detected = target.detectPaths(dirs).some((p) => fs.existsSync(p))
  const raw = readTextIfExists(configFile)
  let installed = false
  let upToDate = false
  let parseError = null

  if (raw !== null) {
    if (target.format === 'json') {
      try {
        const parsed = parseJsonObject(raw, target.label, configFile)
        const servers = parsed.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : null
        const current = servers?.agenttrace
        if (current !== undefined) {
          installed = true
          upToDate = jsonEntryMatches(current, entry)
        }
      } catch (error) {
        parseError = error.message
      }
    } else if (target.format === 'toml') {
      const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/)
      const range = findTomlSectionRange(lines)
      if (range) {
        installed = true
        const currentBlock = lines.slice(range.start, range.end).join('\n').trim()
        upToDate = currentBlock === buildCodexTomlSection(entry).trim()
      }
    }
  }

  return {
    id: target.id,
    label: target.label,
    format: target.format,
    detected,
    installed,
    upToDate,
    configFile,
    parseError,
  }
}

export function inspectMcpTargets({ nodePath, serverPath, port, env = process.env }) {
  const dirs = resolveMcpDirs(env)
  const entry = buildAgentTraceEntry({ nodePath, serverPath, port })
  const targets = MCP_TARGETS.map((target) => inspectSingleTarget(target, dirs, entry))
  return { entry, targets }
}

export function installMcpToTargets({ targetIds, nodePath, serverPath, port, env = process.env }) {
  const dirs = resolveMcpDirs(env)
  const entry = buildAgentTraceEntry({ nodePath, serverPath, port })
  const byId = new Map(MCP_TARGETS.map((item) => [item.id, item]))

  let selectedIds = []
  if (Array.isArray(targetIds)) {
    if (targetIds.length === 0) {
      throw new AppError('NO_MCP_TARGET_SELECTED', '请先选择至少一个要接入的 AI 助手', 400)
    }
    for (const raw of targetIds) {
      const id = String(raw ?? '').trim()
      if (!byId.has(id)) {
        throw new AppError('INVALID_MCP_TARGET', `不支持的 AI 助手目标：${id || '空'}`, 400)
      }
      if (!selectedIds.includes(id)) selectedIds.push(id)
    }
  } else {
    selectedIds = MCP_TARGETS.filter((t) => inspectSingleTarget(t, dirs, entry).detected).map((t) => t.id)
    if (selectedIds.length === 0) {
      throw new AppError('NO_MCP_TARGET_SELECTED', '未检测到已安装的 AI 助手，请先在列表里勾选目标或使用手动复制', 400)
    }
  }

  const installed = []
  for (const id of selectedIds) {
    const target = byId.get(id)
    const configFile = target.configPath(dirs)
    const raw = readTextIfExists(configFile)
    let backupFile = null

    if (target.format === 'json') {
      const root = raw === null ? {} : parseJsonObject(raw, target.label, configFile)
      if (root.mcpServers !== undefined && (!root.mcpServers || typeof root.mcpServers !== 'object' || Array.isArray(root.mcpServers))) {
        throw new AppError(
          'MCP_CONFIG_PARSE_FAILED',
          `${target.label} 配置文件里的 mcpServers 字段格式异常，已中止写入：${configFile}`,
          422,
          { configFile },
        )
      }
      backupFile = backupExistingFile(configFile)
      const next = {
        ...root,
        mcpServers: {
          ...(root.mcpServers ?? {}),
          agenttrace: entry,
        },
      }
      writeTextAtomic(configFile, JSON.stringify(next, null, 2) + '\n')
    } else if (target.format === 'toml') {
      const sectionText = buildCodexTomlSection(entry)
      backupFile = backupExistingFile(configFile)
      let nextContent
      if (raw === null || raw.replace(/^\uFEFF/, '').trim() === '') {
        nextContent = `${sectionText}\n`
      } else {
        const clean = raw.replace(/^\uFEFF/, '')
        const lines = clean.split(/\r?\n/)
        const range = findTomlSectionRange(lines)
        if (range) {
          const before = lines.slice(0, range.start)
          const after = lines.slice(range.end)
          const merged = [...before, sectionText, ...(after.length > 0 && after[0].trim() !== '' ? ['', ...after] : after)]
          nextContent = `${merged.join('\n').replace(/\n+$/, '')}\n`
        } else {
          nextContent = `${clean.replace(/\s+$/, '')}\n\n${sectionText}\n`
        }
      }
      writeTextAtomic(configFile, nextContent)
    }

    installed.push({
      id: target.id,
      label: target.label,
      format: target.format,
      configFile,
      backupFile,
    })
  }

  return {
    entry,
    installed,
    targets: inspectMcpTargets({ nodePath, serverPath, port, env }).targets,
  }
}

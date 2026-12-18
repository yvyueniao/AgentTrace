import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError } from './errors.mjs'

const CORE_DIR = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_SKILL_SOURCE = path.resolve(CORE_DIR, '..', '..', 'skill', 'agenttrace-install', 'SKILL.md')

// 固定白名单：只允许写入已知 AI 工具的技能目录，不接受任意路径。
export const SKILL_TARGETS = Object.freeze([
  { id: 'trae-cn', label: 'TRAE（国内版）', rootDir: '.trae-cn' },
  { id: 'trae', label: 'TRAE（国际版）', rootDir: '.trae' },
  { id: 'agents', label: '通用 Agent Skills', rootDir: '.agents' },
  { id: 'codex', label: 'Codex', rootDir: '.codex' },
  { id: 'claude', label: 'Claude Code', rootDir: '.claude' },
  { id: 'cursor', label: 'Cursor', rootDir: '.cursor' },
])

export function resolveHomeDir(env = process.env) {
  const custom = env.AGENTTRACE_SKILL_HOME?.trim()
  return custom ? path.resolve(custom) : os.homedir()
}

function readTextIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

export function inspectSkillTargets({ sourceFile = DEFAULT_SKILL_SOURCE, homeDir = resolveHomeDir() } = {}) {
  const sourceContent = readTextIfExists(sourceFile)
  const targets = SKILL_TARGETS.map((item) => {
    const toolRoot = path.join(homeDir, item.rootDir)
    const detected = fs.existsSync(toolRoot)
    const targetFile = path.join(toolRoot, 'skills', 'agenttrace-install', 'SKILL.md')
    const current = readTextIfExists(targetFile)
    const installed = current !== null
    const upToDate = installed && sourceContent !== null && current === sourceContent
    return {
      id: item.id,
      label: item.label,
      detected,
      installed,
      upToDate,
      targetFile,
    }
  })
  return { sourceFile, targets }
}

export function installSkillToTargets({ sourceFile = DEFAULT_SKILL_SOURCE, targetIds, homeDir = resolveHomeDir() } = {}) {
  if (!fs.existsSync(sourceFile)) {
    throw new AppError('SKILL_SOURCE_MISSING', '找不到内置装机技能文件 SKILL.md', 500)
  }
  const byId = new Map(SKILL_TARGETS.map((item) => [item.id, item]))
  let selectedIds = []
  if (Array.isArray(targetIds) && targetIds.length > 0) {
    for (const raw of targetIds) {
      const id = String(raw ?? '').trim()
      if (!byId.has(id)) {
        throw new AppError('INVALID_SKILL_TARGET', `不支持的技能安装目标：${id || '空'}`, 400)
      }
      if (!selectedIds.includes(id)) selectedIds.push(id)
    }
  } else {
    const snapshot = inspectSkillTargets({ sourceFile, homeDir })
    selectedIds = snapshot.targets.filter((item) => item.detected).map((item) => item.id)
    if (selectedIds.length === 0) selectedIds = ['agents']
  }

  const content = fs.readFileSync(sourceFile, 'utf8')
  const installed = []
  for (const id of selectedIds) {
    const item = byId.get(id)
    const targetFile = path.join(homeDir, item.rootDir, 'skills', 'agenttrace-install', 'SKILL.md')
    const previous = readTextIfExists(targetFile)
    fs.mkdirSync(path.dirname(targetFile), { recursive: true })
    fs.writeFileSync(targetFile, content, 'utf8')
    installed.push({
      id: item.id,
      label: item.label,
      targetFile,
      updated: previous !== content,
    })
  }
  return {
    sourceFile,
    installed,
    targets: inspectSkillTargets({ sourceFile, homeDir }).targets,
  }
}

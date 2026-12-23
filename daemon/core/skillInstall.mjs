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

const SKILL_IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db'])

function readTextIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function collectRelativeFiles(dir, baseDir = dir, out = []) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (SKILL_IGNORED_FILES.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectRelativeFiles(full, baseDir, out)
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).replace(/\\/g, '/'))
    }
  }
  return out.sort()
}

export function inspectSkillTargets({ sourceFile = DEFAULT_SKILL_SOURCE, homeDir = resolveHomeDir() } = {}) {
  const sourceDir = path.dirname(sourceFile)
  const sourceFiles = fs.existsSync(sourceFile) ? collectRelativeFiles(sourceDir) : []
  const sourceMap = new Map(sourceFiles.map((rel) => [rel, readTextIfExists(path.join(sourceDir, rel))]))
  const targets = SKILL_TARGETS.map((item) => {
    const toolRoot = path.join(homeDir, item.rootDir)
    const detected = fs.existsSync(toolRoot)
    const targetDir = path.join(toolRoot, 'skills', 'agenttrace-install')
    const targetFile = path.join(targetDir, 'SKILL.md')
    const installed = fs.existsSync(targetFile)
    const upToDate =
      installed &&
      sourceFiles.length > 0 &&
      sourceFiles.every((rel) => readTextIfExists(path.join(targetDir, rel)) === sourceMap.get(rel))
    return {
      id: item.id,
      label: item.label,
      detected,
      installed,
      upToDate,
      targetFile,
      fileCount: sourceFiles.length,
    }
  })
  return { sourceFile, targets }
}

export function installSkillToTargets({ sourceFile = DEFAULT_SKILL_SOURCE, targetIds, homeDir = resolveHomeDir() } = {}) {
  if (!fs.existsSync(sourceFile)) {
    throw new AppError('SKILL_SOURCE_MISSING', '找不到内置装机技能文件 SKILL.md', 500)
  }
  const sourceDir = path.dirname(sourceFile)
  const sourceFiles = collectRelativeFiles(sourceDir)
  const sourceSet = new Set(sourceFiles)
  const sourceContents = new Map(sourceFiles.map((rel) => [rel, fs.readFileSync(path.join(sourceDir, rel), 'utf8')]))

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

  const installed = []
  for (const id of selectedIds) {
    const item = byId.get(id)
    const targetDir = path.join(homeDir, item.rootDir, 'skills', 'agenttrace-install')
    const targetFile = path.join(targetDir, 'SKILL.md')
    let updated = false

    for (const rel of sourceFiles) {
      const dest = path.join(targetDir, rel)
      const nextContent = sourceContents.get(rel)
      const prevContent = readTextIfExists(dest)
      if (prevContent !== nextContent) {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, nextContent, 'utf8')
        updated = true
      }
    }

    // 清理目标 references/ 下已废弃的旧参考文档，保持与当前多文件 Skill 一致。
    const refsDir = path.join(targetDir, 'references')
    if (fs.existsSync(refsDir)) {
      for (const entry of fs.readdirSync(refsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue
        const rel = `references/${entry.name}`
        if (!sourceSet.has(rel)) {
          fs.rmSync(path.join(refsDir, entry.name), { force: true })
          updated = true
        }
      }
    }

    installed.push({
      id: item.id,
      label: item.label,
      targetFile,
      updated,
      files: sourceFiles,
    })
  }
  return {
    sourceFile,
    installed,
    targets: inspectSkillTargets({ sourceFile, homeDir }).targets,
  }
}

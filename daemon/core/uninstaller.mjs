import fs from 'node:fs'
import path from 'node:path'
import { AppError } from './errors.mjs'
import { isInside, pathSize } from './fsx.mjs'
import { removeShortcut } from './lifecycle.mjs'
import { psQuote, runPowerShell } from './powershell.mjs'
import { pathsOverlap } from './registry.mjs'
import { descendants, killTrees, matchCageProcesses, scanSystem } from './sysprobe.mjs'

// Deletion always goes through the Windows Recycle Bin so an uninstall can be undone.
export async function sendToRecycleBin(target) {
  const script = `
Add-Type -AssemblyName Microsoft.VisualBasic
$p = '${psQuote(target)}'
if (Test-Path -LiteralPath $p -PathType Container) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
} elseif (Test-Path -LiteralPath $p -PathType Leaf) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
} else {
  Write-Output 'MISSING'
}
`
  await runPowerShell(script, { timeoutMs: 120000 })
  return !fs.existsSync(target)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function backupData(ctx, app, cage) {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  let target = path.join(ctx.config.backupsDir, `${app.id}-${stamp}`)
  if (fs.existsSync(target)) target += `-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`
  fs.mkdirSync(target, { recursive: true })
  const entries = []
  const failures = []
  const copy = (source, label) => {
    if (!fs.existsSync(source)) return
    const destination = path.join(target, label)
    try {
      fs.cpSync(source, destination, { recursive: true, force: true })
      entries.push({ source, target: destination, bytes: pathSize(destination) })
    } catch (error) {
      failures.push({ source, error: error.message })
    }
  }
  copy(path.join(cage, 'data'), 'data')
  copy(path.join(cage, 'outputs'), 'outputs')
  for (const rel of [...(app.dataPaths ?? []), ...(app.outputPaths ?? [])]) {
    const abs = path.resolve(cage, rel)
    if (isInside(cage, abs)) copy(abs, path.join('declared', rel))
  }
  return {
    target,
    entries,
    failures,
    totalBytes: entries.reduce((sum, item) => sum + item.bytes, 0),
    ...(app.dataDir ? { customDataDir: { path: app.dataDir, copied: false, note: '数据仍在原目录，未改动' } } : {}),
  }
}

export async function uninstall(ctx, id, { keepData = false, deleteExternalPaths = [] } = {}) {
  const app = ctx.registry.get(id)
  const cage = ctx.registry.cageDir(id)
  const steps = []

  // Validate the request before anything is stopped or deleted: an illegal argument
  // must never leave the app half uninstalled.
  const declared = app.externalPaths ?? []
  const requested = Array.isArray(deleteExternalPaths) ? deleteExternalPaths : []
  const unknown = requested.filter((item) => !declared.includes(item))
  if (unknown.length > 0) {
    throw new AppError('INVALID_EXTERNAL_PATH', `以下路径未在说明书中登记：${unknown.join(', ')}`, 400, { declared })
  }
  const protectedDirs = [
    app.dataDir,
    ...ctx.registry.list().map((item) => item.dataDir),
  ].filter(Boolean)
  for (const target of requested) {
    for (const pDir of protectedDirs) {
      if (pathsOverlap(target, pDir)) {
        throw new AppError(
          'PROTECTED_DATA_DIR_CONFLICT',
          `外部路径与受保护的数据目录重叠，拒绝清理以防误删数据：${target}`,
          400,
          { target, protectedDir: pDir },
        )
      }
    }
  }

  // Step 1: stop every related process tree, including manually started instances.
  const scan = await scanSystem({ full: false })
  const entry = ctx.runtime.get(id) ?? {}
  const roots = new Set(matchCageProcesses(scan, cage).direct)
  if (entry.pid && scan.byPid.has(entry.pid)) {
    const proc = scan.byPid.get(entry.pid)
    if (!entry.processName || proc.name.toLowerCase() === String(entry.processName).toLowerCase()) roots.add(entry.pid)
  }
  const stoppedPids = descendants(scan, [...roots])
  const killed = roots.size > 0 ? await killTrees([...roots]) : []
  const handle = ctx.statics.get(id)
  if (handle) {
    await handle.close()
    ctx.statics.delete(id)
  }
  await sleep(400)
  const remaining = matchCageProcesses(await scanSystem({ full: false }), cage).all
  steps.push({ step: 'stop', stoppedPids, killed, staticClosed: Boolean(handle), remaining })
  if (remaining.length > 0) {
    throw new AppError('UNINSTALL_BLOCKED', `仍有 ${remaining.length} 个关联进程未退出，已中止卸载`, 409, { remaining })
  }

  // Step 2: optional backup of user data and outputs.
  let backup = null
  if (keepData) {
    backup = backupData(ctx, app, cage)
    steps.push({ step: 'backup', ...backup })
    // 只要有任何一项备份失败，就不能继续动原笼子：部分成功的备份也可能已丢文件。
    if (backup.failures.length > 0) {
      throw new AppError(
        'BACKUP_FAILED',
        `有 ${backup.failures.length} 项数据备份失败，已中止卸载并完整保留原笼子与用户数据，请处理后重试`,
        500,
        { failures: backup.failures, entries: backup.entries, backupTarget: backup.target, cage },
      )
    }
  } else {
    steps.push({ step: 'backup', skipped: true })
  }

  // 笼外自定义数据目录永不删除，也不复制进备份，只如实登记回执。
  if (app.dataDir) {
    const exists = fs.existsSync(app.dataDir)
    steps.push({
      step: 'customDataDir',
      path: app.dataDir,
      exists,
      bytes: exists ? pathSize(app.dataDir) : 0,
      kept: true,
      note: '你的数据位于该目录，默认完整保留不动',
    })
  }

  // Step 3: drop the managed desktop shortcut, then move the whole cage to the Recycle Bin.
  const shortcut = removeShortcut(ctx.config, app)
  steps.push({ step: 'shortcut', ...shortcut })
  const recycled = await sendToRecycleBin(cage)
  steps.push({ step: 'recycle', cage, recycled })
  if (!recycled) throw new AppError('RECYCLE_FAILED', '笼子移入回收站失败，请手动处理', 500, { cage })

  // External paths are never touched unless the user explicitly ticked them.
  const externalPaths = []
  for (const target of declared) {
    const exists = fs.existsSync(target)
    const bytes = exists ? pathSize(target) : 0
    if (requested.includes(target) && exists) {
      const removed = await sendToRecycleBin(target)
      externalPaths.push({ path: target, exists, bytes, requested: true, removed })
    } else {
      externalPaths.push({ path: target, exists, bytes, requested: false, removed: false })
    }
  }
  steps.push({ step: 'externalPaths', items: externalPaths })

  ctx.runtime.remove(id)
  ctx.logs.drop(id)
  return { id, name: app.name, ok: true, keepData, backup, steps, externalPaths, cage, recycled: true }
}

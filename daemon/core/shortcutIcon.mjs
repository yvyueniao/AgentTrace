import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { HEX_COLOR_PATTERN, iconFileFor } from './appIcons.mjs'

const execFileAsync = promisify(execFile)

const BASE_PALETTE = Object.freeze({
  blue: ['#3B82F6', '#1D4ED8'],
  teal: ['#14B8A6', '#0F766E'],
  orange: ['#FB923C', '#EA580C'],
  purple: ['#A855F7', '#7E22CE'],
  emerald: ['#34D399', '#059669'],
  rose: ['#FB7185', '#E11D48'],
  indigo: ['#6366F1', '#4338CA'],
  slate: ['#64748B', '#334155'],
})

function hexGradientPair(value) {
  if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value)) return null
  const hex = value.slice(1)
  const r = Math.min(255, Math.max(0, Math.round(parseInt(hex.slice(0, 2), 16) * 0.72)))
  const g = Math.min(255, Math.max(0, Math.round(parseInt(hex.slice(2, 4), 16) * 0.72)))
  const b = Math.min(255, Math.max(0, Math.round(parseInt(hex.slice(4, 6), 16) * 0.72)))
  const darker = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0').toUpperCase()).join('')}`
  return [value.toUpperCase(), darker]
}

const TYPE_DEFAULT_BASE = Object.freeze({
  web_service: 'blue',
  static_web: 'teal',
  script: 'orange',
  portable_exe: 'purple',
})

function pickBadgeText(name) {
  const clean = String(name ?? '')
    .trim()
    .replace(/^[^A-Za-z0-9\u4e00-\u9fff]+/, '')
  if (!clean) return 'AT'
  const first = clean[0]
  if (/[\u4e00-\u9fff]/.test(first)) return first
  const letters = clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase()
  return letters || 'AT'
}

function packPngAsIco(pngBuffer) {
  const header = Buffer.alloc(22)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // icon type
  header.writeUInt16LE(1, 4) // image count
  header.writeUInt8(0, 6) // 256px width
  header.writeUInt8(0, 7) // 256px height
  header.writeUInt8(0, 8) // color count
  header.writeUInt8(0, 9) // reserved
  header.writeUInt16LE(1, 10) // planes
  header.writeUInt16LE(32, 12) // bitCount
  header.writeUInt32LE(pngBuffer.length, 14) // bytesInRes
  header.writeUInt32LE(22, 18) // imageOffset
  return Buffer.concat([header, pngBuffer])
}

const RENDER_PS = `
Add-Type -AssemblyName System.Drawing
$size = 256
$bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([System.Drawing.Color]::Transparent)

$pad = 12
$rect = New-Object System.Drawing.Rectangle($pad, $pad, ($size - $pad * 2), ($size - $pad * 2))
$r = 52
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$path.AddArc($rect.X, $rect.Y, $r * 2, $r * 2, 180, 90)
$path.AddArc($rect.Right - $r * 2, $rect.Y, $r * 2, $r * 2, 270, 90)
$path.AddArc($rect.Right - $r * 2, $rect.Bottom - $r * 2, $r * 2, $r * 2, 0, 90)
$path.AddArc($rect.X, $rect.Bottom - $r * 2, $r * 2, $r * 2, 90, 90)
$path.CloseFigure()

$src = $env:AGENTTRACE_ICON_SRC
if ($src -and (Test-Path -LiteralPath $src -PathType Leaf)) {
  $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $g.FillPath($bgBrush, $path)
  $bgBrush.Dispose()
  $g.SetClip($path)
  $img = [System.Drawing.Image]::FromFile($src)
  $scale = [Math]::Max($rect.Width / $img.Width, $rect.Height / $img.Height)
  $w = [int][Math]::Ceiling($img.Width * $scale)
  $h = [int][Math]::Ceiling($img.Height * $scale)
  $x = [int][Math]::Floor($rect.X + ($rect.Width - $w) / 2)
  $y = [int][Math]::Floor($rect.Y + ($rect.Height - $h) / 2)
  $g.DrawImage($img, $x, $y, $w, $h)
  $img.Dispose()
  $g.ResetClip()
} else {
  $c1 = [System.Drawing.ColorTranslator]::FromHtml($env:AGENTTRACE_ICON_C1)
  $c2 = [System.Drawing.ColorTranslator]::FromHtml($env:AGENTTRACE_ICON_C2)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c2, 45.0)
  $g.FillPath($brush, $path)
  $brush.Dispose()

  $text = $env:AGENTTRACE_ICON_TEXT
  $fontSize = if ($text.Length -gt 1) { 88 } else { 114 }
  $font = New-Object System.Drawing.Font('Microsoft YaHei UI', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat
  $sf.Alignment = [System.Drawing.StringAlignment]::Center
  $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
  $fg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $rf = New-Object System.Drawing.RectangleF(0, 4, $size, $size)
  $g.DrawString($text, $font, $fg, $rf, $sf)
  $fg.Dispose()
  $sf.Dispose()
  $font.Dispose()
}

$path.Dispose()
$g.Dispose()
$bmp.Save($env:AGENTTRACE_ICON_OUT, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
`.trim()

async function renderIco(targetIcoPath, { text = 'AT', colors = BASE_PALETTE.indigo, sourceImage = '' } = {}) {
  if (process.platform !== 'win32') return null
  const tmpPng = path.join(os.tmpdir(), `agenttrace-ico-${process.pid}-${Date.now()}.png`)
  try {
    const encoded = Buffer.from(RENDER_PS, 'utf16le').toString('base64')
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        timeout: 15000,
        env: {
          ...process.env,
          AGENTTRACE_ICON_OUT: tmpPng,
          AGENTTRACE_ICON_TEXT: text,
          AGENTTRACE_ICON_C1: colors[0],
          AGENTTRACE_ICON_C2: colors[1],
          AGENTTRACE_ICON_SRC: sourceImage,
        },
      },
    )
    if (!fs.existsSync(tmpPng)) return null
    const pngBuffer = fs.readFileSync(tmpPng)
    const icoBuffer = packPngAsIco(pngBuffer)
    fs.mkdirSync(path.dirname(targetIcoPath), { recursive: true })
    const tmpIco = `${targetIcoPath}.${process.pid}.tmp`
    fs.writeFileSync(tmpIco, icoBuffer)
    fs.renameSync(tmpIco, targetIcoPath)
    return targetIcoPath
  } catch {
    return null
  } finally {
    fs.rmSync(tmpPng, { force: true })
  }
}

export async function ensureLauncherIcon(rootDir) {
  const target = path.join(rootDir, 'launcher.ico')
  try {
    if (fs.existsSync(target) && fs.statSync(target).size > 22) return target
  } catch {
    /* ignore */
  }
  return renderIco(target, { text: 'AT', colors: BASE_PALETTE.indigo })
}

export async function ensureAppShortcutIcon({ cage, app }) {
  if (app.icon?.kind === 'custom') {
    try {
      const custom = iconFileFor(cage, app.icon.file)
      if (fs.existsSync(custom)) {
        if (/\.ico$/i.test(app.icon.file)) return custom
        if (/\.(png|jpg)$/i.test(app.icon.file)) {
          return await renderIco(path.join(cage, 'shortcut.ico'), { sourceImage: custom })
        }
      }
    } catch {
      /* 自定义图标读取失败时回退生成首字母图标 */
    }
  }
  const colors =
    app.icon?.kind === 'builtin'
      ? (BASE_PALETTE[app.icon.base] ?? hexGradientPair(app.icon.base) ?? BASE_PALETTE[TYPE_DEFAULT_BASE[app.type] ?? 'blue'])
      : BASE_PALETTE[TYPE_DEFAULT_BASE[app.type] ?? 'blue']
  return renderIco(path.join(cage, 'shortcut.ico'), {
    text: pickBadgeText(app.name || app.id),
    colors,
  })
}

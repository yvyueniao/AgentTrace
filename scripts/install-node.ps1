param(
  [string]$TargetDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime\node'),
  [string]$Version = '22.20.0',
  [string]$LocalZip = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Resolve-NodeArch {
  try {
    $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
    if ($arch -eq 'Arm64') { return 'win-arm64' }
  } catch { }
  if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { return 'win-arm64' }
  return 'win-x64'
}

$arch = Resolve-NodeArch
$zipName = "node-v$Version-$arch.zip"
$expectedInner = "node-v$Version-$arch"
$tempRoot = Join-Path $env:TEMP ("agenttrace-node-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))

Write-Host ""
Write-Host "[环境准备] 未检测到可用的 Node.js 20+，正在自动下载官方便携版 Node.js v$Version 到软件目录内（无需管理员权限、不修改系统环境变量）..." -ForegroundColor Cyan

try {
  New-Item -ItemType Directory -Force -Path $tempRoot | Out-Null
  $zipFile = Join-Path $tempRoot $zipName

  if (-not [string]::IsNullOrWhiteSpace($LocalZip)) {
    if (-not (Test-Path -LiteralPath $LocalZip -PathType Leaf)) {
      throw "指定的本地安装包不存在：$LocalZip"
    }
    Copy-Item -LiteralPath $LocalZip -Destination $zipFile -Force
    Write-Host "  已使用本地安装包：$LocalZip"
  } else {
    $mirrors = @(
      "https://registry.npmmirror.com/-/binary/node/v$Version/",
      "https://nodejs.org/dist/v$Version/"
    )
    $downloaded = $false
    foreach ($baseUrl in $mirrors) {
      $shaUrl = "${baseUrl}SHASUMS256.txt"
      $zipUrl = "${baseUrl}${zipName}"
      $shaFile = Join-Path $tempRoot 'SHASUMS256.txt'
      try {
        Write-Host "  正在尝试从镜像下载：$baseUrl"
        Invoke-WebRequest -Uri $shaUrl -OutFile $shaFile -TimeoutSec 30 -UseBasicParsing
        $shaLine = Get-Content -LiteralPath $shaFile -Encoding UTF8 | Where-Object { $_ -match ([regex]::Escape($zipName) + '$') } | Select-Object -First 1
        if ([string]::IsNullOrWhiteSpace($shaLine)) {
          throw "SHASUMS256.txt 中未找到 $zipName 的校验条目"
        }
        $expectedHash = ($shaLine -split '\s+')[0].Trim().ToUpperInvariant()

        Invoke-WebRequest -Uri $zipUrl -OutFile $zipFile -TimeoutSec 180 -UseBasicParsing
        $actualHash = (Get-FileHash -LiteralPath $zipFile -Algorithm SHA256).Hash.ToUpperInvariant()
        if ($actualHash -ne $expectedHash) {
          Remove-Item -LiteralPath $zipFile -Force -ErrorAction SilentlyContinue
          throw "SHA-256 校验失败（预期 $expectedHash，实际 $actualHash）"
        }
        Write-Host "  下载完成且 SHA-256 校验通过：$actualHash" -ForegroundColor Green
        $downloaded = $true
        break
      } catch {
        Write-Host "  当前源下载或校验失败：$($_.Exception.Message)" -ForegroundColor Yellow
        Remove-Item -LiteralPath $zipFile -Force -ErrorAction SilentlyContinue
      }
    }
    if (-not $downloaded) {
      throw "所有官方及镜像下载源均未能成功下载。"
    }
  }

  $extractDir = Join-Path $tempRoot 'extract'
  New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zipFile, $extractDir)
  } catch {
    Expand-Archive -LiteralPath $zipFile -DestinationPath $extractDir -Force
  }

  $innerDir = Join-Path $extractDir $expectedInner
  if (-not (Test-Path -LiteralPath (Join-Path $innerDir 'node.exe') -PathType Leaf)) {
    $foundExe = Get-ChildItem -Path $extractDir -Filter 'node.exe' -Recurse -File | Select-Object -First 1
    if ($null -eq $foundExe) {
      throw "解压后的压缩包中未找到 node.exe"
    }
    $innerDir = $foundExe.DirectoryName
  }

  if (Test-Path -LiteralPath $TargetDir) {
    Remove-Item -LiteralPath $TargetDir -Recurse -Force
  }
  $parentDir = Split-Path -Parent $TargetDir
  if (-not [string]::IsNullOrWhiteSpace($parentDir)) {
    New-Item -ItemType Directory -Force -Path $parentDir | Out-Null
  }
  Move-Item -LiteralPath $innerDir -Destination $TargetDir -Force

  $nodeExe = Join-Path $TargetDir 'node.exe'
  if (-not (Test-Path -LiteralPath $nodeExe -PathType Leaf)) {
    throw "目标目录未找到 node.exe：$nodeExe"
  }
  $verOut = (& $nodeExe -v 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or -not ($verOut -match '^v\d+\.')) {
    throw "便携版 node.exe 校验运行失败：$verOut"
  }

  Write-Host "[环境准备] 便携版 Node.js ($verOut) 准备就绪：$TargetDir" -ForegroundColor Green
  exit 0
} catch {
  Write-Host ""
  Write-Host "[错误] 自动下载便携版 Node.js 失败：$($_.Exception.Message)" -ForegroundColor Red
  Write-Host "你可以：" -ForegroundColor Yellow
  Write-Host "  1. 改用包含内置 Node.js 的离线一体版「AgentTrace-win-standalone.zip」（解压即用、无需联网）；"
  Write-Host "  2. 或打开浏览器手动安装 Node.js 20+ LTS（https://nodejs.org/），装好后重新双击「一键安装并启动.cmd」。"
  exit 1
} finally {
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}

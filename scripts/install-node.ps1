Write-Host ""
Write-Host "[提示] 这台电脑还没有安装 Node.js（需要 Node.js 20 或以上版本）。"
Write-Host ""
$winget = Get-Command winget -ErrorAction SilentlyContinue
if ($null -ne $winget) {
  $ans = Read-Host "是否使用 Windows 自带 winget 自动安装 Node.js LTS？[Y/n]"
  if ([string]::IsNullOrWhiteSpace($ans) -or $ans.Trim().ToLowerInvariant() -in @("y", "yes")) {
    Write-Host "正在安装 Node.js LTS，请稍候..."
    & winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -eq 0) {
      Write-Host ""
      Write-Host "安装完成后，请重新双击「一键安装并启动.cmd」即可！"
      exit 0
    }
  }
}
Write-Host "请打开浏览器下载并安装 Node.js LTS（https://nodejs.org/），安装时一路下一步即可。"
Write-Host "装好后再次双击「一键安装并启动.cmd」。"
exit 1

# 核镜 UnderLens 测试包启动程序
# 只用 Windows 自带功能在本机打开一个网页服务（127.0.0.1，外部电脑访问不到），关掉窗口即停止。
$ErrorActionPreference = 'Stop'
$appDir = Join-Path $PSScriptRoot 'web'
$keyFile = Join-Path (Split-Path $PSScriptRoot -Parent) '在这里粘贴密钥.txt'
$model = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'model.json') -Raw -Encoding UTF8 | ConvertFrom-Json

# 读取密钥：忽略 # 开头的说明行，取第一段 sk- 开头的内容
function Read-ApiKey {
  if (-not (Test-Path -LiteralPath $keyFile)) { return '' }
  foreach ($line in (Get-Content -LiteralPath $keyFile -Encoding UTF8)) {
    if ($line.TrimStart().StartsWith('#')) { continue }
    $found = [regex]::Match($line, 'sk-[A-Za-z0-9_\-\.]{16,}')
    if ($found.Success) { return $found.Value }
  }
  return ''
}

# 问一下百炼这把密钥能不能用（只查询模型列表，不产生对话费用）
function Test-ApiKey([string]$key) {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 12 -Uri ($model.baseUrl + '/models') -Headers @{ Authorization = "Bearer $key" }
    return 'ok'
  } catch {
    $resp = $_.Exception.Response
    if ($resp -and ([int]$resp.StatusCode -in 401, 403)) { return 'invalid' }
    return 'unknown'
  }
}

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.svg' = 'image/svg+xml'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.ico' = 'image/x-icon'; '.woff2' = 'font/woff2'; '.woff' = 'font/woff'
  '.ttf' = 'font/ttf'; '.wasm' = 'application/wasm'; '.pdf' = 'application/pdf'; '.txt' = 'text/plain; charset=utf-8'
}

function Send-Bytes($ctx, [int]$status, [string]$type, [byte[]]$bytes) {
  $ctx.Response.StatusCode = $status
  $ctx.Response.ContentType = $type
  $ctx.Response.Headers['Cache-Control'] = 'no-store'
  $ctx.Response.ContentLength64 = $bytes.Length
  if ($ctx.Request.HttpMethod -ne 'HEAD') { $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length) }
  $ctx.Response.Close()
}

function Send-Request($ctx) {
  # 只认本机网址，防止恶意网页借其他域名绕进来读取密钥
  if ($ctx.Request.Headers['Host'] -ne $hostName) {
    return Send-Bytes $ctx 403 'text/plain; charset=utf-8' ([byte[]]@())
  }
  $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
  if ($path -eq '/local-config.json') {
    # 只给本页面用：其他网站发来的请求一律拒绝
    $site = $ctx.Request.Headers['Sec-Fetch-Site']
    if ($site -and $site -ne 'same-origin' -and $site -ne 'none') {
      return Send-Bytes $ctx 403 'text/plain; charset=utf-8' ([byte[]]@())
    }
    $config = @{
      version = $model.version; baseUrl = $model.baseUrl; chatModel = $model.chatModel
      visionModel = $model.visionModel; asrModel = $model.asrModel; apiKey = (Read-ApiKey)
    }
    return Send-Bytes $ctx 200 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes(($config | ConvertTo-Json -Compress)))
  }
  if ($path.EndsWith('/')) { $path += 'index.html' }
  $root = [IO.Path]::GetFullPath($appDir) + [IO.Path]::DirectorySeparatorChar
  $file = [IO.Path]::GetFullPath((Join-Path $appDir $path.TrimStart('/')))
  if (-not $file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $file -PathType Leaf)) {
    return Send-Bytes $ctx 404 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes('404'))
  }
  $type = $mime[[IO.Path]::GetExtension($file).ToLowerInvariant()]
  if (-not $type) { $type = 'application/octet-stream' }
  Send-Bytes $ctx 200 $type ([IO.File]::ReadAllBytes($file))
}

Write-Host ''
Write-Host '  核镜 UnderLens 测试版' -ForegroundColor Green
Write-Host ''

$listener = $null
$url = ''
$hostName = ''
foreach ($port in 14200..14209) {
  $try = New-Object System.Net.HttpListener
  $try.Prefixes.Add("http://127.0.0.1:$port/")
  try { $try.Start(); $listener = $try; $hostName = "127.0.0.1:$port"; $url = "http://$hostName/"; break } catch { $try.Close() }
}
if (-not $listener) {
  Write-Host '  没能启动：端口 14200–14209 都被占用了，请重启电脑后再试。' -ForegroundColor Red
  exit 1
}

$key = Read-ApiKey
if (-not $key) {
  Write-Host '  还没有填密钥：现在只能离线演示，语音和看体检报告图片用不了。' -ForegroundColor Yellow
  Write-Host '  请打开同一文件夹里的“在这里粘贴密钥.txt”，粘贴并保存，然后刷新网页。' -ForegroundColor Yellow
} else {
  switch (Test-ApiKey $key) {
    'ok' { Write-Host '  密钥可用，已自动接好对话、看报告和语音三个模型。' -ForegroundColor Green }
    'invalid' { Write-Host '  密钥不能用（被百炼拒绝了），请检查有没有粘贴完整。' -ForegroundColor Red }
    default { Write-Host '  已读到密钥，但没连上百炼，请检查网络。' -ForegroundColor Yellow }
  }
}
Write-Host ''
Write-Host "  网址：$url"
Write-Host '  测试期间请不要关这个窗口；测完直接关掉即可。'
Write-Host ''

# 语音和朗读在 Chrome、Edge 里最稳定，优先用它们打开
if (-not $env:UNDERLENS_NO_BROWSER) {
  $browser = $null
  foreach ($name in 'chrome.exe', 'msedge.exe') {
    foreach ($hive in 'HKCU:', 'HKLM:') {
      $reg = "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$name"
      if (-not $browser -and (Test-Path $reg)) {
        $exe = (Get-Item $reg).GetValue('')
        if ($exe -and (Test-Path -LiteralPath $exe.Trim('"'))) { $browser = $exe.Trim('"') }
      }
    }
  }
  if ($browser) { Start-Process -FilePath $browser -ArgumentList $url } else { Start-Process $url }
}

try {
  while ($listener.IsListening) {
    $pending = $listener.GetContextAsync()
    while (-not $pending.Wait(400)) { }
    $ctx = $pending.Result
    try { Send-Request $ctx } catch { try { $ctx.Response.Abort() } catch { } }
  }
} finally {
  $listener.Stop()
}

$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$runtimeFile = Join-Path $projectRoot 'runtime.local.json'
$projectPython = Join-Path $projectRoot 'ldz-backend\.venv\Scripts\python.exe'
if (Test-Path -LiteralPath $runtimeFile) {
    $runtimeSettings = Get-Content -LiteralPath $runtimeFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($runtimeSettings.python) { $projectPython = $runtimeSettings.python }
}
if (-not (Test-Path -LiteralPath $projectPython)) { throw '请先按 docs/本机启动与验收说明.md 创建 Python 环境。' }
& $projectPython (Join-Path $projectRoot 'ldz-backend\local_dev.py')

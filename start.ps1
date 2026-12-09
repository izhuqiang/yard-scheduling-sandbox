param([int]$Port = 8765)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
if (!(Test-Path -LiteralPath $python)) {
    py -3.11 -m venv .venv
    if ($LASTEXITCODE) { throw 'Python 3.11 is required.' }
}
& $python -m pip install --disable-pip-version-check -r backend/requirements.txt
if ($LASTEXITCODE) { throw 'Python dependency installation failed.' }
Push-Location frontend
try {
    if (!(Test-Path node_modules)) {
        npm.cmd ci
        if ($LASTEXITCODE) { throw 'npm ci failed.' }
    }
    npm.cmd run build
    if ($LASTEXITCODE) { throw 'Frontend build failed.' }
} finally { Pop-Location }
& $python -m uvicorn yard.main:app --app-dir backend --host 127.0.0.1 --port $Port

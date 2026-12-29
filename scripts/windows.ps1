<#
Runs SheRoute on Windows, where `make` and `uv` are usually missing. From the project folder:

  powershell -ExecutionPolicy Bypass -File scripts\windows.ps1 setup    installs everything and creates .env
  powershell -ExecutionPolicy Bypass -File scripts\windows.ps1 start    builds the pages and runs the app
  powershell -ExecutionPolicy Bypass -File scripts\windows.ps1 test     tests the server and the pages
  powershell -ExecutionPolicy Bypass -File scripts\windows.ps1 ml       downloads STATS19 and trains the models
  powershell -ExecutionPolicy Bypass -File scripts\windows.ps1 research downloads the ONS and DfT tables
#>
param(
    [ValidateSet('setup', 'start', 'test', 'ml', 'research')][string]$Task = 'start',
    [int]$Port = 8010
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Windows cannot load a DLL whose path has more than 260 characters. The longest one of the packages has about 110.
$venv = if ($env:SHEROUTE_VENV) { $env:SHEROUTE_VENV } else { Join-Path $root '.venv' }
$python = Join-Path $venv 'Scripts\python.exe'

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program ended with code $LASTEXITCODE." }
}

function Install-Everything {
    if ($venv.Length -gt 140) {
        throw "This folder has a very long path, and Windows could not load the packages in it. Move the project to a short path such as C:\SheRoute, or set SHEROUTE_VENV to a short folder."
    }
    if (-not (Test-Path $python)) {
        $made = $false
        foreach ($version in '3.13', '3.12') {
            $ErrorActionPreference = 'Continue'
            & py "-$version" -m venv $venv 2>$null
            $ErrorActionPreference = 'Stop'
            if ($LASTEXITCODE -eq 0) { $made = $true; break }
        }
        if (-not $made) { throw 'Python 3.12 or 3.13 is needed: https://www.python.org/downloads/' }
    }
    Invoke-Checked $python @('-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'requirements-dev.txt')
    Push-Location frontend
    try { Invoke-Checked 'npm.cmd' @('ci', '--no-audit', '--no-fund') } finally { Pop-Location }
    New-Settings
}

function New-Settings {
    if (Test-Path .env) { return }  # never replaced
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $key = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $lines = (Get-Content .env.example -Encoding UTF8) -replace '^SHEROUTE_SECRET_KEY=.*', "SHEROUTE_SECRET_KEY=$key"
    [IO.File]::WriteAllLines((Join-Path $root '.env'), $lines)
}

if ($Task -eq 'setup') { Install-Everything; Write-Host 'Ready. Now run: scripts\windows.ps1 start'; exit 0 }
if (-not (Test-Path $python)) { throw 'Run "scripts\windows.ps1 setup" first.' }

switch ($Task) {
    'start' {
        New-Settings
        Push-Location frontend
        try { Invoke-Checked 'npm.cmd' @('run', 'build') } finally { Pop-Location }
        $env:SHEROUTE_ALLOWED_ORIGINS = "http://localhost:$Port,http://127.0.0.1:$Port"
        Write-Host "Open http://localhost:$Port when the next lines say that Uvicorn is running."
        # No access log and no proxy headers, for the reasons in the Makefile.
        Invoke-Checked $python @('-m', 'uvicorn', 'backend.main:create_app', '--factory', '--no-access-log', '--no-proxy-headers', '--host', '127.0.0.1', '--port', "$Port")
    }
    'test' {
        Invoke-Checked $python @('-m', 'pytest', 'backend', '-q')
        Push-Location frontend
        try { Invoke-Checked 'npm.cmd' @('test'); Invoke-Checked 'npm.cmd' @('run', 'typecheck') } finally { Pop-Location }
    }
    'ml' {
        $env:OMP_NUM_THREADS = '1'; $env:OPENBLAS_NUM_THREADS = '1'
        Invoke-Checked $python @('-m', 'backend.ml.evaluate')
    }
    'research' { Invoke-Checked $python @('-m', 'backend.research.download') }
}

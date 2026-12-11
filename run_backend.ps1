$ErrorActionPreference = "Stop"

$postgresService = Get-Service -Name "postgresql-x64-18" -ErrorAction SilentlyContinue
if (-not $postgresService) {
    Write-Error "PostgreSQL 18 Windows service 'postgresql-x64-18' was not found."
    exit 1
}

if ($postgresService.Status -ne "Running") {
    Write-Host "Starting PostgreSQL service..." -ForegroundColor Yellow
    try {
        Start-Service -Name $postgresService.Name
    } catch {
        Write-Error "Could not start PostgreSQL. Re-run this script as an administrator. Details: $_"
        exit 1
    }
}

$pgIsReady = Get-ChildItem "$env:ProgramFiles\PostgreSQL" -Filter "pg_isready.exe" -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match "\\bin\\pg_isready\.exe$" } |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName

if (-not $pgIsReady) {
    Write-Error "Could not find PostgreSQL's pg_isready.exe under $env:ProgramFiles\PostgreSQL."
    exit 1
}

$databaseReady = $false
for ($attempt = 1; $attempt -le 60; $attempt++) {
    & $pgIsReady -h 127.0.0.1 -p 5432
    if ($LASTEXITCODE -eq 0) {
        $databaseReady = $true
        break
    }
    Start-Sleep -Seconds 2
}

if (-not $databaseReady) {
    Write-Error "PostgreSQL did not become ready at 127.0.0.1:5432 within 120 seconds."
    exit 1
}

Write-Host "PostgreSQL is ready. Starting the backend..." -ForegroundColor Green
npm run dev
exit $LASTEXITCODE

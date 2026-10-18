<#
.SYNOPSIS
    Gets SQL Server connection information for local development environment.

.DESCRIPTION
    Retrieves the SQL Server container's host, port, and SA password from the local Docker environment.
    Provides ready-to-use connection strings for SSMS, Azure Data Studio, and .NET applications.

.EXAMPLE
    .\Get-LocalSqlConnection.ps1
    
    Displays SQL Server connection information and connection strings.

.NOTES
    Requires Docker to be running with a SQL Server container.
#>

[CmdletBinding()]
param()

Write-Host "🔍 Searching for SQL Server container..." -ForegroundColor Cyan
Write-Host ""

# Find SQL Server container
$containerInfo = docker ps --format "{{.ID}}|{{.Names}}|{{.Image}}|{{.Ports}}" | Select-String -Pattern "mssql|sqledge|sql"

if (-not $containerInfo) {
    Write-Host "❌ No SQL Server container found running." -ForegroundColor Red
    Write-Host "   Please start your application with 'dotnet run' in the AppHost project." -ForegroundColor Yellow
    exit 1
}

# Parse container info
$parts = ($containerInfo -split '\|')
$containerId = $parts[0].Trim()
$containerName = $parts[1].Trim()
$containerImage = $parts[2].Trim()
$containerPorts = $parts[3].Trim()

Write-Host "✅ Found SQL Server container:" -ForegroundColor Green
Write-Host "   Container ID: $containerId" -ForegroundColor Gray
Write-Host "   Name: $containerName" -ForegroundColor Gray
Write-Host "   Image: $containerImage" -ForegroundColor Gray
Write-Host ""

# Parse port mapping
$portMatch = [regex]::Match($containerPorts, '([\d\.]+):(\d+)->1433')
if ($portMatch.Success) {
    $sqlHost = $portMatch.Groups[1].Value
    $sqlPort = $portMatch.Groups[2].Value
    
    # Normalize host (0.0.0.0 -> localhost)
    if ($sqlHost -eq "0.0.0.0") {
        $sqlHost = "localhost"
    }
    
    Write-Host "🌐 Connection Details:" -ForegroundColor Cyan
    Write-Host "   Host: $sqlHost" -ForegroundColor White
    Write-Host "   Port: $sqlPort" -ForegroundColor White
} else {
    Write-Host "⚠️  Could not parse port mapping from: $containerPorts" -ForegroundColor Yellow
    $sqlHost = "localhost"
    $sqlPort = "1433"
    Write-Host "   Using defaults: $sqlHost,$sqlPort" -ForegroundColor Gray
}

# Get SA password
Write-Host ""
Write-Host "🔐 Retrieving SA password..." -ForegroundColor Cyan

$envVars = docker inspect -f "{{range .Config.Env}}{{println .}}{{end}}" $containerId
$passwordLine = $envVars | Select-String -Pattern "SA_PASSWORD=|MSSQL_SA_PASSWORD=" | Select-Object -First 1

if ($passwordLine) {
    $password = ($passwordLine -split '=', 2)[1].Trim()
    Write-Host "   Password: $password" -ForegroundColor White
} else {
    Write-Host "   ⚠️  SA password not found in environment variables" -ForegroundColor Yellow
    $password = "<PASSWORD_NOT_FOUND>"
}

# Display connection strings
Write-Host ""
Write-Host "📋 Connection Strings:" -ForegroundColor Cyan
Write-Host ""

Write-Host "  SSMS/Azure Data Studio:" -ForegroundColor Yellow
Write-Host "  ━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor DarkGray
Write-Host "   Server: " -NoNewline -ForegroundColor Gray
Write-Host "$sqlHost,$sqlPort" -ForegroundColor White
Write-Host "   Authentication: SQL Server Authentication" -ForegroundColor Gray
Write-Host "   Login: sa" -ForegroundColor Gray
Write-Host "   Password: $password" -ForegroundColor Gray
Write-Host "   Trust Server Certificate: Yes" -ForegroundColor Gray
Write-Host ""

Write-Host "  .NET Connection String:" -ForegroundColor Yellow
Write-Host "  ━━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor DarkGray
$connectionString = "Server=$sqlHost,$sqlPort;User Id=sa;Password=$password;TrustServerCertificate=True;MultipleActiveResultSets=True;"
Write-Host "   $connectionString" -ForegroundColor White
Write-Host ""

Write-Host "  With Database:" -ForegroundColor Yellow
Write-Host "  ━━━━━━━━━━━━━" -ForegroundColor DarkGray
$connectionStringWithDb = "Server=$sqlHost,$sqlPort;Database=DataProcessMonitor;User Id=sa;Password=$password;TrustServerCertificate=True;MultipleActiveResultSets=True;"
Write-Host "   $connectionStringWithDb" -ForegroundColor White
Write-Host ""

# Copy to clipboard option
if (Get-Command Set-Clipboard -ErrorAction SilentlyContinue) {
    Write-Host "💾 Copy to clipboard?" -ForegroundColor Cyan
    Write-Host "   " -NoNewline
    Write-Host "[1]" -NoNewline -ForegroundColor Yellow
    Write-Host " SSMS (server + password) " -NoNewline -ForegroundColor Gray
    Write-Host "[default]" -ForegroundColor DarkGray
    Write-Host "   " -NoNewline
    Write-Host "[2]" -NoNewline -ForegroundColor Yellow
    Write-Host " .NET connection string" -ForegroundColor Gray
    Write-Host "   " -NoNewline
    Write-Host "[3]" -NoNewline -ForegroundColor Yellow
    Write-Host " .NET connection string with database" -ForegroundColor Gray
    Write-Host "   " -NoNewline
    Write-Host "[4]" -NoNewline -ForegroundColor Yellow
    Write-Host " Nothing" -ForegroundColor Gray
    Write-Host ""
    Write-Host "   Choice: " -NoNewline -ForegroundColor Gray
    
    $choice = Read-Host
    if ([string]::IsNullOrWhiteSpace($choice)) {
        $choice = "1"
    }
    
    switch ($choice) {
        '1' {
            # Add password to clipboard history
            Set-Clipboard -Value "$password"
            Start-Sleep -Milliseconds 400
            # Add server to clipboard history (this becomes the current clipboard item)
            Set-Clipboard -Value "$sqlHost,$sqlPort"
            Write-Host ""
            Write-Host "   ✅ Added to clipboard history (use WIN+V):" -ForegroundColor Green
            Write-Host "      • Password: " -NoNewline -ForegroundColor Gray
            Write-Host $password -ForegroundColor White
            Write-Host "      • Server:   " -NoNewline -ForegroundColor Gray
            Write-Host "$sqlHost,$sqlPort" -ForegroundColor White
        }
        '2' {
            Set-Clipboard -Value $connectionString
            Write-Host ""
            Write-Host "   ✅ Connection string copied to clipboard!" -ForegroundColor Green
        }
        '3' {
            Set-Clipboard -Value $connectionStringWithDb
            Write-Host ""
            Write-Host "   ✅ Connection string with database copied to clipboard!" -ForegroundColor Green
        }
        '4' {
            Write-Host ""
            Write-Host "   👍 No problem!" -ForegroundColor Gray
        }
        default {
            Write-Host ""
            Write-Host "   ⚠️  Invalid choice. Nothing copied." -ForegroundColor Yellow
        }
    }
}

Write-Host ""

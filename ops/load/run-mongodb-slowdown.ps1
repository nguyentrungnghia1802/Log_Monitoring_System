[CmdletBinding()]
param(
    [string]$MongoContainer = "",
    [int]$DelayMs = 250,
    [string]$BaseUrl = "",
    [int]$TotalEvents = 100,
    [int]$Concurrency = 64,
    [int]$TimeoutMs = 30000,
    [string]$Report = "load-test-results/mongodb-slowdown.json"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($MongoContainer)) {
    $MongoContainer = if ([string]::IsNullOrWhiteSpace($env:LM_MONGO_CONTAINER)) {
        "log_monitor_mongodb"
    } else {
        $env:LM_MONGO_CONTAINER
    }
}
if ([string]::IsNullOrWhiteSpace($BaseUrl)) {
    $BaseUrl = if ([string]::IsNullOrWhiteSpace($env:LM_LOAD_BASE_URL)) {
        "http://localhost:8080"
    } else {
        $env:LM_LOAD_BASE_URL
    }
}

if ($MongoContainer -notmatch "^log_monitor(?:[_-]|$)") {
    throw "Refusing to control a non-Log-Monitoring MongoDB container: $MongoContainer"
}
if ([string]::IsNullOrWhiteSpace($env:LM_LOAD_API_KEY)) {
    throw "LM_LOAD_API_KEY is required before the MongoDB slowdown run"
}
if ([string]::IsNullOrWhiteSpace($env:LM_LOAD_BEARER_TOKEN)) {
    throw "LM_LOAD_BEARER_TOKEN is required to control the local slowdown hook"
}
if ($DelayMs -lt 1 -or $DelayMs -gt 30000) {
    throw "DelayMs must be between 1 and 30000"
}
if ($TotalEvents -lt 1 -or $TotalEvents -gt 5000) {
    throw "TotalEvents must be between 1 and 5000"
}
if ($Concurrency -lt 1 -or $Concurrency -gt 256) {
    throw "Concurrency must be between 1 and 256"
}
if ($TimeoutMs -lt 1000 -or $TimeoutMs -gt 300000) {
    throw "TimeoutMs must be between 1000 and 300000"
}

$baseUri = [Uri]$BaseUrl
if ($baseUri.Scheme -notin @("http", "https") -or $baseUri.Host -notin @("localhost", "127.0.0.1", "::1")) {
    throw "MongoDB slowdown is restricted to a local Log Monitoring backend"
}

$healthBefore = $null
$ingestionBefore = $null
$ingestionDuring = $null
$ingestionAfter = $null
$healthAfter = $null
$drainCompleted = $false

function Get-HealthSnapshot {
    try {
        return Invoke-RestMethod -Method Get `
            -Uri "$BaseUrl/api/v1/system/health-dashboard" `
            -Headers @{ Authorization = "Bearer $($env:LM_LOAD_BEARER_TOKEN)" }
    } catch {
        Write-Warning "Could not capture the operator health dashboard; load execution will continue."
        return $null
    }
}

function Get-IngestionSnapshot {
    try {
        return Invoke-RestMethod -Method Get `
            -Uri "$BaseUrl/api/v1/system/ingestion-status" `
            -Headers @{ Authorization = "Bearer $($env:LM_LOAD_BEARER_TOKEN)" }
    } catch {
        Write-Warning "Could not capture the in-memory ingestion queue snapshot."
        return $null
    }
}

function Set-LocalMongoDelay {
    param([Parameter(Mandatory = $true)][int]$Value)

    $body = @{ delayMs = $Value } | ConvertTo-Json -Compress
    $response = Invoke-RestMethod -Method Post `
        -Uri "$BaseUrl/api/v1/system/test-controls/mongodb-slowdown" `
        -Headers @{ Authorization = "Bearer $($env:LM_LOAD_BEARER_TOKEN)" } `
        -ContentType "application/json" `
        -Body $body
    if ([int64]$response.artificialInsertDelayMs -ne $Value) {
        throw "Local MongoDB slowdown hook did not apply the requested delay"
    }
}

$testExitCode = 0
$cleanupFailed = $false
$delayApplied = $false
try {
    $running = & docker inspect --format "{{.State.Running}}" $MongoContainer 2>$null
    if ($LASTEXITCODE -ne 0 -or ($running | Out-String).Trim() -ne "true") {
        throw "MongoDB container '$MongoContainer' is not running"
    }

    $healthBefore = Get-HealthSnapshot
    $ingestionBefore = Get-IngestionSnapshot
    Set-LocalMongoDelay -Value $DelayMs
    $delayApplied = $true
    Write-Host "Local MongoDB persistence slowdown enabled at ${DelayMs}ms before each bulk insert."

    $runner = Join-Path $PSScriptRoot "run-load-test.mjs"
    & node $runner `
        --base-url $BaseUrl `
        --scenario single `
        --total-events $TotalEvents `
        --concurrency $Concurrency `
        --timeout-ms $TimeoutMs `
        --report $Report
    $testExitCode = $LASTEXITCODE
    $ingestionDuring = Get-IngestionSnapshot
} catch {
    $testExitCode = 1
    Write-Error "MongoDB slowdown run failed: $($_.Exception.Message)"
} finally {
    if ($delayApplied) {
        try {
            Set-LocalMongoDelay -Value 0
            Write-Host "Local MongoDB insert slowdown disabled; cleanup completed."
        } catch {
            $cleanupFailed = $true
            Write-Error "MongoDB slowdown cleanup failed; reset the local test control before further testing."
        }
    }

    if (-not $cleanupFailed) {
        $acceptedTarget = 0
        if (Test-Path -LiteralPath $Report) {
            try {
                $loadReport = Get-Content -LiteralPath $Report -Raw | ConvertFrom-Json
                $acceptedTarget = [int]$loadReport.results[0].acceptedEvents
            } catch {
                $acceptedTarget = 0
            }
        }
        $savedBefore = if ($null -eq $healthBefore) { 0 } else { [double]$healthBefore.persistence.eventsSavedTotal }
        $drainDeadline = (Get-Date).AddSeconds(30)
        do {
            $ingestionAfter = Get-IngestionSnapshot
            $healthAfter = Get-HealthSnapshot
            $savedAfter = if ($null -eq $healthAfter) { 0 } else { [double]$healthAfter.persistence.eventsSavedTotal }
            $savedDelta = $savedAfter - $savedBefore
            if ($null -eq $ingestionAfter -or ($ingestionAfter.queueDepth -eq 0 -and $savedDelta -ge $acceptedTarget)) {
                $drainCompleted = $true
                break
            }
            Start-Sleep -Milliseconds 250
        } while ((Get-Date) -lt $drainDeadline)
        if ($acceptedTarget -gt 0 -and -not $drainCompleted) {
            $testExitCode = 1
            Write-Error "MongoDB slowdown run did not drain all admitted events within 30 seconds"
        }
    }
    if ($null -eq $healthAfter) {
        $healthAfter = Get-HealthSnapshot
    }

    if (Test-Path -LiteralPath $Report) {
        try {
            $reportObject = Get-Content -LiteralPath $Report -Raw | ConvertFrom-Json
            $reportObject | Add-Member -NotePropertyName mongoSlowdown -NotePropertyValue ([ordered]@{
                    container = $MongoContainer
                    mechanism = "local-only persistence delay before Mongo bulk insert"
                    delayMs = $DelayMs
                    cleanupCompleted = -not $cleanupFailed
                    healthBefore = $healthBefore
                    ingestionBefore = $ingestionBefore
                    ingestionDuring = $ingestionDuring
                    ingestionAfter = $ingestionAfter
                    healthAfter = $healthAfter
                    drainCompleted = $drainCompleted
                }) -Force
            $reportObject | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $Report -Encoding utf8
        } catch {
            Write-Warning "Could not append slowdown metadata to the load report."
        }
    }
}

if ($cleanupFailed) {
    exit 1
}
exit $testExitCode

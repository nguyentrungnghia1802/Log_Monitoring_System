[CmdletBinding()]
param(
    [string]$ComposeFile = (Join-Path $PSScriptRoot "..\..\compose.yaml"),
    [string]$Service = "mongodb",
    [string]$OutputDirectory = (Join-Path $PSScriptRoot "..\..\backups"),
    [switch]$IncludeRawLogs
)

$ErrorActionPreference = "Stop"

$resolvedComposeFile = (Resolve-Path -LiteralPath $ComposeFile -ErrorAction Stop).Path
$resolvedOutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $resolvedOutputDirectory -Force | Out-Null

$timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmssZ")
$scope = if ($IncludeRawLogs) { "full" } else { "config" }
$archiveName = "log-monitoring-$scope-$timestamp.archive.gz"
$containerArchive = "/tmp/$archiveName"
$outputFile = Join-Path $resolvedOutputDirectory $archiveName
$containerId = (& docker compose -f $resolvedComposeFile ps -q $Service).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($containerId)) {
    throw "MongoDB service '$Service' is not running for the selected Compose file."
}

$excludeCollection = if ($IncludeRawLogs) { "" } else { " --excludeCollection=log_events" }
$dumpCommand = 'mongodump --host 127.0.0.1 --db "$MONGO_INITDB_DATABASE" ' +
    '--username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" ' +
    '--authenticationDatabase admin --gzip --archive=' + $containerArchive + $excludeCollection

try {
    & docker compose -f $resolvedComposeFile exec -T $Service sh -c $dumpCommand
    if ($LASTEXITCODE -ne 0) {
        throw "mongodump failed with exit code $LASTEXITCODE."
    }

    & docker cp ("{0}:{1}" -f $containerId, $containerArchive) $outputFile
    if ($LASTEXITCODE -ne 0) {
        throw "Copying the MongoDB archive from the container failed with exit code $LASTEXITCODE."
    }

    $archive = Get-Item -LiteralPath $outputFile
    if ($archive.Length -le 0) {
        throw "The MongoDB archive is empty."
    }
    Write-Output ("MongoDB {0} backup created: {1} ({2} bytes)" -f $scope, $outputFile, $archive.Length)
} finally {
    & docker compose -f $resolvedComposeFile exec -T $Service sh -c ("rm -f {0}" -f $containerArchive) 2>$null | Out-Null
}

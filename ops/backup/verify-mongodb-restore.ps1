[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$BackupFile,
    [string]$ComposeFile = (Join-Path $PSScriptRoot "..\..\compose.yaml"),
    [string]$Service = "mongodb",
    [string]$SourceDatabase = "log_monitor",
    [string]$VerifyDatabase = ("log_monitor_restore_verify_{0}" -f (Get-Date).ToUniversalTime().ToString("yyyyMMddHHmmss")),
    [switch]$ExpectRawLogs
)

$ErrorActionPreference = "Stop"

$resolvedBackupFile = (Resolve-Path -LiteralPath $BackupFile -ErrorAction Stop).Path
$resolvedComposeFile = (Resolve-Path -LiteralPath $ComposeFile -ErrorAction Stop).Path
$archiveName = "restore-$([Guid]::NewGuid().ToString('N')).archive.gz"
$containerArchive = "/tmp/$archiveName"
$containerId = (& docker compose -f $resolvedComposeFile ps -q $Service).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($containerId)) {
    throw "MongoDB service '$Service' is not running for the selected Compose file."
}

if ($VerifyDatabase -notmatch '^[A-Za-z][A-Za-z0-9_]{0,62}$') {
    throw "VerifyDatabase must be a simple isolated MongoDB database name."
}
if ($SourceDatabase -notmatch '^[A-Za-z][A-Za-z0-9_]{0,62}$') {
    throw "SourceDatabase must be a simple MongoDB database name."
}

$expectedCollections = @(
    "organizations",
    "users",
    "auth_sessions",
    "project_memberships",
    "projects",
    "api_keys",
    "alert_rules",
    "alert_occurrences",
    "audit_logs"
)
if ($ExpectRawLogs) {
    $expectedCollections += "log_events"
}
$rawLogsExpected = $ExpectRawLogs.ToString().ToLowerInvariant()
$verifyScript = @"
const expected = ['$($expectedCollections -join "','")'];
const collections = db.getCollectionNames();
const missing = expected.filter(name => !collections.includes(name));
const restoredDb = db.getSiblingDB('$VerifyDatabase');
const logIndexes = '$rawLogsExpected' === 'true' ? restoredDb.log_events.getIndexes() : [];
const sessionIndexes = restoredDb.auth_sessions.getIndexes();
const logTtl = '$rawLogsExpected' !== 'true' || logIndexes.some(index => index.name === 'ttl_expire' && index.expireAfterSeconds === 0);
const sessionTtl = sessionIndexes.some(index => index.key && index.key.expiresAt === 1 && index.expireAfterSeconds === 0);
if (missing.length > 0 || !logTtl || !sessionTtl) {
  printjson({ missing, rawLogsExpected: '$rawLogsExpected' === 'true', logTtl, sessionTtl });
  quit(2);
}
printjson({ database: db.getName(), collections: collections.length, rawLogsExpected: '$rawLogsExpected' === 'true', logTtl, sessionTtl });
"@
$encodedVerifyScript = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($verifyScript))

try {
    & docker cp $resolvedBackupFile ("{0}:{1}" -f $containerId, $containerArchive)
    if ($LASTEXITCODE -ne 0) {
        throw "Copying the backup archive into MongoDB failed with exit code $LASTEXITCODE."
    }

    $restoreCommand = 'mongorestore --host 127.0.0.1 ' +
        '--username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" ' +
        '--authenticationDatabase admin --gzip --archive=' + $containerArchive +
        ' --nsFrom="' + $SourceDatabase + '.*" --nsTo="' + $VerifyDatabase + '.*" --drop'
    & docker compose -f $resolvedComposeFile exec -T $Service sh -c $restoreCommand
    if ($LASTEXITCODE -ne 0) {
        throw "mongorestore failed with exit code $LASTEXITCODE."
    }

    $verifyCommand = 'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" ' +
        '--authenticationDatabase admin "mongodb://127.0.0.1:27017/' + $VerifyDatabase +
        '?authSource=admin" --eval "$(printf "%s" "' + $encodedVerifyScript + '" | base64 -d)"'
    & docker compose -f $resolvedComposeFile exec -T $Service sh -c $verifyCommand
    if ($LASTEXITCODE -ne 0) {
        throw "Restore verification failed for database '$VerifyDatabase'."
    }
    Write-Output ("MongoDB restore verification passed in isolated database '{0}'." -f $VerifyDatabase)
} finally {
    $dropCommand = 'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" ' +
        '--authenticationDatabase admin "mongodb://127.0.0.1:27017/' + $VerifyDatabase +
        '?authSource=admin" --eval "db.dropDatabase()"'
    & docker compose -f $resolvedComposeFile exec -T $Service sh -c $dropCommand 2>$null | Out-Null
    & docker compose -f $resolvedComposeFile exec -T $Service sh -c ("rm -f {0}" -f $containerArchive) 2>$null | Out-Null
}

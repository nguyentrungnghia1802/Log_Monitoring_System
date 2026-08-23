[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$Path,

    [switch]$AllowPlaceholders
)

$ErrorActionPreference = "Stop"

$resolvedPath = (Resolve-Path -LiteralPath $Path -ErrorAction Stop).Path
$values = @{}
$issues = [System.Collections.Generic.List[string]]::new()

foreach ($line in Get-Content -LiteralPath $resolvedPath) {
    $trimmed = $line.Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed.StartsWith("#")) {
        continue
    }

    if ($trimmed -notmatch '^(?<key>[A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?<value>.*)$') {
        $issues.Add("invalid assignment syntax")
        continue
    }

    $key = $Matches["key"]
    $value = $Matches["value"].Trim()
    if ($value.Length -ge 2) {
        $first = $value.Substring(0, 1)
        $last = $value.Substring($value.Length - 1, 1)
        if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
            $value = $value.Substring(1, $value.Length - 2)
        }
    }

    if ($values.ContainsKey($key)) {
        $issues.Add("duplicate variable: $key")
    }
    $values[$key] = $value
}

$required = @(
    "LOG_MONITOR_BACKEND_IMAGE",
    "LOG_MONITOR_FRONTEND_IMAGE",
    "MONGO_INITDB_ROOT_USERNAME",
    "MONGO_INITDB_ROOT_PASSWORD",
    "MONGODB_URI",
    "JWT_SECRET",
    "ALERT_NOTIFICATION_MODE",
    "AUTH_REFRESH_COOKIE_SECURE",
    "LOCAL_BOOTSTRAP_ADMIN_ENABLED",
    "CORS_ALLOWED_ORIGINS",
    "LIVETAIL_ALLOWED_ORIGIN_PATTERNS"
)

foreach ($key in $required) {
    if (-not $values.ContainsKey($key) -or [string]::IsNullOrWhiteSpace([string]$values[$key])) {
        $issues.Add("missing or empty variable: $key")
    }
}

$placeholderPattern = '(?i)(replace_with|change_this|example_password|example\.com|<[^>]+>|your[_-])'
if (-not $AllowPlaceholders) {
    foreach ($key in $required) {
        if ($values.ContainsKey($key) -and [string]$values[$key] -match $placeholderPattern) {
            $issues.Add("placeholder value is not allowed: $key")
        }
    }
}

foreach ($imageKey in @("LOG_MONITOR_BACKEND_IMAGE", "LOG_MONITOR_FRONTEND_IMAGE")) {
    if (-not $values.ContainsKey($imageKey)) {
        continue
    }
    $image = [string]$values[$imageKey]
    if ($image -match '(:latest|@sha256:latest)$') {
        $issues.Add("mutable image tag is not allowed: $imageKey")
    }
    if ($image -notmatch '(:[^/\s]+|@sha256:[0-9a-fA-F]{64})$') {
        $issues.Add("image must use a release tag or digest: $imageKey")
    }
}

if ($values.ContainsKey("MONGODB_URI") -and [string]$values["MONGODB_URI"] -match '(?i)(localhost|127\.0\.0\.1|0\.0\.0\.0)') {
    $issues.Add("MONGODB_URI must target the private production MongoDB service, not localhost")
}

if ($values.ContainsKey("AUTH_REFRESH_COOKIE_SECURE") -and [string]$values["AUTH_REFRESH_COOKIE_SECURE"] -ine "true") {
    $issues.Add("AUTH_REFRESH_COOKIE_SECURE must be true")
}

if ($values.ContainsKey("LOCAL_BOOTSTRAP_ADMIN_ENABLED") -and [string]$values["LOCAL_BOOTSTRAP_ADMIN_ENABLED"] -ine "false") {
    $issues.Add("LOCAL_BOOTSTRAP_ADMIN_ENABLED must be false")
}

foreach ($originKey in @("CORS_ALLOWED_ORIGINS", "LIVETAIL_ALLOWED_ORIGIN_PATTERNS")) {
    if (-not $values.ContainsKey($originKey)) {
        continue
    }
    $origins = ([string]$values[$originKey]).Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
    $invalidOrigins = @($origins | Where-Object { $_ -notmatch '^https://[^\s,]+$' -or $_ -eq '*' })
    if ($origins.Count -eq 0 -or $invalidOrigins.Count -gt 0) {
        $issues.Add("$originKey must contain only explicit https:// origins")
    }
}

if ($values.ContainsKey("ALERT_NOTIFICATION_MODE")) {
    $mode = ([string]$values["ALERT_NOTIFICATION_MODE"]).Trim().ToLowerInvariant()
    if ($mode -eq "mock") {
        $issues.Add("ALERT_NOTIFICATION_MODE must use a real provider in production")
    } elseif ($mode -eq "telegram") {
        foreach ($key in @("TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID")) {
            if (-not $values.ContainsKey($key) -or [string]::IsNullOrWhiteSpace([string]$values[$key])) {
                $issues.Add("missing or empty variable: $key")
            } elseif (-not $AllowPlaceholders -and [string]$values[$key] -match $placeholderPattern) {
                $issues.Add("placeholder value is not allowed: $key")
            }
        }
    }
}

foreach ($key in $values.Keys) {
    if ($key -like "VITE_*") {
        if ($key -match '(?i)(secret|token|password|private|credential|api[_-]?key)') {
            $issues.Add("frontend VITE_* variables must not contain secrets: $key")
        }
    }
}

if ($issues.Count -gt 0) {
    Write-Error ("Production environment validation failed:`n - " + ($issues -join "`n - "))
    exit 1
}

Write-Output ("Production environment validation passed for {0} variables." -f $values.Count)

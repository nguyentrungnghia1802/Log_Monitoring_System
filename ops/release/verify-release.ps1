[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$')]
    [string]$Version,
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$ReviewedCommit,
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$BackendImage,
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$FrontendImage,
    [switch]$AllowDirty
)

$ErrorActionPreference = "Stop"

function Resolve-Commit([string]$Reference) {
    $resolved = (& git rev-parse --verify ("{0}^{{commit}}" -f $Reference)).Trim()
    if ($LASTEXITCODE -ne 0 -or $resolved -notmatch '^[0-9a-f]{40}$') {
        throw "Reviewed commit '$Reference' is not a valid commit in this repository."
    }
    return $resolved
}

function Validate-Image([string]$Image, [string]$Name, [string]$ExpectedVersion) {
    if ($Image -notmatch '^(?<repository>[a-z0-9][a-z0-9./_-]*):(?<tag>[A-Za-z0-9][A-Za-z0-9._-]*)(?:@sha256:(?<digest>[0-9a-f]{64}))?$') {
        throw "$Name must use an immutable image tag or digest: $Image"
    }
    $tag = $Matches.tag
    if ($tag -eq "latest" -or -not $tag.StartsWith($ExpectedVersion, [System.StringComparison]::Ordinal)) {
        throw "$Name tag '$tag' must start with release version '$ExpectedVersion' and cannot be latest."
    }
    [ordered]@{
        reference = $Image
        repository = $Matches.repository
        tag = $tag
        digestPinned = -not [string]::IsNullOrWhiteSpace($Matches.digest)
    }
}

$branch = (& git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0 -or $branch -ne "main") {
    throw "Release verification must run from the main branch; current branch is '$branch'."
}

$head = Resolve-Commit "HEAD"
$resolvedReviewedCommit = Resolve-Commit $ReviewedCommit
if ($head -ne $resolvedReviewedCommit) {
    throw "HEAD $head is not the reviewed commit $resolvedReviewedCommit."
}

$dirtyEntries = @(git status --porcelain --untracked-files=all)
if ($dirtyEntries.Count -gt 0 -and -not $AllowDirty) {
    throw "Release verification requires a clean worktree. Use -AllowDirty only for local preflight."
}

$backend = Validate-Image $BackendImage "Backend image" $Version
$frontend = Validate-Image $FrontendImage "Frontend image" $Version

[ordered]@{
    version = $Version
    reviewedCommit = $resolvedReviewedCommit
    branch = $branch
    worktreeClean = ($dirtyEntries.Count -eq 0)
    backend = $backend
    frontend = $frontend
    releaseReady = ($dirtyEntries.Count -eq 0)
    generatedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
} | ConvertTo-Json -Depth 5

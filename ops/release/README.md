# Release and rollback procedure

V1 uses a single-instance Compose deployment. A release is identified by a
SemVer tag (`vMAJOR.MINOR.PATCH`, optionally with a pre-release suffix) and a
reviewed Git commit. Container tags must start with that version and must never
be `latest`; pin registry digests after publishing when the registry provides
them.

## Release preflight

Run from a clean `main` checkout at the reviewed commit:

```powershell
$version = "v0.1.0"
$commit = (git rev-parse HEAD).Trim()
$shortCommit = $commit.Substring(0, 12)
$backendImage = "ghcr.io/example/log-monitoring-backend:$version-$shortCommit"
$frontendImage = "ghcr.io/example/log-monitoring-frontend:$version-$shortCommit"

pwsh -File ops/release/verify-release.ps1 `
  -Version $version `
  -ReviewedCommit $commit `
  -BackendImage $backendImage `
  -FrontendImage $frontendImage
```

The verifier prints a non-secret JSON manifest and rejects a non-main branch,
unresolved commit, dirty worktree, mutable tag, or image tag from another
release. `-AllowDirty` is only for local inspection and produces
`releaseReady: false`; it is not a deployment approval.

## Build and scan

Build both images from the same reviewed checkout, then scan before pushing:

```powershell
docker build -f backend/Dockerfile -t $backendImage .
docker build -f frontend/Dockerfile -t $frontendImage frontend
docker scout cves --exit-code --only-severity critical,high --only-fixed local://$backendImage
docker scout cves --exit-code --only-severity critical,high --only-fixed local://$frontendImage
```

Push only after the review/approval gate. Record the registry digest for each
image and replace the deployment environment values with the immutable
`tag@sha256:digest` references when supported by the registry.

## Staging smoke

Use a protected, staging-only environment file. Never use the committed example
values as credentials:

```powershell
pwsh -File ops/security/validate-production-env.ps1 -Path .env.staging
docker compose --env-file .env.staging -f compose.production.yaml config --quiet
docker compose --env-file .env.staging -f compose.production.yaml up -d
Invoke-WebRequest -UseBasicParsing https://staging.monitoring.example.com/health/readiness
pwsh -File ops/monitoring/external/check-readiness.ps1 `
  -Url https://staging.monitoring.example.com/health/readiness
```

The staging gate must also exercise login, project authorization, API-key
ingestion, search/analytics, alert delivery, and the WebSocket upgrade from a
real browser. Record the evidence and owner approval before production.

## Production deploy

1. Record the approved version, reviewed commit, image digests, backup ID, and
   change owner.
2. Run the pre-deploy backup and restore verification procedure in
   `ops/backup/README.md`.
3. Put the external edge into drain mode and confirm no new traffic is being
   admitted.
4. Update the protected environment file to the approved immutable image
   references and run `compose ... config --quiet`.
5. Start the release with `docker compose ... up -d --no-build`.
6. Verify readiness, frontend health, ingestion admission, search/analytics,
   alerts, metrics, and WebSocket upgrade.
7. Keep the previous image references and backup ID until the observation
   window closes.

Because the V1 queue is process memory, this is a drain-and-replace operation,
not a zero-loss rolling deployment. Accepted events not yet persisted can be
lost at process failure; the API contract and incident communication must say
so.

## Rollback

Rollback is configuration-only unless a data repair is explicitly approved:

```powershell
# Set the previous, immutable image@digest references in the protected env file.
docker compose --env-file .env.production -f compose.production.yaml config --quiet
docker compose --env-file .env.production -f compose.production.yaml up -d --no-build
pwsh -File ops/monitoring/external/check-readiness.ps1 `
  -Url https://monitoring.example.com/health/readiness
```

Drain traffic before stopping the bad release, inspect `ingestion_queue_depth`
and persistence failures, verify Mongo compatibility, then smoke the previous
version. Do not delete the backup or previous images until the incident review
confirms recovery.

## Compatibility notes

Mongo index changes must be additive or migration-safe. The application runs
`MongoLegacyIndexMigration` before Spring Data index creation so deployments
with an old non-TTL `auth_sessions.expiresAt` index can upgrade without an
`IndexOptionsConflict`; the resulting index keeps the same name and adds
`expireAfterSeconds: 0`. Keep this behavior when backporting or rolling back.

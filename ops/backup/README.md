# MongoDB backup and restore

The V1 backup policy protects configuration and alert/audit state by default.
Raw `log_events` are TTL-governed telemetry and are excluded unless the backup
operator explicitly passes `-IncludeRawLogs`. The retention/privacy decision
must be approved for each environment; backup retention must not silently outlive
the approved log retention policy.

## Create a backup

With the local Compose MongoDB service running:

```powershell
pwsh -File ops/backup/create-mongodb-backup.ps1
```

For a deliberate full telemetry backup:

```powershell
pwsh -File ops/backup/create-mongodb-backup.ps1 -IncludeRawLogs
```

Backups are written under the ignored `backups/` directory. The script passes
Mongo credentials through variables already present inside the MongoDB
container and never prints them. Copy archives to an approved encrypted backup
store; do not commit them.

## Verify restore

Use an archive created above. The verification restores it into a uniquely
named database in the same isolated MongoDB service, checks the minimum
configuration collections and the `auth_sessions` TTL index, then drops only
that uniquely named verification database:

```powershell
pwsh -File ops/backup/verify-mongodb-restore.ps1 `
  -BackupFile .\backups\log-monitoring-config-<timestamp>.archive.gz
```

For an archive created with `-IncludeRawLogs`, also require the telemetry
collection and its TTL index:

```powershell
pwsh -File ops/backup/verify-mongodb-restore.ps1 `
  -BackupFile .\backups\log-monitoring-full-<timestamp>.archive.gz `
  -ExpectRawLogs
```

This structural drill does not prove application login, project authorization,
API-key ingestion, search/analytics, or notification delivery. After restoring
to a staging application database, run the application smoke sequence in
`docs/project/08_DEPLOYMENT_AND_OPERATIONS.md` and record the result without
including credentials.

# Performance Sync MODOROSO

Dashboard Rekap uses the existing Performansi HD tab. MODOROSO has a separate
account grant managed from Pengelolaan Pengguna. ALL includes only permitted
categories. LOGIC and TIAL still use their current order sources and grants.
As with existing modules, Super Admin has all grants. Admin and Super Admin
manage weights, mappings and runs. Source settings and snapshot decisions
require Super Admin. Audit records actor and changes with existing Web audit.

## Source and snapshots

Enable the Google Sheets API, create a Service Account, and share only the
source sheet with that account as **Viewer**. Store its JSON in a private
directory outside the checkout and Web static roots. Restrict NTFS permissions
to the specific execution identities and administrators. The API requests the
seven single-column ranges with unformatted values and serial dates. Headers
must be in row 1. The on-demand connection test validates headers and samples
up to 2,000 data rows. A worker run reads the complete source, including older
rows, then stages normalized rows and counts. Avoid bulk edits to the sheet
during a run, since the Sheets API does not lock the document across batches.

Duplicate rows contribute separately to the checksum and counts. Only
COMPWORK and CANCLWORK earn points. Unmapped PICs earn no points. Change
weights or mappings to recalculate historical views immediately. The chart
uses the existing supported date selector range, 2000–2099. Rows outside that
range can still be retained in the snapshot.

The MySQL advisory lock is held by a single connection. Batch writes remain
invisible until the transaction updates the active pointer. If the candidate
is empty or at most half the active row count, Web continues to read the active
snapshot until Super Admin approves the specific candidate or rejects it.
Decisions and settings changes are audited. Idle worker invocations prune older
inactive staging data in batches, and expire old runs after 30 days. The active
and pending snapshots and PIC mappings remain available.

## Isolated installation and official updater sequence

1. Use the ordinary repository setup and lockfile dependencies. On Windows,
   stage the release at a verified commit. The Web updater already classifies
   the new Web source and frontend build. SQL and grant changes use its
   existing database review gate. Do not run migration on Web startup.
2. Follow the validator-first procedure in [Performansi HD](hd-performance.md).
   Install and pin the compatible validator while the feature is disabled, then
   verify startup. Apply migration 023 once and review
   [exact grants](../database/manual/hdwork2-performance-sync-grants.review.sql).
   Create the worker identity with a separate password stored privately.
3. Build Web with the existing operational build flags. Run the official
   updater dry-run against an approved release and baseline. Use
   `-DatabasePrerequisitesVerified` after schema, grants and pinned validator
   have been verified. Enable `HDWORK2_PERFORMANCE_SYNC_ENABLED=true`
   and set `HDWORK2_PERFORMANCE_GOOGLE_KEY_FILE` to the protected service
   account JSON path through the existing protected Web environment mechanism.
4. Provide a separate stable worker checkout at the approved release and an
   ACL-protected env file readable by NETWORK SERVICE containing `HDWORK2_PERFORMANCE_WORKER_MYSQL_URL`
   and `HDWORK2_PERFORMANCE_GOOGLE_KEY_FILE`. The URL is the worker account on
   MySQL loopback and the approved HD Work schema. Use the same Node version as
   Web (Node with native fetch and --env-file). Run
   `scripts/register-performance-sync.ps1 -Runtime <checkout> -Node <node.exe> -EnvironmentFile <private-file> -WhatIf`
   to inspect registration, then omit WhatIf in an approved installation.
   The task starts a short worker each minute and at boot. Sync Now queues a
   request, normally picked up within a minute. Database time slots govern the
   six-hour schedule and one catch-up for the latest missed slot. Manual jobs
   do not mark an automatic slot as completed.
5. Use staging credentials to check connection, run a manual sync and verify
   Web, the separate task, role gates, and a held snapshot. Configure the
   approved source in Web, then enable Auto Sync as needed. Check monitoring
   for run history and failure categories. Worker stderr contains a generic
   failure message and exit code so Task Scheduler can report failures.

Before cutover, back up the Web package and its pinned environment, the
worker registration/configuration, six sync tables, and the corresponding
grants. Back up key files only in protected storage. Export source settings
and scheduling metadata with the database. Verify restore in isolated MySQL.

For rollback disable the Performance Sync task and feature flag, then restore
the Web package and pins through the existing rollback mechanism. Retain the
tables and audit. Before restoring a validator that predates the feature,
revoke only its additional Web grants. Retain the active pointer and database
backup. Restore the worker registration separately if needed. Courier and bot
tasks operate independently.

## Test locally

```sh
node --test tests/performance-sync.test.js tests/operations.test.js tests/access.test.js tests/recap-chart.test.js
HD_PERFORMANCE_DISPOSABLE_DOCKER=true node --test tests/performance-sync-mysql.test.cjs tests/hd-performance-mysql.test.cjs
```

The MySQL tests create their own loopback Docker instances and use fixtures.
For browser testing use the same preview command as [Performansi HD](hd-performance.md).
The existing browser fixture also exercises MODOROSO and the monitoring approval
controls, with no network calls to Google.

## Windows staging rehearsal

Use an isolated Windows VM on the office PC, or another dedicated test
machine. The protected Web pools require the local `hdwork2` schema on
`127.0.0.1:3306`, so a different Git worktree on the production Windows host
alone is insufficient isolation. Use fixture accounts, a separate MySQL
instance, and no production Telegram credentials. Use a distinct staging
Scheduled Task. For the protected-runtime rehearsal, the launcher requires
the existing production hostname. Resolve that name to the local staging TLS
listener **inside the VM only**, trust the staging certificate there, and
block egress from the VM to the real Web origin. Verify DNS, certificate and
listener before login. Keep the staging listener off the public tunnel and
use a fresh browser profile with synthetic accounts.

1. Fetch and verify the candidate commit in a clean staging checkout. Prepare
   the baseline Web runtime and its rollback package. In the staging VM,
   rehearse the validator-first, migration 023, exact-grant, updater dry-run,
   and protected Web environment sequence described above. The stock updater
   resolves `origin/main`. Before merge use a reviewed explicit-target staging
   copy of the updater or an isolated clone whose `origin/main` points to the
   tested candidate. Keep the official production checkout and updater intact.
   Check the active commit, candidate ancestry, Web payload, and pins.
2. In a test Google Cloud project enable Google Sheets API. Create a Service
   Account and JSON key, and share a test spreadsheet with its service account
   email as Viewer. Populate header row 1 in columns B, C, F, G, BK, BO, BT.
   Include an actual formula in BT returning a Sheets date, a blank date, a
   formula error, duplicated WONUM, and unassigned PIC. Keep the account
   key outside Git and grant read access to the staging Web identity and
   NETWORK SERVICE. Restrict the worker env file to the task identity and
   administrators. Verify outbound TLS access to oauth2.googleapis.com and
   sheets.googleapis.com from the test VM.
3. Run the registration command with `-WhatIf` first, naming the task
   `HDWork2-Performance-Sync-Staging`. After registration in the test VM,
   inspect the action, paths and identity. Open the staging Web as Super
   Admin, use Tes Koneksi, save the test source with Auto Sync disabled, and
   enqueue Sync Now. Let the task pick up the job, or start the staging task
   once with Start-ScheduledTask. Check LastTaskResult and Web history
   together. Record elapsed time, worker CPU and peak working set with
   PerfMon, and MySQL counters from the test server before and after the job.
4. Verify the independent MODOROSO grant with HD accounts that have only
   MODOROSO or only LOGIC_MO, plus Admin and Super Admin. Verify points with
   both statuses and immediate recomputation after weights or PIC mapping
   change. Remove at least half the fixture rows, sync, and verify the active
   graph stays unchanged. Reject the candidate, sync again, then approve it
   with Super Admin and compare audit and final totals. Repeat with an invalid
   source and with unchanged data. Enable Auto Sync and exercise one due
   slot, then simulate a missed slot inside the staging VM and check that
   only one catch-up runs.
5. Export the staging Scheduled Task XML and back up Web pins, settings,
   grants, all six sync tables and referenced private configuration in
   protected storage. Use a consistent MySQL dump, for example mysqldump
   with --single-transaction and the six table names against the staging
   instance. Verify the backup by restoring into a second isolated instance.
   Rehearse stopping/disabling the staging worker, restoring the Web package
   and pins, and verifying READY and HTTPS. Preserve audit data. If restoring
   an older grant validator, remove the additive Web grants first and verify
   both Web pools. Record backup paths, hashes, and restore results.

## Final review evidence

Compared with the immediate Web baseline `d2e719e`, the 29 frontend lint
diagnostics match by file, location, rule and text after sorting. No new
diagnostic was observed. Build, the existing two browser suites and the
focused 24-test suite were reused. A separate 11-test run verified MySQL 8.4
with the reviewed grants on separate read, write and worker accounts.

The full Node suite reported 636 passed, 2 failed and 1 skipped. The two
failures were reproduced on an archive of `d2e719e`:

| Test | Observation |
|---|---|
| `tests/courier-dry-run.test.js` | Parser fixture reports 3 supported transactions, assertion expects 4. |
| `tests/global-command-migration.test.js` | Compatibility fixture raises BASELINE_DRIFT during SHA verification. |
| `tests/tanya-assistant.test.js`, DPAPI reopen and backup | Skipped by the Windows-only platform guard on Linux. |

### Isolated performance sample

One MySQL 8.4.13 Docker container, 64 MiB InnoDB buffer pool, and 30,000
synthetic valid rows with 100 PICs. The benchmark runs the real Node scanner
and snapshot writer. A local fixture substitutes for Google HTTP. Both
measurements were taken sequentially in the same process, so RSS is the
process high-water mark and the second phase includes prior allocations.

| Metric | Initial apply | Unchanged snapshot |
|---|---:|---:|
| Elapsed | 928 ms | 215 ms |
| Node CPU time | 570 ms | 238 ms |
| Node peak RSS | 137 MiB | 165 MiB |
| MySQL container CPU time | 1,373 ms | 384 ms |
| MySQL statements including measurement | 107 | 14 |
| InnoDB rows inserted | 44,700 | 0 |
| InnoDB rows read | 14,607 | 9 |

Node started at 55 MiB RSS with the fixture loaded. MySQL process RSS after
the sample was approximately 472 MiB, including server overhead. Global
InnoDB bytes written were 12.7 MiB and 8.4 MiB respectively. The second
interval includes asynchronous flushing from the earlier apply, so it
cannot be attributed to the unchanged run. The zero inserted rows and
unchanged active checksum verify that detail and aggregates were not
rewritten. These timings omit Google network latency, Windows task startup,
and contention from other workloads. Measure those during staging.

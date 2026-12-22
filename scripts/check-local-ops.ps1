param(
    [string]$ApiUrl = "http://127.0.0.1:8101",
    [string]$FrontendUrl = "http://127.0.0.1:3101",
    [string]$DbContainer = "supabase_db_clinops-local-supabase",
    [ValidateRange(30,3600)][int]$StaleSeconds = 120
)
$ErrorActionPreference = 'Stop'
foreach ($origin in @($ApiUrl,$FrontendUrl)) {
    $uri = [Uri]$origin
    if ($uri.Scheme -ne 'http' -or $uri.Host -notin @('localhost','127.0.0.1') -or $uri.AbsolutePath -ne '/' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment) {
        throw 'This command only checks explicit local HTTP origins.'
    }
}
if ($DbContainer -notmatch '^supabase_db_clinops[-_a-zA-Z0-9]*$') {
    throw 'Select an isolated ClinOps local database container.'
}
$api = $false
$frontend = $false
try { $api = (Invoke-RestMethod ($ApiUrl.TrimEnd('/') + '/api/v2/health') -TimeoutSec 8).status -eq 'running' } catch {}
try { $frontend = (Invoke-WebRequest ($FrontendUrl.TrimEnd('/') + '/') -UseBasicParsing -TimeoutSec 8).StatusCode -eq 200 } catch {}
# Host-side process visibility is a signal, not proof of a successful worker cycle.
$workerCount = @(Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq 'python.exe' -and $_.CommandLine -like '*-m portal.worker*' -and $_.CommandLine -like '*ClinOps-Accelerator-Readiness*'
}).Count
$sql = @"
BEGIN READ ONLY;
WITH queue AS (
    SELECT 'assessment' AS kind,state,available_at,lease_until FROM public.clinops_jobs
    UNION ALL
    SELECT 'delivery',state,available_at,lease_until FROM public.clinops_outbox
    UNION ALL
    SELECT 'intake',state,available_at,lease_until FROM public.clinops_unmatched
), kinds AS (SELECT unnest(ARRAY['assessment','delivery','intake']) AS kind)
SELECT json_build_object(
    'queues', (SELECT json_agg(row_to_json(q) ORDER BY q.kind) FROM (
        SELECT k.kind,
        count(*) FILTER (WHERE s.state='pending') AS pending,
        count(*) FILTER (WHERE s.state='running') AS running,
        count(*) FILTER (WHERE s.state='done') AS done,
        count(*) FILTER (WHERE s.state='failed') AS failed,
        count(*) FILTER (WHERE s.state='pending' AND s.available_at < now()-make_interval(secs=>$StaleSeconds)) AS stale_pending,
        count(*) FILTER (WHERE s.state='running' AND (s.lease_until IS NULL OR s.lease_until < now())) AS expired_lease
        FROM kinds k LEFT JOIN queue s ON s.kind=k.kind GROUP BY k.kind
    ) q),
    'audit_events_last_24h', (SELECT count(*) FROM public.clinops_audit WHERE created_at > now()-interval '24 hours'),
    'open_manual_review', (SELECT count(*) FROM public.clinops_cases WHERE assessment_state='MANUAL_REQUIRED' AND state <> 'CLOSED')
)::text;
COMMIT;
"@
$rows = @(docker exec $DbContainer psql -U postgres -d postgres -X -qAt -v ON_ERROR_STOP=1 -c $sql)
if ($LASTEXITCODE -ne 0) { throw 'Local database aggregate probe failed.' }
$metrics = ($rows -join '') | ConvertFrom-Json
$queueProblems = @($metrics.queues | Where-Object { $_.failed -gt 0 -or $_.stale_pending -gt 0 -or $_.expired_lease -gt 0 })
$result = [ordered]@{
    checked_at_utc = [DateTime]::UtcNow.ToString('o')
    scope = 'local synthetic demo only'
    api_responding = $api
    frontend_responding = $frontend
    host_worker_process_detected = ($workerCount -gt 0)
    database_responding = $true
    stale_pending_threshold_seconds = $StaleSeconds
    queues = $metrics.queues
    audit_events_last_24h = $metrics.audit_events_last_24h
    open_manual_review = $metrics.open_manual_review
    status = if ($api -and $frontend -and $workerCount -gt 0 -and $queueProblems.Count -eq 0) { 'PASS' } else { 'ATTENTION' }
}
$result | ConvertTo-Json -Depth 5
if ($result.status -ne 'PASS') { exit 2 }

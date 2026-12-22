# Free testing setup

The API runs on Render Free, the frontend on the existing Vercel preview, and the worker runs on your computer. The existing Supabase database holds reports and queued work. No paid Render worker is included in render.yaml.

## Finish the API secret setting

Open https://dashboard.render.com/web/srv-db5p1jd9fdbs73dkjov0/env and add `SUPABASE_SERVICE_ROLE_KEY` with the service-role key from the ClinOps Supabase project `pazuavxernrcjsxfczzc`. Save and deploy. Use the server key, not the anon key. Do not paste it into ChatGPT, Git, or a NEXT_PUBLIC variable. The API cannot start without it.

The API URL is https://clinops-hospital-api.onrender.com. The feature branch's Vercel preview is configured to use it. Confirm `/api/v2/health` returns successfully before testing login.

## Windows worker

1. Install/start Docker Desktop with Linux containers.
2. Download the `feature/hospital-platform` branch from GitHub using Code → Download ZIP, and extract it. Alternatively, clone the repo and check out that branch.
3. Open PowerShell in the extracted project folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-worker.ps1
```

The launcher asks for the service-role key with hidden input. It passes the key through the process environment; it does not write it into a file. Docker builds Python and ffmpeg automatically. Leave the window open while testing, and press Ctrl+C to stop. The temporary container is removed when it exits. Anyone with administrative access to Docker can inspect a running container's environment.

Run this separately once to create your first organisation/admin:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-worker.ps1 -SetupOrganisation
```

Enter organisation details and a temporary password of at least 12 characters. Save the printed organisation code and admin login privately. Do not run provisioning again just to start the worker. Sign in through the preview and change the temporary password when prompted.

## Testing limitations

- Render Free may sleep; the first request after inactivity can take around a minute.
- Reports are saved by the API even when your worker is off, but queued analysis, external receipt matching, scheduled checks and outbound delivery wait for it to run again.
- AI keys are optional. An API key alone never authorises report processing. Set the worker's comma-separated CLINOPS_AI_ALLOWED_ORGANISATION_IDS to approved fictional organisations only. Attachments also require CLINOPS_AI_MEDIA_ALLOWED_ORGANISATION_IDS. Leave both empty for manual review. Adding provider credentials can incur charges independently of hosting.
- Set SUPABASE_URL to the intended isolated database API origin before the launcher starts; it no longer defaults to the existing hosted project. With Windows Docker and a local host service, use http://host.docker.internal with the local API port where supported. Never reuse hosted service credentials for a local database.
- Stay within the providers' free quotas; this setup does not change any existing account subscriptions. The old Render API and new API share the workspace's free-hour allowance.
- Use small synthetic reports during testing. Test recorded audio/video with Docker running before relying on those flows.

When ready for a hosted worker, deploy `python -m portal.worker` using the same Docker image and server environment. No report/database migration is needed for moving the worker.


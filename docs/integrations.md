# Organisation channel integrations

Portal reporting is the primary channel. Participants can send text, a recorded voice/video message, or up to five uploaded attachments (50 MB each). Browser recordings stop at two minutes; larger uploaded files are retained, but analysis limits may require manual review. The organisation's urgent-care notice appears in the participant interface.

Administrators configure separate organisation integrations. Each references a server environment variable `CLINOPS_<HOSPITAL_UUID_WITHOUT_HYPHENS>_<CHANNEL>` containing a random secret. The interface never stores provider tokens. Configure the callback URL shown on the Integrations screen at the provider/gateway.

## WhatsApp

Native Meta webhooks are supported. The base secret is the verification token; `_APP_SECRET` is the Meta app secret used to verify `X-Hub-Signature-256` over the exact request bytes. Set `account_identifier` to the expected phone-number ID. `_ACCESS_TOKEN` enables private media retrieval by the worker. Set `META_GRAPH_VERSION` to the version enabled for the organisation's Meta app. `CLINOPS_MEDIA_HOSTS` must contain exact trusted media hosts returned by that provider; redirects, HTTP and unlisted hosts are rejected.

Status events without messages are acknowledged without creating reports. Text/audio/image/video/document messages are durably archived before processing. Provider IDs deduplicate retransmissions. Unsupported content is preserved as failed intake for staff review, never silently discarded.

## Email, SMS, Telegram and voice

These providers use an authenticated normalisation gateway (for example, your existing n8n workflows), rather than the old unauthenticated vendor-specific routes. The gateway must validate the original provider signature/token, then POST to `/api/v2/inbound/<integration_id>` with `Authorization: Bearer <organisation-secret>`:

```json
{"source_id":"stable-provider-message-id","sender":"+2348012345678","body":"Patient's original message","media":[]}
```

Email uses a lowercase sender email; Telegram uses the sender user ID; SMS/WhatsApp/voice use an international phone number. Staff enrol participants with verified contact details. Ambiguous/shared/unknown senders stay in Operations until staff identify the participant. A successful HTTP response means the report was durably received, not clinically reviewed. Non-success responses require provider retries with the **same** source ID.

For attachments, POST filename/content_type/size_bytes to `/api/v2/inbound/<integration_id>/uploads` with the same bearer secret. Upload the bytes using the returned Supabase URL, path and signed-upload token (`uploadToSignedUrl` in the Supabase SDK). Include `{"attachment_id":"returned UUID"}` in `media`. The worker checks size/type and integration ownership before linking it to a case. Never forward arbitrary download URLs or public patient media links. Inline voice callbacks and emails with attachments must go through this upload step.

Provider secrets, callback configuration and gateway workflows are deployment prerequisites; the repository cannot repair credentials or register callbacks that have not been supplied. The native WhatsApp handler and gateway contract have automated local tests, but actual provider delivery remains unverified until sandbox callbacks are configured.

## External staff alerts

Urgent/manual-review reports and time/deadline alerts create durable in-app notifications. Enabled email/SMS/WhatsApp integrations can queue alerts for staff with configured contact details. Set `_DELIVERY_URL` to your trusted HTTPS gateway and include its exact hostname in `CLINOPS_GATEWAY_HOSTS`. The worker POSTs channel/destination/body/idempotency_key using the organisation bearer secret and an Idempotency-Key header. The gateway must persist deduplication and return `{"provider_receipt":"provider-confirmation-id"}` only after provider acceptance; failures remain retryable and eventually surface in Operations. Alert bodies contain case references rather than patient report text.

Care-team replies are delivered within the participant portal, and exact edited reply text is stored atomically with the review. External patient replies are deliberately not sent by this release: portal login protects sensitive conversation history.


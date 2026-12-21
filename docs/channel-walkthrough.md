# Channel setup walkthrough

Use fictional participants while connecting providers. Start with SMS in the simulator, then WhatsApp's test setup, then Telegram. Live SMS/USSD numbers require separate provider provisioning; the sandbox does not send to real handsets.

## 1. Prepare ClinOps

1. Sign in as organisation administrator. Create an active study and a fictional participant assigned to its research site.
2. Record that participant's assigned reporting code and register their exact phone number, including `+234` or the appropriate country code. Register email or private Telegram chat ID for those channels. The participant reporting code is different from the organisation entry code.
3. Open **Integrations → Add channel**. Select the channel, adapter and receiving site. Choose the shared organisation scope only when the connection should serve all its sites.
4. Supply a connection name and participant-facing address. For WhatsApp, also supply the **phone number ID**, not the displayed phone number or business account ID.
5. Leave the channel disabled until the server secrets are installed. Copy the generated receiving endpoint and server secret reference. Do not replace the secret reference with the actual secret.

The receiving API is `https://clinops-hospital-api.onrender.com`. Use the complete endpoint from Integrations. Do not use the Vercel site URL as a webhook.

## 2. Put credentials in both places

Incoming callbacks reach the Render API; matching, AI, receipts and replies run on your laptop worker. A key entered on Render is not automatically copied to Docker.

In [the Render API service](https://dashboard.render.com/web/srv-db5p1jd9fdbs73dkjov0), open Environment and add the channel's variables privately. Save/redeploy that API service after an environment change. These are backend settings, not Vercel frontend variables.

Below, `PREFIX` means the **exact server secret reference** shown on that channel card. For example, `PREFIX_BOT_TOKEN` means append `_BOT_TOKEN` to that reference; do not literally create a variable named `PREFIX_BOT_TOKEN`.

| Channel / adapter | Variables to install |
| --- | --- |
| SMS / africastalking | `PREFIX` = your random callback token; `PREFIX_API_KEY` = provider key; `PREFIX_USERNAME` = `sandbox` for testing |
| WhatsApp / meta | `PREFIX` = your random webhook verify token; `PREFIX_APP_SECRET` = Meta app secret; `PREFIX_ACCESS_TOKEN` = WhatsApp API token |
| Telegram / telegram | `PREFIX` = your random webhook token; `PREFIX_BOT_TOKEN` = BotFather token |
| USSD / africastalking | `PREFIX` = a separate random callback token |
| Email / smtp | `PREFIX`, `PREFIX_SMTP_HOST`, `PREFIX_SMTP_PORT`, `PREFIX_SMTP_USER`, `PREFIX_SMTP_PASSWORD`, `PREFIX_SMTP_FROM` |
| Email or voice / gateway | `PREFIX`, `PREFIX_DELIVERY_URL`; also allow the delivery hostname in `CLINOPS_GATEWAY_HOSTS` |

Generate a distinct callback token for each connection. A random 32-character hex string works for the Telegram secret-token character restrictions as well.

To enter those same variables privately on your laptop, paste this complete helper into the PowerShell window from which you will launch the worker:

```powershell
function Set-ClinOpsSecret {
    param([string]$Name)
    $secret = Read-Host "Value for $Name (hidden)" -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try {
        [Environment]::SetEnvironmentVariable(
            $Name,
            [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer),
            'Process'
        )
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $secret.Dispose()
    }
}
$prefix = Read-Host 'Paste the server secret reference from the channel card'
Set-ClinOpsSecret $prefix
```

For SMS, continue in that same window:

```powershell
Set-ClinOpsSecret ($prefix + '_API_KEY')
[Environment]::SetEnvironmentVariable(($prefix + '_USERNAME'), 'sandbox', 'Process')
```

For WhatsApp, use `_APP_SECRET` and `_ACCESS_TOKEN`; for Telegram use `_BOT_TOKEN`. Enter the same callback token that you saved on Render. Environment values and the helper last only for this PowerShell session. Stop the previous worker before restarting with the new variables:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-worker.ps1 -AiProvider groq
```

The launcher forwards organisation-specific `CLINOPS_...` variables to Docker. Keep Docker, the worker and that window open during tests. Enable the configured channel in ClinOps before verifying or testing its webhook.

## 3. SMS: Africa's Talking sandbox

1. Open [Africa's Talking Sandbox](https://account.africastalking.com/apps/sandbox), generate a sandbox API key and create a two-way SMS shortcode.
2. In ClinOps, select **sms**, adapter **africastalking**, and set the participant-facing address to that shortcode exactly. Copy its endpoint, ending in `/sms`.
3. Install the three SMS variables listed above on Render and the laptop. Set the username to `sandbox` in both places. Enable the channel.
4. Set the provider's incoming SMS callback URL to the copied endpoint followed by `?token=YOUR_CALLBACK_TOKEN`. Keep this full URL private because it contains a credential.
5. Open the provider's browser simulator. Use the fictional participant's registered phone number as the simulator handset. Send `P001 I feel nauseous` to the shortcode, replacing `P001` with the actual participant reporting code.
6. Check ClinOps Operations for unmatched intake or processing failures, then the case list for the matched report. Check the simulator for an acknowledgement. Approve a staff reply and verify that it returns to the simulator and remains in case history.

If the provider-assigned shortcode changes, open ClinOps Integrations → Edit channel, change the participant-facing number and save. Confirm the new code in the provider dashboard first. Editing these details preserves the channel ID, receiving endpoint and secret reference; it does not provision a shortcode at the provider.

For live use, ask the provider about two-way numbers/shortcodes supported in Nigeria, network coverage, approvals and charges. An alphanumeric sender ID for outbound SMS is not a receiving number. Live testing uses a live provider application and its username/key, not `sandbox` credentials.

## 4. WhatsApp: Meta Cloud API

1. Create/open your app at [Meta for Developers](https://developers.facebook.com/) and follow its WhatsApp Cloud API setup. Use the provider's test phone number first. Add/verify your test recipient through Meta's setup screen when required.
2. Record the test phone number, its **phone number ID**, a WhatsApp access token, and the app secret. Temporary access tokens need replacement when they expire; production uses an appropriately scoped token for the WhatsApp account.
3. In ClinOps, select **whatsapp**, adapter **meta**, test number as participant-facing address, and the phone number ID as provider account identifier.
4. Install the three WhatsApp variables on the API and laptop, then enable the integration. Set Meta's callback URL to the copied base endpoint, with no `/sms` or `/telegram` suffix. Set Meta's verify token to the value of `PREFIX`.
5. Complete webhook verification and subscribe the app/account to WhatsApp **messages** events. The POST signature is verified using the app secret; matching the GET verify token alone is not a complete receiving setup.
6. From the registered participant test number, message the WhatsApp test number with the reporting code and fictional symptom. Verify report creation, acknowledgement, AI review and an approved staff reply.

The current adapter sends free-form replies only within 24 hours of the participant's latest message. Outside that window it surfaces a delivery problem for staff follow-up. External staff alerts additionally require an approved Meta template; do not assume participant reply setup enables those alerts.

## 5. Telegram

1. Create a bot by messaging [BotFather](https://t.me/BotFather) on Telegram with `/newbot`. Keep its token private.
2. Add a **telegram** channel with adapter **telegram** and its `@botname` as participant-facing address. Install `PREFIX` and `PREFIX_BOT_TOKEN` on the API and worker. Enable the channel.
3. Register the copied `/telegram` endpoint with Telegram's Bot API `setWebhook`, supplying the value of `PREFIX` as `secret_token`. Use a private local script or API client; do not put the bot token in a shared screenshot or public URL.
4. The participant must open the bot and press Start. Reports need a matching numeric private-chat ID registered for the participant; an `@username` is not that ID. You can use the preserved unmatched report in Operations to verify and link a test sender rather than guessing identity.
5. Send a fictional report and confirm the same receipt, review and reply round trip. Voice/audio uses Groq transcription. Image reading still needs Mistral vision access; media-read failures are retained for manual review.

Telegram supports one outgoing webhook per bot, so use separate bots for independently operated organisation connections.

## 6. USSD

1. Create a separate **ussd** connection with adapter **africastalking**. Set its public address to the exact provider service code and install its callback token on Render and the worker.
2. Create a USSD channel in the Africa's Talking sandbox and set its callback to the copied `/ussd` endpoint plus `?token=YOUR_CALLBACK_TOKEN`.
3. In the simulator, dial the assigned code with the participant's registered phone number. Enter their participant code, choose the symptom-report option, select symptom and urgency, then confirm.
4. Confirm a case is created only after confirmation. Cancel another test session and confirm it does not create a case. Staff follow up by phone; USSD sessions are not an ongoing chat inbox.

Sandbox USSD runs in the browser simulator. Live USSD requires provider/network provisioning. The Render Free API can cold-start too slowly for interactive USSD, so this free setup is for testing rather than dependable live urgent reporting.

## 7. Email and voice

Email intake currently needs an inbound-email gateway or automation, such as an existing n8n workflow. Connecting SMTP only enables outgoing replies; it does not watch a Gmail/Outlook inbox.

Create an **email** connection. Use **smtp** for direct SMTP replies, with an inbound workflow posting the normalised envelope to the base webhook. Or select **gateway** when the workflow also handles outbound delivery.

Send `Authorization: Bearer CALLBACK_TOKEN` and JSON containing `source_id`, `sender`, `body`, and `media` (an empty list for text only). Preserve the original participant email, and use a stable provider message ID for `source_id`. Suppress bounces and automatic replies to avoid loops. For SMTP, set the listed SMTP variables and use a provider credential permitted for SMTP; the adapter uses STARTTLS, normally port 587.

Voice/IVR is a gateway integration, not a directly provisioned telephone line. The voice provider/workflow must record/transcribe the call or upload the original through `/api/v2/inbound/INTEGRATION_ID/uploads`, then post the normalised report with its attachment reference. Provisioning a phone number alone does not connect a voice service.

## 8. Staff alerts and acceptance

Staff opt in through **Operations → Your external alerts**, selecting the configured connector and their own recipient address. A Telegram recipient must start the bot. WhatsApp recipients must opt in; configure `PREFIX_ALERT_TEMPLATE` and optional `PREFIX_TEMPLATE_LANGUAGE` with an approved template containing one body parameter for the case reference. Email alerts need the email delivery configuration.

Test a reviewed AE/SAE or an urgent report awaiting verification, and confirm the opted-in responsible staff receive the alert. Routine unverified events should not trigger external clinical alerts. Test opt-out as well. Alerts should link staff back to the secure workspace rather than include medical details.

For every channel, verify the original report, exactly one receipt for a repeated callback, correct participant/site matching, AI output or manual fallback, approved reply on the original channel, and delivery history. “Configured” means credentials are present; provider acceptance is not proof of handset delivery. A native delivery marked acceptance-unknown needs checking at the provider before retrying, to avoid duplicate messages.

## Provider references

- [Africa's Talking sandbox and simulator](https://help.africastalking.com/en/articles/1170660-how-do-i-get-started-on-the-africa-s-talking-sandbox)
- [Meta WhatsApp Cloud API setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started)
- [Telegram Bot API: setWebhook](https://core.telegram.org/bots/api#setwebhook)
- See [multichannel setup](multichannel-setup.md) for callback fields and reconciliation rules.

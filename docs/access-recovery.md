# Account recovery and platform-owner access

## Activate the owner directory

1. Sign in with your existing administrator account and complete any required password change.
2. Open `https://clin-ops-autopilot.vercel.app/platform`. Until authorised, this page shows your own account ID and no organisation directory.
3. In Render → **clinops-hospital-api** → Environment, set `CLINOPS_PLATFORM_OWNER_IDS` to that Supabase Auth user UUID. Multiple trusted owners may be comma-separated. This is an API server setting, not a Vercel public variable or a laptop worker setting.
4. Save and redeploy the API, then refresh the portal. The Platform directory link appears for authorised accounts.

Only explicitly allowlisted, active administrators can access the directory. It lists organisations, entry codes, status and administrator contacts, with search and pagination. It does not grant cross-organisation access to clinical records. Ordinary organisation administrators remain restricted to their organisation. Never allowlist a user based solely on a matching display name or username.

Owners can reset an active administrator's password after confirmation. Verify the recipient's identity before privately handing over the one-time displayed temporary credentials. Existing application sessions are invalidated and the next sign-in requires a password change. Reset actions are audited without storing the password.

## Password recovery

The login page includes **Forgot your password?**. Select the organisation, then enter the assigned login or registered contact email. Responses are generic to avoid revealing which accounts exist. Eligible requests are recorded for organisation administrators in Operations; this does not itself send an SMS or external notification.

Email links are sent only to the account's existing registered `contact_email`. Internal `@staff.clinops.invalid` and `@participants.clinops.invalid` sign-in aliases cannot receive email. Ensure staff and participant accounts have a real, verified contact address when provisioning them. Ambiguous contact email matches are not eligible for email-based lookup; use the unique assigned login instead.

Render Free blocks outbound ports 25, 465 and 587. Use the HTTPS Resend adapter on this plan:

1. Create a Resend API key and an authorised sending identity. Follow the provider's domain verification requirements for sending to real users; restricted test senders cannot be assumed to reach arbitrary recipients.
2. Set `CLINOPS_RECOVERY_EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `CLINOPS_RECOVERY_EMAIL_FROM` on the Render API service. Set `CLINOPS_PUBLIC_URL` to the trusted frontend origin.
3. Save/redeploy and test with a fictional account whose registered contact email you control. No provider account, domain or billable plan is automatically provisioned by this change.

For SMTP-capable hosting or local development, set `CLINOPS_RECOVERY_EMAIL_PROVIDER=smtp` and configure:

| Variable | Value |
| --- | --- |
| `CLINOPS_PUBLIC_URL` | `https://clin-ops-autopilot.vercel.app` or your trusted HTTPS frontend origin |
| `CLINOPS_RECOVERY_SMTP_HOST` | Your mail provider's SMTP hostname |
| `CLINOPS_RECOVERY_SMTP_PORT` | STARTTLS port, usually `587` |
| `CLINOPS_RECOVERY_SMTP_USER` | SMTP username |
| `CLINOPS_RECOVERY_SMTP_PASSWORD` | SMTP credential or app password |
| `CLINOPS_RECOVERY_SMTP_FROM` | Provider-authorised sender address |

An enabled organisation SMTP integration can supply the same SMTP suffixes through its existing `secret_env` prefix when global recovery SMTP is not configured. These variables must be available to the API; configuring only the laptop worker is insufficient. Never put SMTP passwords or service-role credentials in frontend variables.

Recovery links use Supabase recovery-token verification. The reset page removes the token from the browser address, requires a new password of at least 12 characters, invalidates previous application sessions and returns the user to sign-in. Mail delivery failures preserve the generic response and the recorded assistance request. Tokens and reset links are not put into the clinical outbox or staff notifications.

Without SMTP or a registered contact address, an organisation administrator can use the existing Team/Participants reset action; a platform owner can assist organisation administrators from the directory. A sole administrator with no usable contact address needs a trusted platform operator to restore access. The public recovery form does not allow selecting a new email address or granting owner rights.

Before relying on recovery, test with a fictional account and your configured mailbox: request a link, set a new password, confirm the old password and old application session no longer work, and confirm a reused link fails. Automated tests mock SMTP and Auth; they do not prove live email delivery.

References: [Render free-service restrictions](https://render.com/docs/free), [Resend send-email API](https://resend.com/docs/api-reference/emails/send-email).

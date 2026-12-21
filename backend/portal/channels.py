"""Provider adapters. Secrets stay in the environment; API acceptance is not delivery."""

import os
import re
import smtplib
import ssl
from datetime import datetime, timezone, timedelta
from email.message import EmailMessage
from email.utils import make_msgid
import httpx


def settings(cfg):
    prefix = cfg["secret_env"]

    def value(suffix):
        return os.getenv(prefix + suffix, "")

    adapter = cfg.get("adapter", "gateway")
    required = {
        "gateway": ["", "_DELIVERY_URL"],
        "meta": ["", "_APP_SECRET", "_ACCESS_TOKEN"],
        "telegram": ["", "_BOT_TOKEN"],
        "africastalking": ["", "_API_KEY", "_USERNAME"],
        "smtp": ["", "_SMTP_HOST", "_SMTP_USER", "_SMTP_PASSWORD", "_SMTP_FROM"],
    }[adapter]
    missing = [prefix + suffix for suffix in required if not value(suffix)]
    if adapter == "meta" and not cfg.get("account_identifier"):
        missing.append("WhatsApp phone number ID")
    # USSD only needs the authenticated callback, not an outbound sender.
    if cfg["provider"] == "ussd":
        missing = [] if value("") else [prefix]
    return {"configured": not missing, "missing": missing, "adapter": adapter}


def code_from_text(body):
    """A leading registration code is a routing hint, never authorization to read."""
    match = re.match(
        r"^\s*(?:CODE\s*[:=]\s*)?([A-Za-z0-9][A-Za-z0-9._-]{2,39})(?:\s+|:)(.*)$",
        body,
        re.S,
    )
    return match.group(1).upper() if match else None


def urgent_text(body):
    # Conservative routing flag, not diagnosis. USSD also offers an explicit urgent choice.
    return bool(
        re.search(
            r"\b(can(?:not|'t) breathe|difficulty breathing|unconscious|severe bleeding|chest pain|emergency)\b",
            body,
            re.I,
        )
    )


def ussd_screen(text):
    """Pure menu renderer. Return (screen, report) only after final confirmation."""
    parts = text.split("*") if text else []
    if not parts:
        return "CON Welcome to ClinOps\nEnter your participant code:", None
    if not re.fullmatch(r"[A-Za-z0-9._-]{3,40}", parts[0]):
        return (
            "END Invalid code format. Please dial again or contact your study team.",
            None,
        )
    if len(parts) == 1:
        return (
            "CON How can we help?\n1. Report a symptom\n2. Request a call\n3. Trial question",
            None,
        )
    if parts[1] not in ("1", "2", "3"):
        return "END Invalid option. Please dial again.", None
    if parts[1] == "1":
        if len(parts) == 2:
            return (
                "CON Select a symptom\n1. Pain\n2. Fever\n3. Nausea / vomiting\n4. Rash\n5. Breathing problem\n6. Other",
                None,
            )
        symptoms = {
            "1": "Pain",
            "2": "Fever",
            "3": "Nausea / vomiting",
            "4": "Rash",
            "5": "Breathing problem",
            "6": "Other symptom; callback requested",
        }
        if parts[2] not in symptoms:
            return "END Invalid option. Please dial again.", None
        if len(parts) == 3:
            return (
                "CON How urgently do you need help?\n1. Urgent help\n2. Not sure\n3. Routine follow-up",
                None,
            )
        if parts[3] not in ("1", "2", "3"):
            return "END Invalid option. Please dial again.", None
        urgent = parts[3] == "1" or parts[2] == "5"
        summary = (
            symptoms[parts[2]]
            + ". Urgency: "
            + {"1": "urgent", "2": "unsure", "3": "routine"}[parts[3]]
        )
        final = 4
    else:
        summary = (
            "Callback requested"
            if parts[1] == "2"
            else "Trial question; callback requested"
        )
        urgent, final = False, 2
    if len(parts) == final:
        return "CON Submit your request?\n1. Yes\n2. Cancel", None
    if len(parts) != final + 1 or parts[-1] != "1":
        return "END Request cancelled. No report was submitted.", None
    return "", {"code": parts[0].upper(), "body": summary, "urgent": urgent}


def send(cfg, item):
    prefix, adapter = cfg["secret_env"], cfg.get("adapter", "gateway")
    env = lambda suffix: os.getenv(prefix + suffix, "")
    if not settings(cfg)["configured"]:
        raise RuntimeError("Delivery configuration is incomplete")
    with httpx.Client(timeout=25, follow_redirects=False) as client:
        if adapter == "gateway":
            url = httpx.URL(env("_DELIVERY_URL"))
            allowed = {
                x.strip() for x in os.getenv("CLINOPS_GATEWAY_HOSTS", "").split(",")
            }
            if (
                url.scheme != "https"
                or url.host not in allowed
                or url.port not in (None, 443)
            ):
                raise RuntimeError("Delivery gateway is not allowlisted")
            r = client.post(
                str(url),
                headers={
                    "Authorization": "Bearer " + env(""),
                    "Idempotency-Key": item["dedupe_key"],
                },
                json={
                    "channel": item["channel"],
                    "destination": item["destination"],
                    "body": item["body"],
                    "idempotency_key": item["dedupe_key"],
                    "purpose": item.get("purpose", "reply"),
                },
            )
            r.raise_for_status()
            receipt = r.json().get("provider_receipt")
        elif adapter == "telegram":
            r = client.post(
                "https://api.telegram.org/bot" + env("_BOT_TOKEN") + "/sendMessage",
                json={"chat_id": item["destination"], "text": item["body"][:4000]},
            )
            r.raise_for_status()
            result = r.json()
            if not result.get("ok"):
                raise RuntimeError("Telegram rejected the message")
            receipt = str(result["result"]["message_id"])
        elif adapter == "africastalking":
            sandbox = env("_USERNAME") == "sandbox"
            url = (
                "https://api.sandbox.africastalking.com/version1/messaging"
                if sandbox
                else "https://api.africastalking.com/version1/messaging"
            )
            payload = {
                "username": env("_USERNAME"),
                "to": item["destination"],
                "message": item["body"],
            }
            if cfg.get("public_address"):
                payload["from"] = cfg["public_address"]
            r = client.post(
                url,
                headers={"apiKey": env("_API_KEY"), "Accept": "application/json"},
                data=payload,
            )
            r.raise_for_status()
            recipients = r.json().get("SMSMessageData", {}).get("Recipients", [])
            if not recipients or recipients[0].get("statusCode") != 101:
                raise RuntimeError("SMS provider rejected the message")
            receipt = recipients[0]["messageId"]
        elif adapter == "meta":
            # Free-form replies only within 24h of the latest participant contact.
            last_contact = item.get("last_contact_at")
            within = last_contact and datetime.fromisoformat(
                last_contact.replace("Z", "+00:00")
            ) > datetime.now(timezone.utc) - timedelta(hours=24)
            payload = {"messaging_product": "whatsapp", "to": item["destination"]}
            if item.get("purpose") == "staff_alert":
                template = env("_ALERT_TEMPLATE")
                if not template:
                    raise RuntimeError("Approved WhatsApp alert template required")
                payload.update(
                    type="template",
                    template={
                        "name": template,
                        "language": {"code": env("_TEMPLATE_LANGUAGE") or "en"},
                        "components": [
                            {
                                "type": "body",
                                "parameters": [
                                    {
                                        "type": "text",
                                        "text": item.get("case_id") or "Operations",
                                    }
                                ],
                            }
                        ],
                    },
                )
            else:
                if not within:
                    raise RuntimeError(
                        "WhatsApp reply window expired; staff follow-up required"
                    )
                payload.update(type="text", text={"body": item["body"]})
            r = client.post(
                "https://graph.facebook.com/"
                + os.getenv("META_GRAPH_VERSION", "v23.0")
                + "/"
                + cfg["account_identifier"]
                + "/messages",
                headers={"Authorization": "Bearer " + env("_ACCESS_TOKEN")},
                json=payload,
            )
            r.raise_for_status()
            receipt = r.json()["messages"][0]["id"]
        elif adapter == "smtp":
            msg = EmailMessage()
            msg["From"], msg["To"] = env("_SMTP_FROM"), item["destination"]
            msg["Subject"] = "ClinOps: study team update"
            msg["Message-ID"] = make_msgid(idstring=item["id"])
            msg.set_content(item["body"])
            with smtplib.SMTP(
                env("_SMTP_HOST"), int(env("_SMTP_PORT") or "587"), timeout=25
            ) as smtp:
                smtp.starttls(context=ssl.create_default_context())
                smtp.login(env("_SMTP_USER"), env("_SMTP_PASSWORD"))
                refused = smtp.send_message(msg)
                if refused:
                    raise RuntimeError("Email recipient rejected")
            receipt = msg["Message-ID"]
        else:
            raise RuntimeError("Unsupported delivery adapter")
    if not isinstance(receipt, str) or not receipt.strip() or len(receipt) > 1000:
        raise RuntimeError("Provider did not confirm acceptance")
    return receipt

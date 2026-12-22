"""API contract tests; no live credentials or production data required."""

import sys
import types
from pathlib import Path
from uuid import UUID, uuid4
from unittest.mock import MagicMock
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
fake_db = types.ModuleType("database.client")
fake_db.supabase = MagicMock()
sys.modules["database.client"] = fake_db
from main import app
from portal import api, security, integrations, worker, access
from portal.models import Report, Upload, Assessment, Decision, Account
from portal.security import Identity

H = str(uuid4())
MID = str(uuid4())
PID = str(uuid4())
CID = str(uuid4())
user = Identity(
    str(uuid4()),
    {"id": MID, "role": "participant", "must_change_password": False},
    {"id": H},
    {"id": PID},
)


@pytest.fixture
def client(monkeypatch):
    fake_db.supabase.reset_mock(return_value=True, side_effect=True)
    app.dependency_overrides[security.ready] = lambda: user
    app.dependency_overrides[security.staff] = lambda: user
    monkeypatch.setattr(api, "limited", lambda *a, **k: None)
    monkeypatch.setattr(access, "limited", lambda *a, **k: None)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client
    app.dependency_overrides.clear()


def payload():
    return {"body": "My symptoms are worse", "idempotency_key": str(uuid4())}


@pytest.mark.parametrize("path,body", [
    ("/login", {"organisation_id": "SYNTHETIC-PRIVATE", "identifier": "test",
                "password": "SYNTHETIC-PRIVATE"}),
    ("/password-recovery/complete", {"token_hash": "SYNTHETIC-PRIVATE",
                                    "password": "SECRET"}),
    ("/reports", {"body": {"text": "SYNTHETIC-PRIVATE"},
                  "idempotency_key": "SYNTHETIC-PRIVATE"}),
    ("/reports", {"body": "fictional", "idempotency_key": str(uuid4()),
                  "SYNTHETIC-PRIVATE": "SECRET"}),
])
def test_validation_errors_do_not_echo_sensitive_input(client, path, body):
    response = client.post("/api/v2" + path, json=body)
    assert response.status_code == 422
    assert response.json() == {
        "detail": "Invalid request. Check the required fields and their format."
    }
    assert "SYNTHETIC-PRIVATE" not in response.text
    assert "SECRET" not in response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Referrer-Policy"] == "no-referrer"


def test_unexpected_errors_hide_exception_details_and_private_paths(client, monkeypatch, caplog):
    def fail(*args, **kwargs):
        raise RuntimeError("SYNTHETIC-PRIVATE-EXCEPTION")
    monkeypatch.setattr(api, "one", fail)
    response = client.get("/api/v2/organisation/SYNTHETIC-PRIVATE-PATH")
    assert response.status_code == 503
    assert "SYNTHETIC-PRIVATE" not in response.text
    assert "SYNTHETIC-PRIVATE" not in caplog.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Referrer-Policy"] == "no-referrer"


@pytest.mark.parametrize("text_permission,media_permission,attachments,expected_text,expected_media", [
    ("", "", True, False, False),
    ("invalid", "", False, False, False),
    ("other", "", False, False, False),
    ("approved-invalid", "", False, False, False),
    ("approved", "", True, False, False),
    ("approved", "", False, True, False),
    ("approved", "approved", True, True, True),
])
def test_worker_external_ai_requires_organisation_approval(
    monkeypatch, text_permission, media_permission, attachments, expected_text, expected_media
):
    values = {"approved": H, "other": str(uuid4()), "approved-invalid": H + ",invalid"}
    monkeypatch.setenv("CLINOPS_AI_ALLOWED_ORGANISATION_IDS", values.get(text_permission, text_permission))
    monkeypatch.setenv("CLINOPS_AI_MEDIA_ALLOWED_ORGANISATION_IDS", values.get(media_permission, media_permission))
    db = MagicMock()
    db.table.return_value.select.return_value.eq.return_value.eq.return_value.execute.return_value.data = (
        [{"id": "fixture", "filename": "fixture.txt"}] if attachments else []
    )
    monkeypatch.setattr(worker, "supabase", db)
    rows = {
        "clinops_messages": {"id": MID, "body": "Fictional report"},
        "clinops_cases": {"trial_id": PID, "urgency": "Unassessed"},
        "clinops_trials": {"name": "Fictional trial"},
    }
    monkeypatch.setattr(worker, "one", lambda table, **filters: rows[table])
    text_call = MagicMock(return_value=Assessment(summary="Fictional assessment", severity="Mild"))
    media_call = MagicMock(return_value="Fictional attachment")
    monkeypatch.setattr(worker, "ai_text", text_call)
    monkeypatch.setattr(worker, "media_text", media_call)
    worker.process({"id": CID, "hospital_id": H, "case_id": CID,
                    "message_id": MID, "lease_token": str(uuid4())})
    assert text_call.called == expected_text
    assert media_call.called == expected_media
    rpc, args = db.rpc.call_args.args
    assert rpc == "clinops_complete_assessment"
    if not expected_text:
        assert args["assessment"]["severity"] == "Unassessed"
        assert not args["assessment"]["response_draft"]
        assert args["transcription"] == ""


def test_worker_shutdown_stops_claiming_between_queues(monkeypatch):
    import threading

    shutdown = threading.Event()
    db = MagicMock()
    item = {"id": str(uuid4()), "lease_token": str(uuid4())}
    db.rpc.return_value.execute.return_value.data = item
    monkeypatch.setattr(worker, "supabase", db)
    monkeypatch.setattr(worker, "ingest", lambda item: shutdown.set())
    worker.tick(shutdown)
    claims = [call for call in db.rpc.call_args_list if call.args[0] == "clinops_claim"]
    assert len(claims) == 1
    assert claims[0].args[1]["queue_name"] == "clinops_unmatched"


def test_report_failure_does_not_acknowledge_receipt(client):
    fake_db.supabase.rpc.return_value.execute.side_effect = RuntimeError(
        "database unavailable"
    )
    r = client.post("/api/v2/reports", json=payload())
    assert r.status_code == 503
    assert "not saved" in r.json()["detail"]


def test_empty_report_is_rejected_before_writing(client):
    r = client.post("/api/v2/reports", json={**payload(), "body": "  "})
    assert r.status_code == 422
    fake_db.supabase.rpc.assert_not_called()


def test_report_success_is_atomic_and_tenant_scoped(client):
    fake_db.supabase.rpc.return_value.execute.side_effect = None
    fake_db.supabase.rpc.return_value.execute.return_value = types.SimpleNamespace(
        data={"case_id": CID, "duplicate": False}
    )
    assert client.post("/api/v2/reports", json=payload()).status_code == 201
    name, args = fake_db.supabase.rpc.call_args.args
    assert (
        name == "clinops_submit"
        and args["h"] == H
        and args["p"] == PID
        and args["actor"] == MID
    )


def test_participant_detail_hides_internal_analysis(client, monkeypatch):
    monkeypatch.setattr(
        api, "site_access", lambda *_: {"id": PID, "name": "Research site"}
    )
    monkeypatch.setattr(
        api,
        "case_access",
        lambda *_: {
            "id": CID,
            "state": "NEW",
            "version": 1,
            "participant_id": PID,
            "site_id": PID,
            "severity": "Severe",
            "ai_assessment": {"summary": "internal"},
        },
    )
    fake_db.supabase.table.return_value.select.return_value.eq.return_value.eq.return_value.order.return_value.execute.return_value = types.SimpleNamespace(
        data=[
            {
                "id": str(uuid4()),
                "direction": "inbound",
                "body": "hello",
                "assessment": {"summary": "internal"},
                "transcript": "staff only",
                "clinops_attachments": [],
            }
        ]
    )
    r = client.get("/api/v2/cases/" + CID)
    assert r.status_code == 200 and "ai_assessment" not in r.json()["case"]
    assert "assessment" not in r.json()["messages"][0] and r.json()["audit"] == []


def test_foreign_or_other_participant_case_is_hidden(monkeypatch):
    monkeypatch.setattr(
        security, "one", lambda *a, **kw: {"participant_id": str(uuid4())}
    )
    with pytest.raises(HTTPException) as e:
        security.case_access(CID, user)
    assert e.value.status_code == 404


def test_role_and_password_gates():
    with pytest.raises(HTTPException):
        security.staff(user)
    locked = Identity(
        user.user_id,
        {**user.membership, "must_change_password": True},
        user.hospital,
        user.participant,
    )
    with pytest.raises(HTTPException):
        security.ready(locked)


def test_wrong_hospital_membership_cannot_authenticate(monkeypatch):
    fake_db.supabase.auth.get_user.return_value = types.SimpleNamespace(
        user=types.SimpleNamespace(id=user.user_id)
    )
    monkeypatch.setattr(
        security,
        "one",
        lambda table, **kw: {"id": H} if table == "clinops_hospitals" else None,
    )
    with pytest.raises(HTTPException) as e:
        security.identity("Bearer verified-token", uuid4())
    assert e.value.status_code == 403


def test_unconfigured_ai_requires_manual_review(monkeypatch):
    monkeypatch.delenv("MISTRAL_API_KEY", raising=False)
    result = worker.ai_text("Unclear message", {"name": "Trial"})
    assert result.severity == "Unassessed" and result.uncertainties


def test_untrusted_media_urls_are_rejected():
    for url in [
        "http://lookaside.fbsbx.com/x",
        "https://127.0.0.1/x",
        "https://example.com/x",
        "https://lookaside.fbsbx.com:8443/x",
    ]:
        with pytest.raises(ValueError):
            worker.secure_download(url)


def test_inbound_authentication_precedes_receipt(client, monkeypatch):
    monkeypatch.setattr(
        integrations,
        "configuration",
        lambda _: ({"provider": "email", "hospital_id": H}, "secret"),
    )
    r = client.post(
        "/api/v2/inbound/" + str(uuid4()),
        json={"source_id": "1", "sender": "person@example.com", "body": "message"},
    )
    assert r.status_code == 403
    fake_db.supabase.table.assert_not_called()


def test_failed_inbound_receipt_requires_provider_retry(client, monkeypatch):
    monkeypatch.setattr(
        integrations,
        "configuration",
        lambda _: (
            {"id": str(uuid4()), "provider": "email", "hospital_id": H},
            "secret",
        ),
    )
    fake_db.supabase.rpc.return_value.execute.side_effect = RuntimeError("offline")
    r = client.post(
        "/api/v2/inbound/" + str(uuid4()),
        headers={"Authorization": "Bearer secret"},
        json={"source_id": "1", "sender": "person@example.com", "body": "message"},
    )
    assert r.status_code == 503


def test_signed_upload_ownership_is_enforced(client, monkeypatch):
    monkeypatch.setattr(api, "one", lambda *a, **kw: None)
    assert (
        client.post("/api/v2/uploads/" + str(uuid4()) + "/complete").status_code == 404
    )


def test_invalid_ai_output_and_file_metadata_are_rejected():
    with pytest.raises(ValidationError):
        Assessment.model_validate({"severity": "definitely fatal", "confidence": 99})
    with pytest.raises(ValidationError):
        Upload(filename="bad.html", content_type="text/html", size_bytes=100)
    with pytest.raises(ValidationError):
        Upload(filename="large.mp4", content_type="video/mp4", size_bytes=52428801)
    aid = uuid4()
    with pytest.raises(ValidationError):
        Report(body="", idempotency_key=uuid4(), attachment_ids=[aid, aid])
    with pytest.raises(ValidationError):
        Decision(
            expected_version=1,
            state="APPROVED",
            regulatory_deadline="2026-10-12T10:00:00",
        )


def test_contact_matching_normalises_phone_and_email():
    account = Account(
        full_name="Test Person",
        login_name="person.1",
        phone="+234 801-234-5678",
        email=" Person@Example.com ",
    )
    assert account.phone == "+2348012345678" and account.email == "person@example.com"
    with pytest.raises(ValidationError):
        Account(full_name="Test", login_name="test", phone="08012345678")


def test_ussd_only_submits_after_confirmation():
    from portal.channels import ussd_screen

    for value in ("", "P001", "P001*1", "P001*1*5", "P001*1*5*1"):
        screen, report = ussd_screen(value)
        assert screen.startswith("CON ")
        assert report is None
    screen, report = ussd_screen("P001*1*5*1*1")
    assert report["urgent"] is True
    assert report["code"] == "P001"
    assert "Breathing" in report["body"]
    assert ussd_screen("P001*1*5*1*2")[1] is None
    assert ussd_screen("P001*99")[0].startswith("END ")
    assert ussd_screen("P001*2*1")[1]["body"] == "Callback requested"


def test_ussd_failure_never_claims_received(client, monkeypatch):
    cfg = {
        "id": str(uuid4()),
        "hospital_id": H,
        "provider": "ussd",
        "adapter": "africastalking",
        "public_address": "*123#",
    }
    monkeypatch.setattr(integrations, "configuration", lambda _: (cfg, "secret"))
    fake_db.supabase.rpc.return_value.execute.side_effect = RuntimeError("offline")
    response = client.post(
        "/api/v2/inbound/" + cfg["id"] + "/ussd?token=secret",
        data={
            "serviceCode": "*123#",
            "sessionId": "one",
            "phoneNumber": "+2348012345678",
            "text": "P001*1*1*3*1",
        },
    )
    assert response.status_code == 503
    assert "Report received" not in response.text


def test_sms_rejects_wrong_callback_and_receiving_number(client, monkeypatch):
    cfg = {
        "id": str(uuid4()),
        "hospital_id": H,
        "provider": "sms",
        "adapter": "africastalking",
        "public_address": "12345",
    }
    monkeypatch.setattr(integrations, "configuration", lambda _: (cfg, "secret"))
    url = "/api/v2/inbound/" + cfg["id"] + "/sms"
    assert client.post(url, data={}).status_code == 403
    assert client.post(url + "?token=secret", data={"to": "99999"}).status_code == 403
    fake_db.supabase.rpc.assert_not_called()


def test_sms_saves_code_and_urgent_routing_with_receipt(client, monkeypatch):
    cfg = {
        "id": str(uuid4()),
        "hospital_id": H,
        "provider": "sms",
        "adapter": "africastalking",
        "public_address": "12345",
    }
    monkeypatch.setattr(integrations, "configuration", lambda _: (cfg, "secret"))
    fake_db.supabase.rpc.return_value.execute.return_value.data = {
        "received": True,
        "receipt_id": "one",
    }
    r = client.post(
        "/api/v2/inbound/" + cfg["id"] + "/sms?token=secret",
        data={
            "id": "provider-1",
            "from": "+2348012345678",
            "to": "12345",
            "text": "P001 I cannot breathe",
        },
    )
    assert r.status_code == 200
    args = fake_db.supabase.rpc.call_args.args
    assert args[0] == "clinops_capture"
    assert args[1]["code"] == "P001" and args[1]["is_urgent"] is True


def test_callback_status_logs_exclude_tokens_senders_and_report_text(
    client, monkeypatch, caplog
):
    import logging

    cfg = {
        "id": CID,
        "hospital_id": H,
        "provider": "sms",
        "adapter": "africastalking",
        "public_address": "20988",
    }
    token = "private-callback-token"
    monkeypatch.setattr(integrations, "configuration", lambda _: (cfg, token))
    caplog.set_level(logging.INFO, logger="clinops.ingress")
    response = client.post(
        f"/api/v2/inbound/{CID}/sms?token={token}",
        data={
            "id": "synthetic-message",
            "from": "+2340000000000",
            "to": "20988",
            "text": "P001 synthetic-private-report",
        },
    )
    assert response.status_code == 200
    messages = " ".join(
        r.getMessage() for r in caplog.records if r.name == "clinops.ingress"
    )
    assert "status=200" in messages and CID in messages
    assert (
        token not in messages
        and "2340000000000" not in messages
        and "synthetic-private-report" not in messages
    )
    caplog.clear()
    response = client.post(
        f"/api/v2/inbound/{CID}/sms?token=wrong-private-token", data={}
    )
    assert response.status_code == 403
    messages = " ".join(
        r.getMessage() for r in caplog.records if r.name == "clinops.ingress"
    )
    assert "credential mismatch" in messages and "status=403" in messages
    assert "wrong-private-token" not in messages and token not in messages


def test_private_telegram_only(client, monkeypatch):
    cfg = {
        "id": str(uuid4()),
        "hospital_id": H,
        "provider": "telegram",
        "adapter": "telegram",
    }
    monkeypatch.setattr(integrations, "configuration", lambda _: (cfg, "secret"))
    url = "/api/v2/inbound/" + cfg["id"] + "/telegram"
    assert client.post(url, json={}).status_code == 403
    r = client.post(
        url,
        headers={"x-telegram-bot-api-secret-token": "secret"},
        json={
            "update_id": 1,
            "message": {"chat": {"id": 1, "type": "group"}, "text": "hello"},
        },
    )
    assert r.json()["ignored"] is True
    fake_db.supabase.rpc.assert_not_called()


def test_trial_creation_uses_hospital_from_session(client):
    admin_user = Identity(
        str(uuid4()),
        {"id": MID, "role": "admin", "must_change_password": False},
        {"id": H},
        None,
    )
    app.dependency_overrides[security.admin] = lambda: admin_user
    fake_db.supabase.rpc.return_value.execute.return_value.data = {
        "id": CID,
        "name": "Study A",
    }
    r = client.post(
        "/api/v2/trials",
        json={"name": "Study A", "drug_name": "", "protocol_reference": ""},
    )
    assert r.status_code == 201
    assert fake_db.supabase.rpc.call_args.args[1]["h"] == H


def test_participant_creation_requires_active_tenant_trial(client, monkeypatch):
    staff_user = Identity(
        str(uuid4()),
        {"id": MID, "role": "staff", "must_change_password": False},
        {"id": H},
        None,
    )
    app.dependency_overrides[security.staff] = lambda: staff_user
    monkeypatch.setattr(api, "one", lambda *a, **k: None)
    r = client.post(
        "/api/v2/accounts",
        json={
            "full_name": "Test Person",
            "login_name": "test.001",
            "role": "participant",
            "trial_id": str(uuid4()),
        },
    )
    assert r.status_code == 422
    fake_db.supabase.auth.admin.create_user.assert_not_called()


def test_site_staff_cannot_read_another_site_case(monkeypatch):
    site_a, site_b = str(uuid4()), str(uuid4())
    site_user = Identity(
        str(uuid4()),
        {"id": MID, "role": "staff", "access_scope": "site"},
        {"id": H},
        None,
        (site_a,),
    )
    monkeypatch.setattr(
        security,
        "one",
        lambda *a, **k: {"id": CID, "participant_id": PID, "site_id": site_b},
    )
    with pytest.raises(HTTPException) as error:
        security.case_access(CID, site_user)
    assert error.value.status_code == 404
    site_user.membership["access_scope"] = "organisation"
    assert security.case_access(CID, site_user)["id"] == CID


def test_site_staff_cannot_reset_outside_participant(client, monkeypatch):
    a, b = str(uuid4()), str(uuid4())
    staff_user = Identity(
        str(uuid4()),
        {"id": MID, "role": "staff", "access_scope": "site"},
        {"id": H},
        None,
        (a,),
    )
    app.dependency_overrides[security.staff] = lambda: staff_user
    monkeypatch.setattr(
        api,
        "one",
        lambda table, **k: (
            {"id": MID, "role": "participant", "user_id": str(uuid4())}
            if table == "clinops_memberships"
            else {"id": PID, "site_id": b}
        ),
    )
    monkeypatch.setattr(security, "one", lambda *a, **k: {"id": PID, "site_id": b})
    response = client.post("/api/v2/members/" + MID + "/reset-password")
    assert response.status_code == 404
    fake_db.supabase.auth.admin.update_user_by_id.assert_not_called()


def test_organisation_login_accepts_existing_and_new_identifiers():
    from portal.models import Login

    assert (
        Login(organisation_id=H, identifier="admin", password="password").hospital_id
        == Login(hospital_id=H, identifier="admin", password="password").hospital_id
    )
    assert (
        Account(
            full_name="Test participant", login_name="test", study_id=CID, site_id=PID
        ).trial_id
        is not None
    )


def test_conflicting_organisation_headers_are_rejected(client):
    response = client.get(
        "/api/v2/me", headers={"X-Organisation-Id": H, "X-Hospital-Id": str(uuid4())}
    )
    assert response.status_code == 400


@pytest.mark.parametrize("provider", ["groq", "mistral"])
def test_text_ai_provider_http_contract(monkeypatch, provider):
    import httpx
    import json

    seen = []
    result = Assessment(
        summary="Synthetic review", response_draft="Your team will review this."
    ).model_dump()

    def respond(request):
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {"content": json.dumps(result)},
                    }
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(respond), trust_env=False)
    monkeypatch.setattr(worker.httpx, "Client", lambda **kwargs: client)
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", provider)
    monkeypatch.setenv("GROQ_API_KEY", "groq-test-key")
    monkeypatch.setenv("MISTRAL_API_KEY", "mistral-test-key")
    for name in ("CLINOPS_TEXT_MODEL", "CLINOPS_GROQ_MODEL"):
        monkeypatch.delenv(name, raising=False)
    assert (
        worker.ai_text("Synthetic message", {"name": "Synthetic study"}).summary
        == "Synthetic review"
    )
    request = seen[0]
    data = json.loads(request.content)
    assert request.url.host == (
        "api.groq.com" if provider == "groq" else "api.mistral.ai"
    )
    assert request.headers["Authorization"] == "Bearer " + provider + "-test-key"
    assert data["response_format"] == {"type": "json_object"}
    assert "HUMAN REVIEW" in data["messages"][0]["content"]
    if provider == "groq":
        assert data["model"] == "openai/gpt-oss-20b"
        assert data["max_completion_tokens"] == 2048
        assert data["reasoning_effort"] == "low"
    else:
        assert data["model"] == "mistral-small-latest"
        assert data["max_tokens"] == 1600


def test_ai_selection_and_missing_key_do_not_use_other_provider(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "groq-test")
    monkeypatch.setenv("MISTRAL_API_KEY", "mistral-test")
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", "auto")
    assert worker.text_ai_config()[0] == "groq"
    monkeypatch.delenv("GROQ_API_KEY")
    assert worker.text_ai_config()[0] == "mistral"
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", "groq")
    result = worker.ai_text("Synthetic report", {"name": "Test"})
    assert result.severity == "Unassessed"
    assert "Manual assessment required" in result.uncertainties
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", "invalid")
    with pytest.raises(ValueError):
        worker.text_ai_config()


@pytest.mark.parametrize(
    "response",
    [
        {"finish_reason": "length", "message": {"content": "{}"}},
        {
            "finish_reason": "stop",
            "message": {"content": None, "refusal": "Cannot respond"},
        },
        {"finish_reason": "stop", "message": {"content": '{"severity":"Harmless"}'}},
    ],
)
def test_ai_rejects_truncated_refused_or_invalid_assessment(monkeypatch, response):
    import httpx

    client = httpx.Client(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(200, json={"choices": [response]})
        ),
        trust_env=False,
    )
    monkeypatch.setattr(worker.httpx, "Client", lambda **kwargs: client)
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "groq-test")
    with pytest.raises(ValueError):
        worker.ai_text("Synthetic report", {"name": "Test"})


def test_groq_json_validation_failure_routes_to_manual_review(monkeypatch, caplog):
    import httpx

    calls = []

    def respond(request):
        calls.append(request.url.host)
        return httpx.Response(400, json={"error": {
            "code": "json_validate_failed",
            "message": "synthetic provider detail must not be logged",
        }})

    client = httpx.Client(transport=httpx.MockTransport(respond), trust_env=False)
    monkeypatch.setattr(worker.httpx, "Client", lambda **kwargs: client)
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "groq-test")
    monkeypatch.setenv("MISTRAL_API_KEY", "mistral-test")
    result = worker.ai_text("Synthetic report", {"name": "Test"})
    assert result.severity == result.urgency == result.category == "Unassessed"
    assert result.expectedness == "Unknown"
    assert "Manual assessment required" in result.uncertainties[0]
    assert not result.response_draft
    assert calls == ["api.groq.com"]
    assert "synthetic provider detail" not in caplog.text


def test_ai_429_has_no_silent_failover_and_diagnostic_hides_secrets(
    monkeypatch, capsys
):
    import httpx
    from portal import check_ai

    calls = []

    def respond(request):
        calls.append(request.url.host)
        return httpx.Response(
            429,
            headers={"retry-after": "60"},
            json={"error": {"message": "do not log sensitive-test-key or report"}},
        )

    real_client = httpx.Client
    monkeypatch.setattr(
        worker.httpx,
        "Client",
        lambda **kwargs: real_client(
            transport=httpx.MockTransport(respond), trust_env=False
        ),
    )
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "sensitive-test-key")
    monkeypatch.setenv("MISTRAL_API_KEY", "other-key")
    assert check_ai.main() == 1
    output = capsys.readouterr().out
    assert "429" in output and "60" in output
    assert "sensitive-test-key" not in output and "do not log" not in output
    assert calls == ["api.groq.com"]


@pytest.mark.parametrize(
    "body,flag,quotes,expected",
    [
        ("I feel nauseous and have diarrhea.", True, [], []),
        ("I feel nauseous and have diarrhea.", True, ["I am scared"], []),
        ("I am scared and feel nauseous.", True, ["I am scared"], ["I am scared"]),
        ("I am\n scared and feel nauseous.", True, ["I am scared"], ["I am scared"]),
        ("I am scared.", False, ["I am scared"], []),
        ("A synthetic report.", True, ["Trial anxiety"], []),
    ],
)
def test_distress_flag_requires_report_evidence(
    monkeypatch, body, flag, quotes, expected
):
    import httpx
    import json

    assessment = Assessment(
        summary="Synthetic review",
        emotional_distress=flag,
        emotional_distress_evidence=quotes,
    ).model_dump()
    client = httpx.Client(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "finish_reason": "stop",
                            "message": {"content": json.dumps(assessment)},
                        }
                    ]
                },
            )
        ),
        trust_env=False,
    )
    monkeypatch.setattr(worker.httpx, "Client", lambda **kwargs: client)
    monkeypatch.setenv("CLINOPS_AI_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    result = worker.ai_text(body, {"name": "Trial anxiety"})
    assert result.emotional_distress_evidence == expected
    assert result.emotional_distress is bool(expected)


def platform_admin():
    return Identity(
        str(uuid4()),
        {
            "id": str(uuid4()),
            "role": "admin",
            "must_change_password": False,
            "platform_owner": True,
        },
        {"id": H},
        None,
    )


def test_platform_directory_denies_non_allowlisted_admin(client, monkeypatch):
    actor = platform_admin()
    app.dependency_overrides[security.admin] = lambda: actor
    monkeypatch.delenv("CLINOPS_PLATFORM_OWNER_IDS", raising=False)
    response = client.get("/api/v2/platform/organisations")
    assert response.status_code == 403
    fake_db.supabase.table.assert_not_called()
    response = client.get("/api/v2/platform/access")
    assert response.json() == {"enabled": False, "account_id": actor.user_id}


def test_channel_details_require_admin(client):
    response = client.patch(
        f"/api/v2/integrations/{CID}",
        json={"label": "SMS tests", "public_address": "20988"},
    )
    assert response.status_code == 403
    fake_db.supabase.table.assert_not_called()


def test_channel_details_update_only_public_fields_in_own_organisation(client):
    actor = platform_admin()
    app.dependency_overrides[security.admin] = lambda: actor
    table = fake_db.supabase.table.return_value
    table.update.return_value.eq.return_value.eq.return_value.execute.return_value.data = [
        {"id": CID}
    ]
    response = client.patch(
        f"/api/v2/integrations/{CID}",
        json={"label": " SMS tests ", "public_address": " 20988 "},
    )
    assert response.status_code == 200
    table.update.assert_called_once_with(
        {"label": "SMS tests", "public_address": "20988"}
    )
    table.update.return_value.eq.assert_called_once_with("id", CID)
    table.update.return_value.eq.return_value.eq.assert_called_once_with(
        "hospital_id", H
    )
    assert table.insert.call_args.args[0]["action"] == "INTEGRATION_DETAILS_UPDATED"
    assert (
        client.patch(
            f"/api/v2/integrations/{CID}",
            json={
                "label": "SMS tests",
                "public_address": "20988",
                "secret_env": "FORGED",
            },
        ).status_code
        == 422
    )
    assert table.update.call_count == 1


def test_channel_details_missing_or_other_organisation_returns_404(client):
    app.dependency_overrides[security.admin] = platform_admin
    table = fake_db.supabase.table.return_value
    table.update.return_value.eq.return_value.eq.return_value.execute.return_value.data = (
        []
    )
    assert (
        client.patch(
            f"/api/v2/integrations/{CID}",
            json={"label": "SMS tests", "public_address": "20988"},
        ).status_code
        == 404
    )
    table.insert.assert_not_called()


def test_platform_directory_allows_explicit_owner_only(client, monkeypatch):
    actor = platform_admin()
    app.dependency_overrides[security.admin] = lambda: actor
    monkeypatch.setenv("CLINOPS_PLATFORM_OWNER_IDS", actor.user_id)
    query = fake_db.supabase.table.return_value
    query.select.return_value.order.return_value.order.return_value.range.return_value.execute.return_value = types.SimpleNamespace(
        data=[{"id": H, "name": "Synthetic research organisation", "active": True}],
        count=1,
    )
    query.select.return_value.in_.return_value.eq.return_value.order.return_value.execute.return_value.data = [
        {
            "id": MID,
            "hospital_id": H,
            "full_name": "Synthetic admin",
            "login_name": "admin",
            "active": True,
        }
    ]
    response = client.get("/api/v2/platform/organisations")
    assert response.status_code == 200
    assert response.json()["data"][0]["admins"][0]["login_name"] == "admin"
    assert response.json()["total"] == 1
    assert all(
        call.args[0] in ("clinops_hospitals", "clinops_memberships")
        for call in fake_db.supabase.table.call_args_list
    )
    assert client.get("/api/v2/platform/organisations?page=0").status_code == 422


def test_participant_cannot_become_owner_via_metadata(monkeypatch):
    monkeypatch.setenv("CLINOPS_PLATFORM_OWNER_IDS", user.user_id)
    assert not access.is_owner(user)
    with pytest.raises(HTTPException) as exc:
        access.owner(user)
    assert exc.value.status_code == 403


def test_owner_reset_checks_target_organisation_and_role(client, monkeypatch):
    actor = platform_admin()
    app.dependency_overrides[security.admin] = lambda: actor
    monkeypatch.setenv("CLINOPS_PLATFORM_OWNER_IDS", actor.user_id)
    target = {
        "id": MID,
        "hospital_id": H,
        "user_id": str(uuid4()),
        "login_name": "admin",
    }
    lookup = MagicMock(
        side_effect=lambda table, **filters: (
            target if table == "clinops_memberships" else {"entry_code": "ORG123"}
        )
    )
    monkeypatch.setattr(access, "one", lookup)
    response = client.post(
        f"/api/v2/platform/organisations/{H}/admins/{MID}/reset-password"
    )
    assert response.status_code == 200
    assert len(response.json()["temporary_password"]) >= 12
    lookup.assert_any_call(
        "clinops_memberships",
        id=UUID(MID),
        hospital_id=UUID(H),
        role="admin",
        active=True,
    )
    update = fake_db.supabase.table.return_value.update.call_args_list[0].args[0]
    assert update["must_change_password"] is True and update["session_valid_after"]
    audit = fake_db.supabase.table.return_value.insert.call_args.args[0]
    assert audit["details"]["owner_user_id"] == actor.user_id
    assert "temporary_password" not in str(audit)


def test_recovery_request_has_generic_response_and_no_token_leak(client, monkeypatch):
    member = {"id": MID, "hospital_id": H, "user_id": PID, "login_name": "synthetic"}
    monkeypatch.setattr(
        access,
        "one",
        lambda table, **filters: {"id": H} if table == "clinops_hospitals" else member,
    )
    notify = MagicMock()
    mail = MagicMock(return_value=True)
    monkeypatch.setattr(access, "notify_recovery", notify)
    monkeypatch.setattr(access, "mail_config", lambda hid: {"host": "mail.test"})
    monkeypatch.setattr(access, "send_recovery", mail)
    good = client.post(
        "/api/v2/password-recovery",
        json={"organisation_id": H, "identifier": "synthetic"},
    )
    assert good.status_code == 200 and good.json() == {
        "message": access.RECOVERY_MESSAGE
    }
    notify.assert_called_once_with(member)
    mail.assert_called_once()
    monkeypatch.setattr(access, "one", lambda *a, **kw: None)
    missing = client.post(
        "/api/v2/password-recovery",
        json={"organisation_id": H, "identifier": "unknown"},
    )
    assert missing.json() == good.json()
    assert (
        client.post(
            "/api/v2/password-recovery",
            json={
                "organisation_id": H,
                "identifier": "synthetic",
                "email": "attacker@example.test",
            },
        ).status_code
        == 422
    )


def test_recovery_mail_goes_to_registered_contact_not_internal_alias(monkeypatch):
    member = {"user_id": PID, "contact_email": "registered@example.test"}
    fake_db.supabase.auth.admin.get_user_by_id.return_value.user.email = (
        "internal@participants.clinops.invalid"
    )
    fake_db.supabase.auth.admin.generate_link.return_value.properties.hashed_token = (
        "private-recovery-token"
    )
    smtp = MagicMock()
    smtp.__enter__.return_value.send_message.return_value = {}
    monkeypatch.setattr(access.smtplib, "SMTP", lambda *a, **kw: smtp)
    monkeypatch.setenv("CLINOPS_PUBLIC_URL", "https://clin-ops-autopilot.vercel.app")
    assert access.send_recovery(
        member,
        {
            "host": "smtp.test",
            "port": "587",
            "user": "test",
            "password": "test",
            "from": "care@example.test",
        },
    )
    msg = smtp.__enter__.return_value.send_message.call_args.args[0]
    assert msg["To"] == "registered@example.test"
    assert "/recover-password#token_hash=private-recovery-token" in msg.get_content()
    fake_db.supabase.auth.admin.generate_link.assert_called_with(
        {"type": "recovery", "email": "internal@participants.clinops.invalid"}
    )
    monkeypatch.setenv("CLINOPS_PUBLIC_URL", "https://attacker.test@evil.test")
    with pytest.raises(ValueError):
        access.send_recovery(
            member,
            {
                "host": "smtp.test",
                "port": "587",
                "user": "test",
                "password": "test",
                "from": "care@example.test",
            },
        )


def test_recovery_rejects_invalid_token_without_password_write(client, monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://project.test")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "test-server-key")
    isolated = MagicMock()
    isolated.auth.verify_otp.side_effect = RuntimeError(
        "Do not expose provider details"
    )
    monkeypatch.setattr(access, "create_client", lambda *a: isolated)
    response = client.post(
        "/api/v2/password-recovery/complete",
        json={"token_hash": "x" * 64, "password": "a-long-synthetic-password"},
    )
    assert response.status_code == 400
    assert "provider details" not in response.text
    isolated.auth.update_user.assert_not_called()
    fake_db.supabase.table.assert_not_called()


def test_https_recovery_mail_is_private_and_does_not_follow_redirects(monkeypatch):
    import httpx
    import json

    member = {"user_id": PID, "contact_email": "registered@example.test"}
    fake_db.supabase.auth.admin.get_user_by_id.return_value.user.email = (
        "internal@staff.clinops.invalid"
    )
    fake_db.supabase.auth.admin.generate_link.return_value.properties.hashed_token = (
        "private-token"
    )
    calls = []

    def respond(request):
        calls.append(request)
        return httpx.Response(200, json={"id": "accepted"})

    real_client = httpx.Client
    options = []

    def factory(**kwargs):
        options.append(kwargs)
        return real_client(transport=httpx.MockTransport(respond), **kwargs)

    monkeypatch.setattr(access.httpx, "Client", factory)
    monkeypatch.setenv("CLINOPS_PUBLIC_URL", "https://clin-ops-autopilot.vercel.app")
    assert access.send_recovery(
        member,
        {"provider": "resend", "key": "synthetic-key", "from": "care@example.test"},
    )
    assert calls[0].url == "https://api.resend.com/emails"
    payload = json.loads(calls[0].content)
    assert payload["to"] == [member["contact_email"]]
    assert "#token_hash=private-token" in payload["text"]
    assert options[0]["follow_redirects"] is False
    assert options[0]["trust_env"] is False
    fake_db.supabase.table.assert_not_called()


def test_recovery_completes_for_verified_identity_and_token_replay_fails(
    client, monkeypatch
):
    monkeypatch.setenv("SUPABASE_URL", "https://project.test")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "test-server-key")
    verified = str(uuid4())
    isolated = MagicMock()
    isolated.auth.verify_otp.side_effect = [
        types.SimpleNamespace(
            user=types.SimpleNamespace(id=verified), session=object()
        ),
        RuntimeError("used token"),
    ]
    monkeypatch.setattr(access, "create_client", lambda *a: isolated)
    table = fake_db.supabase.table.return_value
    table.select.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
        {"id": MID, "hospital_id": H}
    ]
    payload = {"token_hash": "x" * 64, "password": "a-long-synthetic-password"}
    response = client.post("/api/v2/password-recovery/complete", json=payload)
    assert response.status_code == 200
    isolated.auth.verify_otp.assert_called_with(
        {"token_hash": "x" * 64, "type": "recovery"}
    )
    isolated.auth.update_user.assert_called_once_with({"password": payload["password"]})
    assert all(
        call.args == ("user_id", verified)
        for call in table.update.return_value.eq.call_args_list
    )
    assert (
        client.post("/api/v2/password-recovery/complete", json=payload).status_code
        == 400
    )
    assert isolated.auth.update_user.call_count == 1

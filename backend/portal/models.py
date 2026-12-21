from datetime import datetime
from typing import Literal
from uuid import UUID
from pydantic import BaseModel, Field, ConfigDict, field_validator, AliasChoices

Role = Literal["admin", "staff", "participant"]
Severity = Literal["Unassessed", "Mild", "Moderate", "Severe", "Life-threatening"]
State = Literal[
    "NEW", "IN_REVIEW", "FOLLOW_UP", "APPROVED", "REJECTED", "SUBMITTED", "CLOSED"
]
MIME_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "audio/webm",
    "audio/ogg",
    "audio/mpeg",
    "audio/mp4",
    "audio/wav",
    "audio/x-wav",
    "video/mp4",
    "video/webm",
    "video/quicktime",
    "application/pdf",
    "text/plain",
}
MAX_FILE_BYTES = 50 * 1024 * 1024


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(StrictModel):
    hospital_id: UUID = Field(
        validation_alias=AliasChoices("organisation_id", "hospital_id")
    )
    identifier: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=1, max_length=200)


class Report(StrictModel):
    body: str = Field(default="", max_length=20000)
    case_id: UUID | None = None
    attachment_ids: list[UUID] = Field(default_factory=list, max_length=5)
    idempotency_key: UUID

    @field_validator("attachment_ids")
    @classmethod
    def unique_attachments(cls, ids):
        if len(ids) != len(set(ids)):
            raise ValueError("Attachments must be unique")
        return ids


class Upload(StrictModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size_bytes: int = Field(gt=0, le=MAX_FILE_BYTES)

    @field_validator("content_type")
    @classmethod
    def valid_mime(cls, value):
        value = value.split(";")[0].strip().lower()
        if value not in MIME_TYPES:
            raise ValueError("Unsupported file type")
        return value


class Decision(StrictModel):
    expected_version: int = Field(ge=1)
    state: State
    notes: str = Field(default="", max_length=10000)
    reply: str = Field(default="", max_length=10000)
    severity: Severity | None = None
    urgency: (
        Literal["Unassessed", "Routine", "Same-day", "Urgent", "Emergency"] | None
    ) = None
    category: (
        Literal[
            "Unassessed", "AE", "SAE", "Protocol-Deviation", "Inquiry", "Non-reportable"
        ]
        | None
    ) = None
    symptoms: list[str] | None = Field(default=None, max_length=50)
    seriousness_criteria: (
        list[
            Literal[
                "death",
                "life_threatening",
                "hospitalisation",
                "disability",
                "congenital_anomaly",
                "medically_important",
            ]
        ]
        | None
    ) = None
    expectedness: Literal["Unknown", "Expected", "Unexpected"] | None = None
    assigned_to: UUID | None = None
    regulatory_deadline: datetime | None = None
    deadline_reason: str | None = Field(default=None, max_length=2000)
    deadline_rule_version: str | None = Field(default=None, max_length=100)
    submission_reference: str | None = Field(default=None, max_length=500)

    @field_validator(
        "notes",
        "reply",
        "deadline_reason",
        "deadline_rule_version",
        "submission_reference",
    )
    @classmethod
    def trim_text(cls, value):
        return value.strip() if value is not None else value

    @field_validator("regulatory_deadline")
    @classmethod
    def aware_deadline(cls, value):
        if value is not None and value.tzinfo is None:
            raise ValueError("Deadline must include a timezone")
        return value


class Account(StrictModel):
    full_name: str = Field(min_length=2, max_length=100)
    login_name: str = Field(min_length=3, max_length=40, pattern=r"^[a-zA-Z0-9._-]+$")
    role: Role = "participant"
    email: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=30)
    telegram_id: str | None = Field(default=None, pattern=r"^[0-9]{1,20}$")
    trial_id: UUID | None = Field(
        default=None, validation_alias=AliasChoices("study_id", "trial_id")
    )
    site_id: UUID | None = None
    access_scope: Literal["organisation", "site"] = "site"
    site_ids: list[UUID] = Field(default_factory=list, max_length=100)
    language: str = Field(default="English", max_length=50)

    @field_validator("email")
    @classmethod
    def normal_email(cls, value):
        if not value or not value.strip():
            return None
        value = value.strip().lower()
        if "@" not in value or "." not in value.rsplit("@", 1)[1]:
            raise ValueError("Enter a valid contact email")
        return value

    @field_validator("phone")
    @classmethod
    def normal_phone(cls, value):
        if not value or not value.strip():
            return None
        import re

        compact = re.sub(r"[ ()-]", "", value)
        if not re.fullmatch(r"\+[1-9][0-9]{6,14}", compact):
            raise ValueError("Include the country code, for example +2348012345678")
        return compact


class StudyInput(StrictModel):
    name: str = Field(min_length=2, max_length=200)
    drug_name: str = Field(default="", max_length=200)
    protocol_reference: str = Field(default="", max_length=500)
    sponsor_name: str = Field(default="", max_length=200)
    cro_name: str = Field(default="", max_length=200)
    site_ids: list[UUID] = Field(default_factory=list, max_length=100)


class OrganisationInput(StrictModel):
    organisation_type: Literal[
        "research_organisation", "sponsor", "cro", "academic", "site_network", "other"
    ] = "research_organisation"
    name: str = Field(min_length=2, max_length=200)
    city: str = Field(default="", max_length=100)
    support_phone: str = Field(default="", max_length=30)
    support_email: str = Field(default="", max_length=200)
    emergency_message: str = Field(min_length=10, max_length=1000)


class IntegrationDetails(StrictModel):
    label: str = Field(min_length=2, max_length=100)
    public_address: str = Field(default="", max_length=200)


class IntegrationInput(StrictModel):
    site_id: UUID | None = None
    provider: Literal["email", "whatsapp", "sms", "telegram", "voice", "ussd"]
    label: str = Field(min_length=2, max_length=100)
    secret_env: str = Field(pattern=r"^[A-Z][A-Z0-9_]{2,80}$")
    account_identifier: str = Field(default="", max_length=100)
    adapter: Literal["gateway", "meta", "telegram", "africastalking", "smtp"] = (
        "gateway"
    )
    public_address: str = Field(default="", max_length=200)
    enabled: bool = False


class Assessment(StrictModel):
    symptoms: list[str] = Field(default_factory=list, max_length=50)
    severity: Severity = "Unassessed"
    urgency: Literal["Unassessed", "Routine", "Same-day", "Urgent", "Emergency"] = (
        "Unassessed"
    )
    category: Literal[
        "Unassessed", "AE", "SAE", "Protocol-Deviation", "Inquiry", "Non-reportable"
    ] = "Unassessed"
    seriousness_criteria: list[
        Literal[
            "death",
            "life_threatening",
            "hospitalisation",
            "disability",
            "congenital_anomaly",
            "medically_important",
        ]
    ] = Field(default_factory=list)
    expectedness: Literal["Unknown", "Expected", "Unexpected"] = "Unknown"
    summary: str = Field(default="", max_length=4000)
    uncertainties: list[str] = Field(default_factory=list, max_length=30)
    emotional_distress: bool = False
    emotional_distress_evidence: list[str] = Field(default_factory=list, max_length=3)
    medicine_mentions: list[str] = Field(default_factory=list, max_length=30)
    response_draft: str = Field(default="", max_length=2000)
    # Deliberately no self-reported accuracy percentage, autonomous advice, or deadline.


class SiteInput(StrictModel):
    name: str = Field(min_length=2, max_length=200)
    site_code: str = Field(min_length=2, max_length=40, pattern=r"^[A-Za-z0-9._-]+$")
    city: str = Field(default="", max_length=100)
    support_phone: str = Field(default="", max_length=30)
    support_email: str = Field(default="", max_length=200)
    active: bool = True


class MemberScopeInput(StrictModel):
    access_scope: Literal["organisation", "site"]
    site_ids: list[UUID] = Field(default_factory=list, max_length=100)

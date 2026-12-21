import { createClient } from "@supabase/supabase-js";
import { tabStorage, SESSION_KEY } from "./session";

export const configured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
  process.env.NEXT_PUBLIC_API_URL,
);
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://unconfigured.supabase.co",
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "unconfigured",
  {
    auth: {
      persistSession: true,
      storage: tabStorage,
      storageKey: SESSION_KEY,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  },
);
export const BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
export const ORGANISATION_KEY = "clinops.organisation.v3";
export interface Organisation {
  id: string;
  name: string;
  entry_code: string;
  city: string;
  support_phone: string;
  support_email: string;
  emergency_message: string;
  organisation_type: string;
}
export interface Member {
  platform_owner?: boolean;
  id: string;
  full_name: string;
  role: "admin" | "staff" | "participant";
  login_name: string;
  active: boolean;
  must_change_password: boolean;
  access_scope: "organisation" | "site";
  site_ids?: string[];
}
export interface Participant {
  id: string;
  membership_id: string;
  participant_code: string;
  trial_id: string;
  site_id: string;
  language: string;
  email?: string;
  phone?: string;
  telegram_id?: string;
  clinops_memberships?: Member;
  clinops_trials?: { name: string };
  clinops_sites?: { name: string; site_code: string };
}
export interface Study {
  id: string;
  name: string;
  drug_name: string;
  protocol_reference: string;
  sponsor_name: string;
  cro_name: string;
  site_ids: string[];
  active: boolean;
}
export interface Case {
  id: string;
  state: string;
  severity?: string;
  urgency?: string;
  category?: string;
  assessment_state?: string;
  symptoms?: string[];
  seriousness_criteria?: string[];
  expectedness?: string;
  ai_assessment?: Assessment;
  version: number;
  created_at: string;
  updated_at: string;
  first_received_at?: string;
  regulatory_deadline?: string;
  deadline_reason?: string;
  deadline_rule_version?: string;
  assigned_to?: string;
  participant_id?: string;
  trial_id?: string;
  clinops_participants?: { participant_code: string };
  clinops_trials?: { name: string };
  clinops_sites?: { name: string; site_code: string };
}
export interface Assessment {
  symptoms: string[];
  summary: string;
  uncertainties: string[];
  severity: string;
  urgency: string;
  category: string;
  seriousness_criteria: string[];
  expectedness: string;
  emotional_distress: boolean;
  emotional_distress_evidence?: string[];
  medicine_mentions: string[];
  response_draft?: string;
}
export interface Attachment {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
}
export interface Message {
  id: string;
  body: string;
  transcript?: string;
  direction: "inbound" | "outbound";
  channel?: string;
  response_kind?: string;
  created_at: string;
  clinops_attachments: Attachment[];
}
export interface Audit {
  id: number;
  action: string;
  created_at: string;
  details: Record<string, unknown>;
}
export interface Detail {
  site?: ResearchSite;
  case: Case;
  messages: Message[];
  audit: Audit[];
  deliveries: Delivery[];
}
export interface Delivery {
  id: string;
  message_id?: string;
  channel: string;
  body: string;
  purpose: string;
  state: string;
  delivery_status: string;
  provider_receipt?: string;
  last_error?: string;
  created_at: string;
}
export interface Credentials {
  login_name: string;
  temporary_password: string;
  organisation_code: string;
}
export interface Integration {
  id: string;
  provider: string;
  label: string;
  secret_env: string;
  enabled: boolean;
  configured: boolean;
  account_identifier: string;
  site_id?: string | null;
  adapter: string;
  public_address: string;
  missing?: string[];
}
export interface Job {
  id: string;
  case_id: string;
  state: string;
  attempts: number;
  last_error?: string;
  created_at: string;
}
export interface Unmatched {
  state: string;
  last_error?: string;
  media: Record<string, unknown>[];
  id: string;
  sender: string;
  body: string;
  created_at: string;
  integration_id: string;
}
export interface Notice {
  id: string;
  case_id: string;
  title: string;
  body: string;
  created_at: string;
}
export interface Operations {
  jobs: Job[];
  deliveries: Job[];
  unmatched: Unmatched[];
  notifications: Notice[];
}
export interface Signal {
  id: string;
  symptom: string;
  participant_ids: string[];
  case_ids: string[];
  state: string;
  notes?: string;
  created_at: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  options: RequestInit = {},
  organisationId?: string,
): Promise<T> {
  if (!configured)
    throw new ApiError(
      "The organisation platform is not configured. Contact the platform administrator.",
      503,
    );
  const {
    data: { session },
  } = await supabase.auth.getSession();
  let remembered: { id?: string } = {};
  try {
    remembered = JSON.parse(
      localStorage.getItem(ORGANISATION_KEY) ||
        localStorage.getItem("clinops.hospital.v2") ||
        "{}",
    );
  } catch {}
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");
  if (session) headers.set("Authorization", `Bearer ${session.access_token}`);
  if (organisationId || remembered.id)
    headers.set("X-Organisation-Id", organisationId || remembered.id!);
  const response = await fetch(`${BASE}/api/v2${path}`, {
    ...options,
    headers,
    cache: "no-store",
  });
  let result: Record<string, unknown>;
  try {
    result = await response.json();
  } catch {
    throw new ApiError(
      "The server did not return a valid response. Please retry.",
      response.status,
    );
  }
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/login"))
      await supabase.auth.signOut();
    throw new ApiError(
      typeof result.detail === "string"
        ? result.detail
        : Array.isArray(result.detail)
          ? result.detail
              .map(
                (item: { loc?: string[]; msg?: string }) =>
                  `${item.loc?.slice(1).join(" ") || "Field"}: ${item.msg || "Invalid value"}`,
              )
              .join(". ")
          : "This operation could not be completed.",
      response.status,
    );
  }
  return result as T;
}
export function post<T>(path: string, body: unknown = {}) {
  return request<T>(path, { method: "POST", body: JSON.stringify(body) });
}
export function errorMessage(e: unknown) {
  return e instanceof Error
    ? e.message
    : "Something went wrong. Please try again.";
}
export function date(value: string) {
  return new Date(value).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function stateLabel(value: string) {
  return (
    (
      {
        NEW: "Received",
        IN_REVIEW: "Under review",
        FOLLOW_UP: "Follow-up",
        APPROVED: "Reviewed",
        REJECTED: "Not reportable",
        SUBMITTED: "Submitted",
        CLOSED: "Closed",
      } as Record<string, string>
    )[value] || value.replaceAll("_", " ")
  );
}

export interface ResearchSite {
  id: string;
  name: string;
  site_code: string;
  city: string;
  support_phone: string;
  support_email: string;
  active: boolean;
  is_primary: boolean;
}

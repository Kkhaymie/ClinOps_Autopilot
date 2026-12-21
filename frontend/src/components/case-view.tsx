"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  RefreshCw,
  ShieldCheck,
  Clock,
  CheckCircle2,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { analysisLabel, distressEvidence } from "@/lib/assessment";
import { Detail, date, errorMessage, post, request } from "@/lib/portal";
import { Shell } from "./shell";
import { Badge, ErrorBox, FilePreview, Loading } from "./ui";
import { ReportComposer } from "./report-composer";
const transitions: Record<string, string[]> = {
  NEW: ["IN_REVIEW", "REJECTED"],
  IN_REVIEW: ["FOLLOW_UP", "APPROVED", "REJECTED"],
  FOLLOW_UP: ["IN_REVIEW", "APPROVED", "REJECTED"],
  APPROVED: ["SUBMITTED", "CLOSED", "FOLLOW_UP"],
  SUBMITTED: ["CLOSED", "FOLLOW_UP"],
  REJECTED: ["IN_REVIEW"],
  CLOSED: ["FOLLOW_UP"],
};
const actionLabels: Record<string, string> = {
  IN_REVIEW: "Start review",
  FOLLOW_UP: "Request follow-up",
  APPROVED: "Approve assessment",
  REJECTED: "Mark not reportable",
  SUBMITTED: "Record submission",
  CLOSED: "Close case",
};
export function CaseView({ id }: { id: string }) {
  const { member } = useAuth();
  const participant = member?.role === "participant";
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    severity: "Unassessed",
    category: "Unassessed",
    urgency: "Unassessed",
    symptoms: "",
    expectedness: "Unknown",
    notes: "",
    reply: "",
    regulatory_deadline: "",
    deadline_reason: "",
    deadline_rule_version: "",
    submission_reference: "",
  });
  const [guidance, setGuidance] = useState<
    { id: string; title: string; body: string; version: string }[]
  >([]);
  const [criteria, setCriteria] = useState<string[]>([]);
  const load = useCallback(async () => {
    try {
      const r = await request<Detail>(`/cases/${id}`);
      setDetail(r);
      if (r.case.trial_id) {
        const g = await request<{
          data: { id: string; title: string; body: string; version: string }[];
        }>(`/guidance?trial_id=${r.case.trial_id}`);
        setGuidance(g.data);
      }
      setForm((f) => ({
        ...f,
        severity: r.case.severity || "Unassessed",
        category: r.case.category || "Unassessed",
        urgency: r.case.urgency || "Unassessed",
        symptoms: r.case.symptoms?.join(", ") || "",
        expectedness: r.case.expectedness || "Unknown",
        regulatory_deadline: r.case.regulatory_deadline
          ? new Date(
              new Date(r.case.regulatory_deadline).getTime() -
                new Date(r.case.regulatory_deadline).getTimezoneOffset() *
                  60000,
            )
              .toISOString()
              .slice(0, 16)
          : "",
        deadline_reason: r.case.deadline_reason || "",
        deadline_rule_version: r.case.deadline_rule_version || "",
      }));
      setCriteria(r.case.seriousness_criteria || []);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);
  useEffect(() => {
    if (!member || member.must_change_password) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [member, load]);
  async function action(state: string) {
    if (!detail) return;
    setBusy(true);
    setError("");
    try {
      const { regulatory_deadline, ...fields } = form;
      await post(`/cases/${id}/decision`, {
        expected_version: detail.case.version,
        state,
        ...fields,
        symptoms: form.symptoms
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        seriousness_criteria: criteria,
        ...(regulatory_deadline
          ? { regulatory_deadline: new Date(regulatory_deadline).toISOString() }
          : {}),
        submission_reference: form.submission_reference || undefined,
      });
      setForm((f) => ({ ...f, reply: "", notes: "" }));
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function replyOnly() {
    if (!detail || !form.reply.trim()) return;
    setBusy(true);
    setError("");
    try {
      await post(`/cases/${id}/reply`, {
        expected_version: detail.case.version,
        body: form.reply,
      });
      setForm((f) => ({ ...f, reply: "" }));
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function downloadRecord() {
    try {
      const record = await request(`/cases/${id}/export`);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(record, null, 2)], {
          type: "application/json",
        }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `clinops-case-${id}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  function field(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }
  const ca = detail?.case;
  const assessment = ca?.ai_assessment;
  const distressQuotes = distressEvidence(
    assessment,
    (detail?.messages || [])
      .filter((message) => message.direction === "inbound")
      .flatMap((message) => [message.body || "", message.transcript || ""]),
  );
  return (
    <Shell
      title={
        participant ? "Your report" : `Case ${id.slice(0, 8).toUpperCase()}`
      }
      eyebrow={participant ? "YOUR CARE CONNECTION" : "CASE WORKSPACE"}
      description={
        participant
          ? "Your update is safely recorded. Messages from your care team will appear below."
          : "Review the source, make a decision, and keep a clear record of the next step."
      }
    >
      <div className="toolbar">
        <Link
          className="text-btn"
          href={participant ? "/participant/reports" : "/dashboard"}
        >
          <ArrowLeft size={17} /> {participant ? "My reports" : "All cases"}
        </Link>
        <button className="btn btn-outline" onClick={() => void load()}>
          <RefreshCw size={16} /> Refresh
        </button>
        {!participant && (
          <button
            className="btn btn-outline"
            onClick={() => void downloadRecord()}
          >
            Download case record
          </button>
        )}
      </div>
      <ErrorBox message={error} />
      {!detail && !error ? (
        <Loading />
      ) : (
        detail && (
          <>
            <div className="case-banner">
              <span>
                <CheckCircle2 size={19} />{" "}
                {participant
                  ? "Report received securely"
                  : `Received ${date(ca!.first_received_at || ca!.created_at)}`}
              </span>
              {detail.site && <span>{detail.site.name}</span>}
              <Badge value={ca!.state} />
              {!participant && <Badge value={ca!.severity || "Unassessed"} />}
            </div>
            <div
              className={`case-grid ${participant ? "case-grid-participant" : ""}`}
            >
              <section className="panel conversation">
                <div className="section-heading">
                  <h2>
                    {participant
                      ? "Your conversation"
                      : "Original reports & replies"}
                  </h2>
                  <span className="small-muted">
                    {detail.messages.length} messages
                  </span>
                </div>
                <div className="message-thread">
                  {detail.messages.map((m) => (
                    <article
                      key={m.id}
                      className={`message message-${m.direction}`}
                    >
                      <div className="message-meta">
                        <strong>
                          {m.direction === "outbound"
                            ? m.response_kind === "receipt"
                              ? "Automatic receipt"
                              : "Care team"
                            : participant
                              ? "You"
                              : "Participant"}
                        </strong>
                        <span>
                          {date(m.created_at)}
                          {m.channel && ` • ${m.channel}`}
                        </span>
                      </div>
                      {m.body && <p>{m.body}</p>}
                      {m.transcript && !participant && (
                        <div className="transcript">
                          <strong>
                            Machine transcription — verify against the source
                          </strong>
                          <p>{m.transcript}</p>
                        </div>
                      )}
                      {m.clinops_attachments?.map((f) => (
                        <FilePreview key={f.id} file={f} />
                      ))}
                    </article>
                  ))}
                </div>
                {participant && (
                  <div className="followup">
                    <h3>Anything changed?</h3>
                    <p className="subtitle">
                      Add new details here. Every update is preserved for your
                      care team.
                    </p>
                    <ReportComposer caseId={id} onSent={() => void load()} />
                  </div>
                )}
              </section>
              {!participant && (
                <aside className="case-review">
                  <section className="panel assessment-panel">
                    <p className="eyebrow">ASSISTED REVIEW</p>
                    <h2>AI suggestions</h2>
                    <Badge
                      value={analysisLabel(
                        ca!.assessment_state,
                        Boolean(assessment),
                      )}
                    />
                    {assessment ? (
                      <>
                        <p>{assessment.summary}</p>
                        <div className="suggestion-tags">
                          <Badge value={assessment.severity} />
                          <Badge value={assessment.urgency} />
                        </div>
                        {assessment.uncertainties?.length > 0 && (
                          <div className="warning">
                            <strong>Needs verification</strong>
                            <ul>
                              {assessment.uncertainties.map((x, i) => (
                                <li key={i}>{x}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {distressQuotes.length > 0 && (
                          <div className="warning">
                            <strong>
                              Possible emotional distress · verify with the
                              participant
                            </strong>
                            <p>Supporting report or transcript wording:</p>
                            {distressQuotes.map((quote) => (
                              <blockquote key={quote}>{quote}</blockquote>
                            ))}
                          </div>
                        )}
                        {assessment.medicine_mentions?.length > 0 && (
                          <p>
                            <strong>Medicine mentions:</strong>{" "}
                            {assessment.medicine_mentions.join(", ")}
                          </p>
                        )}
                      </>
                    ) : (
                      <p>
                        {ca!.assessment_state === "QUEUED" ||
                        !ca!.assessment_state
                          ? "Analysis is queued. You can review the original report immediately."
                          : "Automated analysis is unavailable for this report. Review the original report and complete the human assessment. Failed analysis jobs can be retried in Operations."}
                      </p>
                    )}
                    <div className="privacy-note">
                      <ShieldCheck size={16} />
                      <p>
                        Suggestions support your review. Your assessment is the
                        source of the final decision.
                      </p>
                    </div>
                  </section>
                  <section className="panel decision-panel">
                    <h2>Human assessment</h2>
                    <div className="form-grid">
                      <label>
                        Severity
                        <select
                          value={form.severity}
                          onChange={(e) => field("severity", e.target.value)}
                        >
                          {[
                            "Unassessed",
                            "Mild",
                            "Moderate",
                            "Severe",
                            "Life-threatening",
                          ].map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Urgency
                        <select
                          value={form.urgency}
                          onChange={(e) => field("urgency", e.target.value)}
                        >
                          {[
                            "Unassessed",
                            "Routine",
                            "Same-day",
                            "Urgent",
                            "Emergency",
                          ].map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Category
                        <select
                          value={form.category}
                          onChange={(e) => field("category", e.target.value)}
                        >
                          {[
                            "Unassessed",
                            "AE",
                            "SAE",
                            "Protocol-Deviation",
                            "Inquiry",
                            "Non-reportable",
                          ].map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Expectedness
                        <select
                          value={form.expectedness}
                          onChange={(e) =>
                            field("expectedness", e.target.value)
                          }
                        >
                          {["Unknown", "Expected", "Unexpected"].map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label>
                      Symptoms, separated by commas
                      <input
                        value={form.symptoms}
                        onChange={(e) => field("symptoms", e.target.value)}
                      />
                    </label>
                    <fieldset>
                      <legend>Seriousness criteria</legend>
                      <div className="checkboxes">
                        {[
                          "death",
                          "life_threatening",
                          "hospitalisation",
                          "disability",
                          "congenital_anomaly",
                          "medically_important",
                        ].map((s) => (
                          <label key={s}>
                            <input
                              type="checkbox"
                              checked={criteria.includes(s)}
                              onChange={() =>
                                setCriteria(
                                  criteria.includes(s)
                                    ? criteria.filter((c) => c !== s)
                                    : [...criteria, s],
                                )
                              }
                            />
                            {s.replaceAll("_", " ")}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <details>
                      <summary>
                        <Clock size={16} /> Reporting deadline & submission
                      </summary>
                      <label>
                        Deadline (your local time)
                        <input
                          type="datetime-local"
                          value={form.regulatory_deadline}
                          onChange={(e) =>
                            field("regulatory_deadline", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Rule / protocol version
                        <input
                          value={form.deadline_rule_version}
                          onChange={(e) =>
                            field("deadline_rule_version", e.target.value)
                          }
                          placeholder="Validated protocol or reporting rule reference"
                        />
                      </label>
                      <label>
                        Deadline reason
                        <input
                          value={form.deadline_reason}
                          onChange={(e) =>
                            field("deadline_reason", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Submission reference / receipt identifier
                        <input
                          value={form.submission_reference}
                          onChange={(e) =>
                            field("submission_reference", e.target.value)
                          }
                          placeholder="Required when recording a submission"
                        />
                      </label>
                    </details>
                    <label>
                      Review notes
                      <textarea
                        rows={3}
                        value={form.notes}
                        onChange={(e) => field("notes", e.target.value)}
                        placeholder="Your reasoning, action and next step"
                      />
                    </label>
                    <label>
                      Message to participant
                      <textarea
                        rows={4}
                        value={form.reply}
                        onChange={(e) => field("reply", e.target.value)}
                        placeholder="Review your wording before sending. It is saved in the portal and queued for the participant’s connected channel."
                      />
                    </label>
                    <div className="draft-actions">
                      {assessment?.response_draft && (
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() =>
                            field("reply", assessment.response_draft!)
                          }
                        >
                          Use AI draft · review before sending
                        </button>
                      )}
                      {guidance.length > 0 && (
                        <select
                          aria-label="Use approved study guidance"
                          value=""
                          onChange={(e) => {
                            const g = guidance.find(
                              (g) => g.id === e.target.value,
                            );
                            if (g) field("reply", g.body);
                          }}
                        >
                          <option value="">Use approved study guidance…</option>
                          {guidance.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.title} · {g.version}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        className="btn btn-outline"
                        disabled={busy || !form.reply.trim()}
                        onClick={() => void replyOnly()}
                      >
                        Approve & send reply
                      </button>
                    </div>
                    <p className="field-hint">
                      Check symptoms and study guidance before giving advice.
                      USSD and voice reports require a phone follow-up.
                    </p>
                    <div className="decision-actions">
                      {(transitions[ca!.state] || []).map((s) => (
                        <button
                          key={s}
                          disabled={busy}
                          onClick={() => void action(s)}
                          className={`btn ${s === "APPROVED" || s === "IN_REVIEW" ? "btn-primary" : "btn-outline"}`}
                        >
                          {busy ? "Saving…" : actionLabels[s]}
                        </button>
                      ))}
                    </div>
                    <small>
                      Changes are recorded together. A newer decision from
                      another reviewer must be reloaded first.
                    </small>
                  </section>
                </aside>
              )}
            </div>
            {!participant && !!detail.deliveries?.length && (
              <section className="panel delivery-log">
                <h2>Response delivery history</h2>
                <p className="field-hint">
                  Accepted means the provider accepted the message; it does not
                  confirm that the participant read it.
                </p>
                {detail.deliveries.map((d) => (
                  <article key={d.id}>
                    <strong>
                      {d.purpose === "receipt"
                        ? "Automatic receipt"
                        : d.purpose === "staff_alert"
                          ? "Staff alert"
                          : "Reviewed reply"}{" "}
                      · {d.channel}
                    </strong>
                    <p>{d.body}</p>
                    <Badge
                      value={
                        d.state === "failed" ? "Failed" : d.delivery_status
                      }
                    />
                    <small>
                      {" "}
                      {date(d.created_at)} {d.last_error}
                    </small>
                  </article>
                ))}
              </section>
            )}
            {!participant && (
              <section className="panel audit-panel">
                <h2>Case activity</h2>
                <div className="audit-list">
                  {detail.audit.map((a) => (
                    <div key={a.id}>
                      <span className="timeline-dot" />
                      <strong>{a.action.replaceAll("_", " ")}</strong>
                      <time>{date(a.created_at)}</time>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )
      )}
    </Shell>
  );
}

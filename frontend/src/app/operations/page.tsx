"use client";
import { ChannelPreferences } from "@/components/channel-preferences";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ArrowUpRight, Link2, Bell } from "lucide-react";
import { useAuth } from "@/lib/auth";
import {
  Operations,
  Participant,
  Unmatched,
  date,
  errorMessage,
  post,
  request,
} from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox, Modal } from "@/components/ui";
export default function OperationsPage() {
  const { member } = useAuth();
  const [data, setData] = useState<Operations | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [selected, setSelected] = useState<Unmatched | null>(null);
  const [participant, setParticipant] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!member || member.role === "participant" || member.must_change_password)
      return;
    try {
      const [ops, people] = await Promise.all([
        request<Operations>("/operations"),
        request<{ data: Participant[] }>("/participants"),
      ]);
      setData(ops);
      setParticipants(people.data);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [member]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    const t = setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [load]);
  async function link(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await post(`/unmatched/${selected!.id}/link`, {
        participant_id: participant,
      });
      setSelected(null);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell
      title="Nothing falls through the gaps"
      eyebrow="OPERATIONS"
      description="Review unmatched reports, processing failures, and delivery status."
    >
      <div className="toolbar">
        <span>Organisation-specific operations</span>
        <button className="btn btn-outline" onClick={() => void load()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      <ErrorBox message={error} />
      <div className="operations-grid">
        <section className="panel">
          <div className="section-heading">
            <h2>Care team alerts</h2>
            <Bell size={19} />
          </div>
          {!data?.notifications.length ? (
            <Empty
              title="No alerts yet"
              description="Priority cases and deadline alerts will appear here."
            />
          ) : (
            <div className="notification-list">
              {data.notifications.map((n) => (
                <Link
                  href={n.case_id ? `/cases/${n.case_id}` : "/operations"}
                  key={n.id}
                >
                  <span className="notification-dot" />
                  <div>
                    <strong>{n.title}</strong>
                    <p>{n.body}</p>
                    <small>{date(n.created_at)}</small>
                  </div>
                  <ArrowUpRight size={17} />
                </Link>
              ))}
            </div>
          )}
        </section>
        <section className="panel">
          <div className="section-heading">
            <h2>Unmatched reports</h2>
            <Badge value={String(data?.unmatched.length || 0)} />
          </div>
          {!data?.unmatched.length ? (
            <Empty
              title="No unmatched reports"
              description="Messages from unknown contacts are preserved here for review."
            />
          ) : (
            <div className="notification-list">
              {data.unmatched.map((r) => (
                <div className="unmatched-row" key={r.id}>
                  <strong>{r.sender}</strong>
                  <p>
                    {r.body ||
                      "Media-only report; inspect the organisation provider account."}
                  </p>
                  <small>
                    {date(r.created_at)} • {r.media.length} attachments •{" "}
                    {r.state}
                  </small>
                  {r.last_error && <p>{r.last_error}</p>}
                  {r.state === "failed" && (
                    <button
                      className="text-btn"
                      onClick={() =>
                        void post(`/queues/ingress/${r.id}/retry`)
                          .then(load)
                          .catch((e) => setError(errorMessage(e)))
                      }
                    >
                      Retry intake
                    </button>
                  )}
                  <button
                    className="btn btn-outline"
                    onClick={() => {
                      setSelected(r);
                      setParticipant("");
                    }}
                  >
                    <Link2 size={15} /> Link participant
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      <section className="panel job-panel">
        <h2>Processing queue</h2>
        <p className="subtitle">
          Reports stay stored even when analysis needs to be retried.
        </p>
        {!data?.jobs.length ? (
          <Empty
            title="No pending processing"
            description="Queued, running, and failed jobs appear here."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Case</th>
                  <th>State</th>
                  <th>Attempts</th>
                  <th>Detail</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {data.jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <Link className="text-link" href={`/cases/${j.case_id}`}>
                        #{j.case_id.slice(0, 8)}
                      </Link>
                    </td>
                    <td>
                      <Badge value={j.state} />
                    </td>
                    <td>{j.attempts} / 5</td>
                    <td>{j.last_error || "Waiting for processing"}</td>
                    <td>
                      {j.state === "failed" && (
                        <button
                          className="text-btn"
                          onClick={() =>
                            void post(`/jobs/${j.id}/retry`)
                              .then(load)
                              .catch((e) => setError(errorMessage(e)))
                          }
                        >
                          Retry analysis
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel job-panel">
        <h2>External delivery queue</h2>
        <p className="subtitle">
          A provider receipt confirms acceptance, not that someone has read the
          message.
        </p>
        {!data?.deliveries.length ? (
          <Empty
            title="No pending external deliveries"
            description="Participants receive care team messages directly in their portal."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {data.deliveries.map((j) => (
                  <tr key={j.id}>
                    <td>#{j.case_id?.slice(0, 8)}</td>
                    <td>
                      <Badge value={j.state} />
                    </td>
                    <td>{j.attempts}</td>
                    <td>
                      {j.last_error || "Awaiting provider confirmation"}
                      {j.state === "failed" && (
                        <button
                          className="text-btn"
                          onClick={() =>
                            void (
                              j.last_error?.includes("uncertain") &&
                              !window.confirm(
                                "Check this message in the provider dashboard first. Has the provider confirmed it was NOT accepted? Only continue if it was not sent.",
                              )
                                ? Promise.resolve()
                                : post(`/queues/deliveries/${j.id}/retry`, {
                                    confirmed_not_accepted:
                                      j.last_error?.includes("uncertain") ||
                                      false,
                                  })
                            )
                              .then(load)
                              .catch((e) => setError(errorMessage(e)))
                          }
                        >
                          Retry delivery
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {selected && (
        <Modal
          title="Connect report to a participant"
          onClose={() => setSelected(null)}
        >
          <p>
            Confirm the sender’s identity with your care team before linking
            their report. The original report remains recorded.
          </p>
          <form onSubmit={link}>
            <label>
              Participant
              <select
                required
                value={participant}
                onChange={(e) => setParticipant(e.target.value)}
              >
                <option value="">Choose participant</option>
                {participants.map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.participant_code} • {p.clinops_memberships?.full_name}
                  </option>
                ))}
              </select>
            </label>
            <ErrorBox message={error} />
            <button className="btn btn-primary btn-full" disabled={busy}>
              {busy ? "Linking…" : "Link & queue report"}
            </button>
          </form>
        </Modal>
      )}
      <ChannelPreferences />
    </Shell>
  );
}

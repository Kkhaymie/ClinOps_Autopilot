"use client";
import { useCallback, useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Signal, date, errorMessage, post, request } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox, Modal } from "@/components/ui";
export default function Signals() {
  const { member } = useAuth();
  const [data, setData] = useState<Signal[]>([]);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Signal | null>(null);
  const [state, setState] = useState("INVESTIGATING");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!member || member.role === "participant" || member.must_change_password)
      return;
    try {
      setData((await request<{ data: Signal[] }>("/signals")).data);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [member]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await post(`/signals/${selected!.id}`, { state, notes });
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
      title="Look beyond the individual report"
      eyebrow="SAFETY SIGNALS"
      description="Exploratory symptom clusters from human-reviewed cases, ready for clinical investigation."
    >
      <div className="integration-intro">
        <Activity size={24} />
        <p>
          Three or more participants reporting the same normalised symptom
          within 72 hours can create a signal. A cluster is a prompt to
          investigate; it does not establish a drug-related cause.
        </p>
      </div>
      <ErrorBox message={error} />
      {!data.length ? (
        <Empty
          title="No symptom clusters detected"
          description="Signals appear when matching symptoms occur across reviewed participant cases."
        />
      ) : (
        <div className="signal-grid">
          {data.map((s) => (
            <section className="panel signal-card" key={s.id}>
              <div className="section-heading">
                <span className="large-icon">
                  <Activity />
                </span>
                <Badge value={s.state} />
              </div>
              <h2>{s.symptom}</h2>
              <div className="signal-count">
                <strong>{s.participant_ids.length}</strong>
                <span>participants</span>
              </div>
              <p>
                {s.case_ids.length} reviewed cases • {date(s.created_at)}
              </p>
              {s.notes && <p>{s.notes}</p>}
              <button
                className="btn btn-outline btn-full"
                onClick={() => {
                  setSelected(s);
                  setNotes(s.notes || "");
                  setState("INVESTIGATING");
                }}
              >
                Review signal
              </button>
            </section>
          ))}
        </div>
      )}
      {selected && (
        <Modal title="Record signal review" onClose={() => setSelected(null)}>
          <form onSubmit={save}>
            <label>
              Status
              <select value={state} onChange={(e) => setState(e.target.value)}>
                {["INVESTIGATING", "DISMISSED", "CLOSED"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Investigation notes
              <textarea
                required
                rows={5}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <ErrorBox message={error} />
            <button className="btn btn-primary btn-full" disabled={busy}>
              {busy ? "Saving…" : "Save review"}
            </button>
          </form>
        </Modal>
      )}
    </Shell>
  );
}

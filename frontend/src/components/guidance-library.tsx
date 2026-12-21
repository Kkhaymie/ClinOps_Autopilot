"use client";
import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/lib/auth";
import { request, post, errorMessage, Study } from "@/lib/portal";
import { ErrorBox, Modal } from "./ui";
type Guidance = {
  id: string;
  title: string;
  body: string;
  version: string;
  trial_id: string;
};
export function GuidanceLibrary() {
  const { member } = useAuth();
  const [rows, setRows] = useState<Guidance[]>([]),
    [studies, setStudies] = useState<Study[]>([]),
    [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [form, setForm] = useState({
    trial_id: "",
    title: "",
    body: "",
    version: "",
    clinical_approval_confirmed: false,
  });
  const load = useCallback(async () => {
    if (!member || member.role !== "admin" || member.must_change_password)
      return;
    try {
      const [g, t] = await Promise.all([
        request<{ data: Guidance[] }>("/guidance"),
        request<{ data: Study[] }>("/studies"),
      ]);
      setRows(g.data);
      setStudies(t.data);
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
      await post("/guidance", form);
      setShow(false);
      setForm({
        trial_id: "",
        title: "",
        body: "",
        version: "",
        clinical_approval_confirmed: false,
      });
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel small-panel">
      <p className="eyebrow">CONSISTENT, REVIEWED RESPONSES</p>
      <h2>Study guidance library</h2>
      <p>
        Store wording approved by the study clinical lead. Staff can insert it
        into a case reply, check that it applies, and approve sending.
      </p>
      <ErrorBox message={error} />
      {rows.map((g) => (
        <details key={g.id}>
          <summary>
            {g.title} · {g.version}
          </summary>
          <p>{g.body}</p>
          <button
            className="text-btn danger-text"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await post(`/guidance/${g.id}/retire`);
                await load();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Retire this version
          </button>
        </details>
      ))}
      <button
        className="btn btn-outline"
        onClick={() => {
          setError("");
          setShow(true);
        }}
      >
        Add approved wording
      </button>
      {show && (
        <Modal
          title="Add approved study guidance"
          onClose={() => setShow(false)}
        >
          <form onSubmit={save}>
            <label>
              Study
              <select
                required
                value={form.trial_id}
                onChange={(e) => setForm({ ...form, trial_id: e.target.value })}
              >
                <option value="">Choose a study</option>
                {studies.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Title
              <input
                required
                minLength={2}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label>
              Protocol / guidance version
              <input
                required
                value={form.version}
                onChange={(e) => setForm({ ...form, version: e.target.value })}
              />
            </label>
            <label>
              Approved wording
              <textarea
                required
                minLength={10}
                rows={6}
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
              />
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                required
                checked={form.clinical_approval_confirmed}
                onChange={(e) =>
                  setForm({
                    ...form,
                    clinical_approval_confirmed: e.target.checked,
                  })
                }
              />{" "}
              The study clinical lead has approved this wording.
            </label>
            <ErrorBox message={error} />
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save approved version"}
            </button>
          </form>
        </Modal>
      )}
    </section>
  );
}

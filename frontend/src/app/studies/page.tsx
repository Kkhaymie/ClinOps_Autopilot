"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FlaskConical, Plus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Study, ResearchSite, errorMessage, post, request } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox, Modal } from "@/components/ui";
const empty = {
  name: "",
  drug_name: "",
  protocol_reference: "",
  sponsor_name: "",
  cro_name: "",
  site_ids: [] as string[],
};
export default function Studies() {
  const { member } = useAuth();
  const [rows, setRows] = useState<Study[]>([]),
    [sites, setSites] = useState<ResearchSite[]>([]),
    [show, setShow] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [form, setForm] = useState(empty);
  const load = useCallback(async () => {
    if (!member || member.must_change_password) return;
    try {
      const [r, s] = await Promise.all([
        request<{ data: Study[] }>("/studies"),
        request<{ data: ResearchSite[] }>("/sites"),
      ]);
      setRows(r.data);
      setSites(s.data);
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
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!form.site_ids.length) {
      setError("Choose at least one research site");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await post("/studies", form);
      setShow(false);
      setForm(empty);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function connect(study: string, site: string) {
    if (!site) return;
    setBusy(true);
    try {
      await post(`/studies/${study}/sites`, { site_id: site });
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell
      title="Studies"
      description="One organisation, multiple studies and research sites. Keep participants connected to the right protocol and site team."
    >
      <div className="toolbar">
        <span>{rows.length} studies</span>
        {member?.role === "admin" && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setForm({
                ...empty,
                site_ids: sites
                  .filter((s) => s.active && s.is_primary)
                  .map((s) => s.id),
              });
              setShow(true);
              setError("");
            }}
          >
            <Plus size={17} /> Create study
          </button>
        )}
      </div>
      <ErrorBox message={error} />
      {!rows.length ? (
        <Empty
          title="Start with a study"
          description="Create a study and connect the sites that enrol its participants."
        />
      ) : (
        <div className="study-grid">
          {rows.map((t) => (
            <section className="panel study-card" key={t.id}>
              <span className="large-icon">
                <FlaskConical />
              </span>
              <Badge value={t.active ? "Active" : "Inactive"} />
              <h2>{t.name}</h2>
              <p>{t.drug_name || "Study intervention not specified"}</p>
              {t.sponsor_name && (
                <p className="field-hint">Sponsor: {t.sponsor_name}</p>
              )}
              {t.cro_name && <p className="field-hint">CRO: {t.cro_name}</p>}
              <div className="study-reference">
                <span>PROTOCOL REFERENCE</span>
                <p>{t.protocol_reference || "No reference recorded"}</p>
              </div>
              <h3>Connected research sites</h3>
              {(t.site_ids || []).map((id) => (
                <p className="field-hint" key={id}>
                  {sites.find((s) => s.id === id)?.name || "Research site"}
                </p>
              ))}
              {member?.role === "admin" && (
                <label>
                  Connect another site
                  <select
                    disabled={busy}
                    value=""
                    onChange={(e) => void connect(t.id, e.target.value)}
                  >
                    <option value="">Choose a research site…</option>
                    {sites
                      .filter((s) => s.active && !t.site_ids?.includes(s.id))
                      .map((s) => (
                        <option value={s.id} key={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </section>
          ))}
        </div>
      )}
      {show && (
        <Modal title="Create a study" onClose={() => setShow(false)}>
          <form onSubmit={create}>
            <label>
              Study name
              <input
                required
                minLength={2}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              Study intervention / drug
              <input
                value={form.drug_name}
                onChange={(e) =>
                  setForm({ ...form, drug_name: e.target.value })
                }
              />
            </label>
            <label>
              Protocol reference / version
              <input
                value={form.protocol_reference}
                onChange={(e) =>
                  setForm({ ...form, protocol_reference: e.target.value })
                }
              />
            </label>
            <div className="form-grid">
              <label>
                Sponsor name (optional)
                <input
                  value={form.sponsor_name}
                  onChange={(e) =>
                    setForm({ ...form, sponsor_name: e.target.value })
                  }
                />
              </label>
              <label>
                CRO name (optional)
                <input
                  value={form.cro_name}
                  onChange={(e) =>
                    setForm({ ...form, cro_name: e.target.value })
                  }
                />
              </label>
            </div>
            <fieldset className="site-choice">
              <legend>Participating research sites</legend>
              {sites
                .filter((s) => s.active)
                .map((s) => (
                  <label className="check-label" key={s.id}>
                    <input
                      type="checkbox"
                      checked={form.site_ids.includes(s.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          site_ids: e.target.checked
                            ? [...form.site_ids, s.id]
                            : form.site_ids.filter((id) => id !== s.id),
                        })
                      }
                    />
                    {s.name}
                  </label>
                ))}
              <Link className="text-link" href="/sites">
                Manage research sites →
              </Link>
            </fieldset>
            <ErrorBox message={error} />
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Creating…" : "Create study"}
            </button>
          </form>
        </Modal>
      )}
    </Shell>
  );
}

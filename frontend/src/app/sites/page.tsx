"use client";
import { useCallback, useEffect, useState } from "react";
import { MapPin, Plus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { ResearchSite, request, post, errorMessage } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Modal, ErrorBox, Badge, Empty } from "@/components/ui";
const blank = {
  name: "",
  site_code: "",
  city: "",
  support_phone: "",
  support_email: "",
  active: true,
};
export default function Sites() {
  const { member } = useAuth();
  const [rows, setRows] = useState<ResearchSite[]>([]),
    [editing, setEditing] = useState<string | null>(null),
    [show, setShow] = useState(false),
    [form, setForm] = useState(blank),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!member || member.must_change_password) return;
    try {
      setRows((await request<{ data: ResearchSite[] }>("/sites")).data);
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
    setError("");
    try {
      await post(editing ? `/sites/${editing}` : "/sites", form);
      setShow(false);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell
      title="Research sites"
      description={
        member?.access_scope === "site" && member.role !== "admin"
          ? "The sites assigned to you. Participants and reports are limited to these sites."
          : "Connect the places that enrol participants and provide clinical follow-up."
      }
    >
      <div className="toolbar">
        <span>{rows.length} research sites</span>
        {member?.role === "admin" && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setForm(blank);
              setEditing(null);
              setError("");
              setShow(true);
            }}
          >
            <Plus size={17} /> Add research site
          </button>
        )}
      </div>
      <ErrorBox message={error} />
      {!rows.length ? (
        <Empty
          title="No assigned research sites"
          description="Ask your organisation administrator to assign your sites."
        />
      ) : (
        <div className="study-grid">
          {rows.map((site) => (
            <section className="panel study-card" key={site.id}>
              <span className="large-icon">
                <MapPin />
              </span>
              <Badge value={site.active ? "Active" : "Inactive"} />
              <h2>{site.name}</h2>
              <p>{site.city || "Location not specified"}</p>
              <p className="field-hint">
                Site reference: {site.site_code}
                {site.is_primary ? " · Primary site" : ""}
              </p>
              {site.support_phone && (
                <p>Study team phone: {site.support_phone}</p>
              )}
              {site.support_email && (
                <p>Study team email: {site.support_email}</p>
              )}
              {member?.role === "admin" && (
                <button
                  className="text-btn"
                  onClick={() => {
                    setEditing(site.id);
                    setForm({
                      name: site.name,
                      site_code: site.site_code,
                      city: site.city,
                      support_phone: site.support_phone,
                      support_email: site.support_email,
                      active: site.active,
                    });
                    setError("");
                    setShow(true);
                  }}
                >
                  Edit site details
                </button>
              )}
            </section>
          ))}
        </div>
      )}
      {show && (
        <Modal
          title={editing ? "Edit research site" : "Add research site"}
          onClose={() => setShow(false)}
        >
          <form onSubmit={save}>
            <label>
              Site name
              <input
                required
                minLength={2}
                maxLength={200}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              Site reference
              <input
                required
                minLength={2}
                maxLength={40}
                pattern="[A-Za-z0-9._\-]+"
                value={form.site_code}
                onChange={(e) =>
                  setForm({ ...form, site_code: e.target.value })
                }
                placeholder="e.g. LAGOS-01"
              />
            </label>
            <label>
              City / location
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
              />
            </label>
            <div className="form-grid">
              <label>
                Study team phone
                <input
                  type="tel"
                  value={form.support_phone}
                  onChange={(e) =>
                    setForm({ ...form, support_phone: e.target.value })
                  }
                />
              </label>
              <label>
                Study team email
                <input
                  type="email"
                  value={form.support_email}
                  onChange={(e) =>
                    setForm({ ...form, support_email: e.target.value })
                  }
                />
              </label>
            </div>
            {editing && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) =>
                    setForm({ ...form, active: e.target.checked })
                  }
                />{" "}
                Active research site
              </label>
            )}
            <ErrorBox message={error} />
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save research site"}
            </button>
          </form>
        </Modal>
      )}
    </Shell>
  );
}

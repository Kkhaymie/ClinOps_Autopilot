"use client";
import { useCallback, useEffect, useState } from "react";
import {
  Mail,
  MessageCircle,
  Phone,
  Send,
  Plus,
  Plug,
  Copy,
  Radio,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import {
  BASE,
  ResearchSite,
  Integration,
  errorMessage,
  post,
  request,
} from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox, Modal } from "@/components/ui";
const icons = {
  email: Mail,
  whatsapp: MessageCircle,
  sms: MessageCircle,
  telegram: Send,
  voice: Phone,
  ussd: Radio,
};
export default function Integrations() {
  const { member, organisation } = useAuth();
  const [data, setData] = useState<Integration[]>([]);
  const [sites, setSites] = useState<ResearchSite[]>([]);
  const [show, setShow] = useState(false);
  const [editing, setEditing] = useState<Integration | null>(null);
  const [details, setDetails] = useState({ label: "", public_address: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    site_id: "",
    provider: "email",
    label: "",
    secret_env: "",
    account_identifier: "",
    enabled: false,
    adapter: "gateway",
    public_address: "",
  });
  const load = useCallback(async () => {
    if (member?.role !== "admin" || member.must_change_password) return;
    try {
      const [r, s] = await Promise.all([
        request<{ data: Integration[] }>("/integrations"),
        request<{ data: ResearchSite[] }>("/sites"),
      ]);
      setData(r.data);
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
    setBusy(true);
    try {
      await post("/integrations", { ...form, site_id: form.site_id || null });
      setShow(false);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(id: string) {
    try {
      await post(`/integrations/${id}/toggle`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <Shell
      title="Connected reporting channels"
      description="Let participants reach you through the channels available to them."
    >
      <div className="integration-intro">
        <Plug size={24} />
        <div>
          <h3>One organisation. One reporting history.</h3>
          <p>
            Each connector has its own authenticated endpoint. External reports
            are saved before analysis; unmatched senders stay available for
            staff review.
          </p>
        </div>
      </div>
      <div className="toolbar">
        <span>{data.length} configured channels</span>
        <button
          className="btn btn-primary"
          onClick={() => {
            setForm({
              ...form,
              secret_env: `CLINOPS_${organisation?.id.replaceAll("-", "").toUpperCase()}_${form.provider.toUpperCase()}`,
            });
            setShow(true);
          }}
        >
          <Plus size={17} /> Add channel
        </button>
      </div>
      <ErrorBox message={error} />
      {!data.length ? (
        <Empty
          title="Connect when you’re ready"
          description="Participants can report directly in their portal. Add external channels to support existing workflows."
        />
      ) : (
        <div className="integration-grid">
          {data.map((i) => {
            const Icon = icons[i.provider as keyof typeof icons];
            return (
              <section className="panel integration-card" key={i.id}>
                <div className="section-heading">
                  <span className="large-icon">
                    <Icon />
                  </span>
                  <Badge
                    value={
                      i.enabled && i.configured
                        ? "Configured · verify delivery"
                        : i.configured
                          ? "Ready"
                          : "Needs configuration"
                    }
                  />
                </div>
                <h2>{i.label}</h2>
                <p className="field-hint">
                  {i.site_id
                    ? sites.find((s) => s.id === i.site_id)?.name
                    : "Shared organisation channel"}
                </p>
                <p className="small-muted">
                  {i.provider.toUpperCase()} • Organisation-specific connection
                </p>
                <label>Receiving endpoint</label>
                <div className="endpoint">
                  <code>
                    {BASE}/api/v2/inbound/{i.id}
                    {i.adapter === "africastalking" || i.adapter === "telegram"
                      ? `/${i.provider}`
                      : ""}
                  </code>
                  <button
                    className="icon-btn"
                    aria-label="Copy receiving endpoint"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(
                          `${BASE}/api/v2/inbound/${i.id}${i.adapter === "africastalking" || i.adapter === "telegram" ? `/${i.provider}` : ""}`,
                        )
                        .catch(() => setError("Copy the endpoint manually."))
                    }
                  >
                    <Copy size={16} />
                  </button>
                </div>
                <p className="small-muted">
                  Server secret reference: <code>{i.secret_env}</code>
                </p>
                {i.public_address && (
                  <p>
                    Participant contact: <strong>{i.public_address}</strong>
                  </p>
                )}
                {!!i.missing?.length && (
                  <p className="field-hint">Needs: {i.missing.join(", ")}</p>
                )}
                <button
                  className="btn btn-outline btn-full"
                  disabled={busy}
                  onClick={() => {
                    setEditing(i);
                    setDetails({
                      label: i.label,
                      public_address: i.public_address || "",
                    });
                    setError("");
                  }}
                >
                  Edit channel
                </button>
                <button
                  className="btn btn-outline btn-full"
                  onClick={() => void toggle(i.id)}
                >
                  {i.enabled ? "Disable channel" : "Enable channel"}
                </button>
              </section>
            );
          })}
        </div>
      )}
      {editing && (
        <Modal
          title="Edit reporting channel"
          onClose={() => {
            if (!busy) setEditing(null);
          }}
        >
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy) return;
              setBusy(true);
              setError("");
              try {
                await request(`/integrations/${editing.id}`, {
                  method: "PATCH",
                  body: JSON.stringify(details),
                });
                setEditing(null);
                await load();
              } catch (error) {
                setError(errorMessage(error));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Connection name
              <input
                required
                minLength={2}
                maxLength={100}
                value={details.label}
                onChange={(event) =>
                  setDetails({ ...details, label: event.target.value })
                }
              />
            </label>
            <label>
              Participant-facing number, email or code
              <input
                maxLength={200}
                value={details.public_address}
                placeholder={
                  editing.provider === "sms"
                    ? "e.g. 20988"
                    : "Your provider-assigned contact address"
                }
                onChange={(event) =>
                  setDetails({ ...details, public_address: event.target.value })
                }
              />
            </label>
            <p className="field-hint">
              Use the number or address assigned by your provider. This does not
              provision a new number. The receiving endpoint and server secret
              reference stay the same.
            </p>
            <ErrorBox message={error} />
            <button className="btn btn-primary btn-full" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </button>
          </form>
        </Modal>
      )}
      {show && (
        <Modal title="Add a reporting channel" onClose={() => setShow(false)}>
          <form onSubmit={create}>
            <label>
              Receiving scope
              <select
                value={form.site_id}
                onChange={(e) => setForm({ ...form, site_id: e.target.value })}
              >
                <option value="">
                  All organisation sites · shared channel
                </option>
                {sites
                  .filter((s) => s.active)
                  .map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Channel
              <select
                value={form.provider}
                onChange={(e) =>
                  setForm({
                    ...form,
                    provider: e.target.value,
                    adapter:
                      e.target.value === "ussd" || e.target.value === "sms"
                        ? "africastalking"
                        : e.target.value === "telegram"
                          ? "telegram"
                          : e.target.value === "whatsapp"
                            ? "meta"
                            : "gateway",
                    secret_env: `CLINOPS_${organisation?.id.replaceAll("-", "").toUpperCase()}_${e.target.value.toUpperCase()}`,
                  })
                }
              >
                {Object.keys(icons).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Connection adapter
              <select
                value={form.adapter}
                onChange={(e) => setForm({ ...form, adapter: e.target.value })}
              >
                {(form.provider === "ussd"
                  ? ["africastalking"]
                  : form.provider === "sms"
                    ? ["africastalking", "gateway"]
                    : form.provider === "telegram"
                      ? ["telegram", "gateway"]
                      : form.provider === "whatsapp"
                        ? ["meta", "gateway"]
                        : form.provider === "email"
                          ? ["gateway", "smtp"]
                          : ["gateway"]
                ).map((a) => (
                  <option key={a} value={a}>
                    {a === "smtp" ? "Email gateway + SMTP replies" : a}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Participant-facing number, email or code
              <input
                value={form.public_address}
                onChange={(e) =>
                  setForm({ ...form, public_address: e.target.value })
                }
                placeholder="e.g. +234…, research@organisation.org or *123#"
              />
            </label>
            <label>
              Connection name
              <input
                required
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                placeholder="e.g. Research team inbox"
              />
            </label>
            <label>
              Server secret reference
              <input
                required
                value={form.secret_env}
                onChange={(e) =>
                  setForm({ ...form, secret_env: e.target.value })
                }
              />
            </label>
            <label>
              Provider account identifier
              <input
                value={form.account_identifier}
                onChange={(e) =>
                  setForm({ ...form, account_identifier: e.target.value })
                }
                placeholder="WhatsApp phone number ID, where applicable"
              />
            </label>
            <div className="remember-note">
              <p>
                Provision the secret in the backend environment, then enable
                this connection. Native adapters support Meta WhatsApp,
                Telegram, and Africa’s Talking SMS/USSD. Email and voice receive
                through the authenticated gateway. Africa’s Talking callbacks
                require the configured token; copy the base endpoint and
                configure the token privately with your provider.
              </p>
            </div>
            <ErrorBox message={error} />
            <button disabled={busy} className="btn btn-primary btn-full">
              {busy ? "Saving…" : "Save connection"}
            </button>
          </form>
        </Modal>
      )}
    </Shell>
  );
}

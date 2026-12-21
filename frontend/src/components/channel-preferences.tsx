"use client";
import { useState, useEffect, useCallback } from "react";
import { request, post, errorMessage } from "@/lib/portal";
import { useAuth } from "@/lib/auth";
import { Badge, ErrorBox } from "./ui";
type Channel = {
  id: string;
  label: string;
  provider: string;
  enabled: boolean;
};
type Subscription = {
  id: string;
  integration_id: string;
  destination: string;
  enabled: boolean;
};
export function ChannelPreferences() {
  const { member } = useAuth();
  const [channels, setChannels] = useState<Channel[]>([]),
    [rows, setRows] = useState<Subscription[]>([]);
  const [integration, setIntegration] = useState(""),
    [destination, setDestination] = useState(""),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!member || member.role === "participant" || member.must_change_password)
      return;
    try {
      const r = await request<{ data: Subscription[]; channels: Channel[] }>(
        "/alert-subscriptions",
      );
      setChannels(r.channels);
      setRows(r.data);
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
      await post("/alert-subscriptions", {
        integration_id: integration,
        destination,
        consent,
        enabled: true,
      });
      setDestination("");
      setConsent(false);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel small-panel">
      <p className="eyebrow">STAY REACHABLE</p>
      <h2>Your external alerts</h2>
      <p>
        Receive verified adverse-event alerts and urgent reports awaiting
        review. Routine unverified reports stay in the workspace. Alerts contain
        a reference, without patient details.
      </p>
      <ErrorBox message={error} />
      {rows.map((r) => (
        <div className="channel-option" key={r.id}>
          <span>
            {channels.find((c) => c.id === r.integration_id)?.label}
            <br />
            <small>{r.destination}</small>
          </span>
          <Badge value={r.enabled ? "On" : "Off"} />
          <button
            className="text-btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await post("/alert-subscriptions", {
                  integration_id: r.integration_id,
                  destination: r.destination,
                  consent: true,
                  enabled: !r.enabled,
                });
                await load();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {r.enabled ? "Turn off" : "Turn on"}
          </button>
        </div>
      ))}
      {channels.length ? (
        <form onSubmit={save}>
          <label>
            Channel
            <select
              required
              value={integration}
              onChange={(e) => setIntegration(e.target.value)}
            >
              <option value="">Choose a channel</option>
              {channels.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.label} · {c.provider}
                  {!c.enabled ? " (not enabled)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Your email, WhatsApp number or private Telegram chat ID
            <input
              required
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Use +country-code for WhatsApp"
            />
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              required
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{" "}
            I agree to receive these alerts at this destination.
          </label>
          <p className="field-hint">
            For Telegram, start the organisation’s bot first. WhatsApp alerts
            require an approved notification template.
          </p>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save alert preference"}
          </button>
        </form>
      ) : (
        <p className="field-hint">
          An administrator must configure an email, Telegram or WhatsApp
          connection first.
        </p>
      )}
    </section>
  );
}

"use client";
import { useState, useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { request, errorMessage } from "@/lib/portal";
import { ErrorBox } from "./ui";
type Channel = {
  id: string;
  provider: string;
  label: string;
  public_address: string;
};
export function ParticipantChannels() {
  const { participant, member } = useAuth();
  const [channels, setChannels] = useState<Channel[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    if (member && !member.must_change_password)
      void request<{ data: Channel[] }>("/reporting-channels")
        .then((r) => setChannels(r.data))
        .catch((e) => setError(errorMessage(e)));
  }, [member]);
  return (
    <section className="panel small-panel">
      <p className="eyebrow">MORE WAYS TO REACH US</p>
      <h3>Your participant code</h3>
      <strong className="participant-code">
        {participant?.participant_code}
      </strong>
      <p>Include this code with your message when using a connected channel.</p>
      <ErrorBox message={error} />
      {channels.map((c) => (
        <div className="channel-option" key={c.id}>
          <span>
            {c.label}
            <small>{c.provider.toUpperCase()}</small>
          </span>
          <code>{c.public_address}</code>
        </div>
      ))}
      {!channels.length && !error && (
        <p className="field-hint">
          Your organisation hasn’t published another reporting channel yet. You
          can use this portal now.
        </p>
      )}
      {channels.some((c) => c.provider === "sms") && (
        <p className="field-hint">
          SMS example: {participant?.participant_code} I have felt unwell since
          this morning.
        </p>
      )}
      {channels.some((c) => c.provider === "ussd") && (
        <p className="field-hint">
          Dial the USSD code, enter your participant code and follow the menu.
          No mobile data required.
        </p>
      )}
    </section>
  );
}

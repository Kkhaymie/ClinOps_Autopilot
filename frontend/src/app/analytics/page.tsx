"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { request, errorMessage, stateLabel } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Empty, ErrorBox } from "@/components/ui";
type Analytics = {
  total: number;
  participants: number;
  states: Record<string, number>;
  severities: Record<string, number>;
  channels: Record<string, number>;
  daily: { day: string; reports: number }[];
};
export default function AnalyticsPage() {
  const { member } = useAuth();
  const [data, setData] = useState<Analytics>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (member && member.role !== "participant" && !member.must_change_password)
      request<Analytics>("/analytics")
        .then(setData)
        .catch((e) => setError(errorMessage(e)));
  }, [member]);
  return (
    <Shell
      title="See the patterns in your care"
      eyebrow="ANALYTICS"
      description={
        member?.role === "staff" && member.access_scope === "site"
          ? "Report counts for your assigned research sites."
          : "Report counts across your organisation’s research sites."
      }
    >
      <ErrorBox message={error} />
      <div className="stats-grid">
        <div className="panel stat-card">
          <span className="stat-number">{data?.total ?? "—"}</span>
          <span className="stat-label">Patient reports</span>
        </div>
        <div className="panel stat-card">
          <span className="stat-number">{data?.participants ?? "—"}</span>
          <span className="stat-label">Enrolled participants</span>
        </div>
      </div>
      <div className="operations-grid">
        {(["states", "severities", "channels"] as const).map((key) => (
          <section className="panel" key={key}>
            <h2>
              {key === "states"
                ? "Review status"
                : key === "severities"
                  ? "Current severity"
                  : "Reporting channels"}
            </h2>
            {!data || !Object.keys(data[key]).length ? (
              <Empty
                title="No reports yet"
                description="Counts appear once your organisation receives reports."
              />
            ) : (
              <div className="notification-list">
                {Object.entries(data[key]).map(([label, n]) => (
                  <div className="unmatched-row" key={label}>
                    <strong>{stateLabel(label)}</strong>
                    <p>
                      {n} {key === "channels" ? "messages" : "cases"}
                    </p>
                    <progress
                      aria-label={label}
                      max={Math.max(...Object.values(data[key]))}
                      value={n}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
      <section className="panel job-panel">
        <h2>Reports received in the last 30 days</h2>
        <p className="subtitle">
          Dates use UTC. Counts are receipts, rather than incidence rates.
        </p>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Reports</th>
            </tr>
          </thead>
          <tbody>
            {data?.daily.map((d) => (
              <tr key={d.day}>
                <td>{d.day}</td>
                <td>{d.reports}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Shell>
  );
}

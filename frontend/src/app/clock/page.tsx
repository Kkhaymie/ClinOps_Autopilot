"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Case, request, errorMessage, date } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox } from "@/components/ui";
export default function ClockPage() {
  const { member } = useAuth();
  const [rows, setRows] = useState<Case[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    if (member && member.role !== "participant" && !member.must_change_password)
      request<{ data: Case[] }>("/deadlines")
        .then((r) => {
          setRows(r.data);
          setError("");
        })
        .catch((e) => setError(errorMessage(e)));
  }, [member]);
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 30000);
    return () => {
      clearInterval(timer);
    };
  }, [load]);
  return (
    <Shell
      title="Keep reporting on time"
      eyebrow="REPORTING DEADLINES"
      description="Care team deadlines with their recorded rule and rationale."
    >
      <section className="panel">
        <div className="section-heading">
          <h2>Upcoming and overdue cases</h2>
          <button className="btn btn-outline" onClick={load}>
            Refresh
          </button>
        </div>
        <p className="subtitle">
          Set a deadline during case review using the applicable study,
          jurisdiction, and rule version. Severity alone does not determine a
          regulatory deadline.
        </p>
        <ErrorBox message={error} />
        {!rows.length && !error ? (
          <Empty
            title="No outstanding deadlines"
            description="Cases with a recorded deadline appear here until submitted or closed."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Case / study</th>
                  <th>Deadline</th>
                  <th>Status</th>
                  <th>Rule</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link className="text-link" href={`/cases/${c.id}`}>
                        #{c.id.slice(0, 8)} • {c.clinops_trials?.name}
                      </Link>
                    </td>
                    <td>{date(c.regulatory_deadline!)}</td>
                    <td>
                      <Badge
                        value={
                          new Date(c.regulatory_deadline!) < new Date()
                            ? "Overdue"
                            : c.state
                        }
                      />
                    </td>
                    <td>{c.deadline_rule_version}</td>
                    <td>{c.deadline_reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Shell>
  );
}

"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  RefreshCw,
  Inbox,
  Clock,
  Activity,
  Users,
  ShieldCheck,
  Search,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Case, date, errorMessage, request } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox } from "@/components/ui";
export default function Dashboard() {
  const { member } = useAuth();
  const [cases, setCases] = useState<Case[]>([]);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!member || member.role === "participant" || member.must_change_password)
      return;
    setBusy(true);
    try {
      const [r, s] = await Promise.all([
        request<{ data: Case[]; total: number }>(
          `/cases?page=${page}${filter === "URGENT" ? "&priority=urgent" : filter ? `&state=${filter}` : ""}`,
        ),
        request<Record<string, number>>("/stats"),
      ]);
      setCases(r.data);
      setTotal(r.total);
      setStats(s);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [member, page, filter]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [load]);
  const rows = [...cases].filter(
    (c) =>
      !search ||
      `${c.id} ${c.clinops_participants?.participant_code} ${c.clinops_trials?.name}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <Shell
      title={`Good to see you, ${member?.full_name.split(" ")[0] || "care team"}.`}
      description="A clear view of the reports that need your attention."
    >
      <section className="overview-banner">
        <div>
          <p className="eyebrow">CARE, WITHOUT THE GAPS</p>
          <h2>
            Every report.
            <br />
            The right next step.
          </h2>
          <p>Your organisation’s patient safety workspace.</p>
        </div>
        <div className="banner-glyph" aria-hidden="true">
          <Activity size={72} />
        </div>
        <Link href="/participants" className="btn btn-light">
          <Users size={17} /> Enrol a participant <ArrowUpRight size={17} />
        </Link>
      </section>
      <div className="stats-grid">
        {[
          {
            key: "new",
            label: "New reports",
            icon: Inbox,
            color: "mint",
            filter: "NEW",
          },
          {
            key: "in_review",
            label: "Under review",
            icon: Clock,
            color: "blue",
            filter: "IN_REVIEW",
          },
          {
            key: "urgent",
            label: "Priority reports",
            icon: Activity,
            color: "rose",
            filter: "URGENT",
          },
          {
            key: "follow_up",
            label: "Awaiting follow-up",
            icon: ShieldCheck,
            color: "lavender",
            filter: "FOLLOW_UP",
          },
        ].map(({ key, label, icon: Icon, color, filter: f }) => (
          <button
            className="stat-card panel"
            key={key}
            onClick={() => {
              setFilter(f);
              setPage(1);
            }}
          >
            <span className={`stat-icon ${color}`}>
              <Icon size={20} />
            </span>
            <span className="stat-number">{stats[key] ?? "—"}</span>
            <span className="stat-label">{label}</span>
            <ArrowUpRight className="stat-arrow" size={17} />
          </button>
        ))}
      </div>
      <section className="panel case-table-panel">
        <div className="section-heading">
          <div>
            <h2>Patient reports</h2>
            <p>
              {total} cases in this organisation • live updates every 30 seconds
            </p>
          </div>
          <button
            className="icon-btn"
            aria-label="Refresh reports"
            onClick={() => void load()}
            disabled={busy}
          >
            <RefreshCw size={18} className={busy ? "spin" : ""} />
          </button>
        </div>
        <div className="table-toolbar">
          <div className="tabs">
            {[
              ["", "All reports"],
              ["NEW", "New"],
              ["IN_REVIEW", "In review"],
              ["FOLLOW_UP", "Follow-up"],
              ["APPROVED", "Reviewed"],
              ["CLOSED", "Closed"],
            ].map(([value, label]) => (
              <button
                className={filter === value ? "tab-active" : ""}
                key={value}
                onClick={() => {
                  setFilter(value);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="search-field">
            <Search size={17} />
            <input
              aria-label="Search cases on this page"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search this page"
            />
          </label>
        </div>
        <ErrorBox message={error} />
        {!rows.length && !error ? (
          <Empty
            title={busy ? "Loading reports…" : "No reports in this view"}
            description="New participant updates will appear here once received."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "Participant / case",
                    "Study",
                    "Research site",
                    "Priority",
                    "Status",
                    "Received",
                    "",
                  ].map((h, i) => (
                    <th key={i}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link className="table-name" href={`/cases/${c.id}`}>
                        {c.clinops_participants?.participant_code ||
                          "Participant"}
                        <small>#{c.id.slice(0, 8).toUpperCase()}</small>
                      </Link>
                    </td>
                    <td>{c.clinops_trials?.name}</td>
                    <td>{c.clinops_sites?.name}</td>
                    <td>
                      <Badge value={c.severity || "Unassessed"} />
                    </td>
                    <td>
                      <Badge value={c.state} />
                    </td>
                    <td className="small-muted">{date(c.created_at)}</td>
                    <td>
                      <Link
                        className="table-link"
                        href={`/cases/${c.id}`}
                        aria-label={`Review case ${c.id.slice(0, 8)}`}
                      >
                        <ArrowUpRight size={19} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="pagination">
          <button
            className="text-btn"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span>
            Page {page} • {total} cases
          </span>
          <button
            className="text-btn"
            disabled={page * 25 >= total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      </section>
    </Shell>
  );
}

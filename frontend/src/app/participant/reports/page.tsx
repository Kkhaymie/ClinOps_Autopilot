"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { Case, date, request, errorMessage } from "@/lib/portal";
import { useAuth } from "@/lib/auth";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox } from "@/components/ui";
export default function Reports() {
  const { member } = useAuth();
  const [data, setData] = useState<Case[]>([]);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  useEffect(() => {
    if (!member || member.must_change_password) return;
    let live = true;
    request<{ data: Case[]; total: number }>(`/cases?page=${page}`)
      .then((r) => {
        if (live) {
          setData(r.data);
          setTotal(r.total);
        }
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [member, page]);
  return (
    <Shell
      title="Your reports"
      description="Every update and care team response, in one private place."
    >
      <div className="toolbar">
        <span>
          {total} report{total !== 1 ? "s" : ""}
        </span>
        <Link href="/participant" className="btn btn-primary">
          <Plus size={17} /> New report
        </Link>
      </div>
      <ErrorBox message={error} />
      {!data.length && !error ? (
        <Empty
          title="Your first update starts here"
          description="When you send a report, it will appear here with messages from your care team."
        />
      ) : (
        <div className="report-list">
          {data.map((c) => (
            <Link
              href={`/participant/reports/${c.id}`}
              key={c.id}
              className="panel report-summary"
            >
              <div>
                <span className="eyebrow">
                  REPORT {c.id.slice(0, 8).toUpperCase()}
                </span>
                <h3>Update shared with your care team</h3>
                <p>{date(c.created_at)}</p>
              </div>
              <Badge value={c.state} />
              <ArrowUpRight size={20} />
            </Link>
          ))}
        </div>
      )}
      <div className="pagination">
        <button
          className="btn btn-outline"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </button>
        <span>Page {page}</span>
        <button
          className="btn btn-outline"
          disabled={page * 25 >= total}
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>
    </Shell>
  );
}

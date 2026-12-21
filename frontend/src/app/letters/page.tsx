"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Participant, request, errorMessage } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { ReportComposer } from "@/components/report-composer";
import { ErrorBox } from "@/components/ui";
export default function ImportPage() {
  const { member } = useAuth();
  const [people, setPeople] = useState<Participant[]>([]);
  const [id, setId] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (member && member.role !== "participant" && !member.must_change_password)
      request<{ data: Participant[] }>("/participants")
        .then((r) => setPeople(r.data))
        .catch((e) => setError(errorMessage(e)));
  }, [member]);
  return (
    <Shell
      title="Bring every report into view"
      eyebrow="STAFF REPORT IMPORT"
      description="Record a phone call, paper letter, or patient report received by your care team."
    >
      <section className="panel">
        <label>
          Participant
          <select value={id} onChange={(e) => setId(e.target.value)}>
            <option value="">Select the confirmed participant</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.participant_code} • {p.clinops_memberships?.full_name}
              </option>
            ))}
          </select>
        </label>
        <ErrorBox message={error} />
        {id && <ReportComposer key={id} participantId={id} />}
      </section>
    </Shell>
  );
}

"use client";
import { ParticipantChannels } from "@/components/participant-channels";
import Link from "next/link";
import {
  HeartHandshake,
  Phone,
  ArrowUpRight,
  ShieldCheck,
  MessageCircle,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Shell } from "@/components/shell";
import { ReportComposer } from "@/components/report-composer";
export default function Participant() {
  const { member, organisation, site } = useAuth();
  return (
    <Shell
      title={`Hi ${member?.full_name.split(" ")[0] || "there"}, how are you feeling?`}
      eyebrow="YOUR CARE CONNECTION"
      description="A quick update can make a meaningful difference. Your care team is listening."
    >
      <div className="participant-grid">
        <section className="panel report-panel">
          <div className="section-heading">
            <span className="large-icon">
              <HeartHandshake />
            </span>
            <div>
              <h2>Share an update</h2>
              <p>In your own words. In whichever way feels easiest.</p>
            </div>
          </div>
          <ReportComposer />
        </section>
        <aside className="participant-aside">
          {site && (
            <section className="panel small-panel">
              <p className="eyebrow">YOUR RESEARCH SITE</p>
              <h3>{site.name}</h3>
              <p>{site.city}</p>
              <small>Study team: {organisation?.name}</small>
            </section>
          )}
          <ParticipantChannels />
          <section className="emergency-panel">
            <span className="eyebrow">NEED HELP RIGHT NOW?</span>
            <h3>Don’t wait for a reply.</h3>
            <p>{organisation?.emergency_message}</p>
            {(site?.support_phone || organisation?.support_phone) && (
              <a
                className="btn btn-outline"
                href={`tel:${site?.support_phone || organisation?.support_phone}`}
              >
                <Phone size={16} /> Call your care team
              </a>
            )}
          </section>
          <section className="panel small-panel">
            <MessageCircle size={24} />
            <h3>Your reports, together.</h3>
            <p>
              See your previous updates and messages from your care team in one
              place.
            </p>
            <Link className="text-link" href="/participant/reports">
              View my reports <ArrowUpRight size={17} />
            </Link>
          </section>
          <div className="privacy-note">
            <ShieldCheck size={19} />
            <p>
              Only authorised people at your organisation can access your
              reports. Sign out when using a shared device.
            </p>
          </div>
        </aside>
      </div>
    </Shell>
  );
}

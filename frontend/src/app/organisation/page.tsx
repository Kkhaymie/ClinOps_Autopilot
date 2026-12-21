"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  ShieldCheck,
  HeartPulse,
  MessageCircle,
  LockKeyhole,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Organisation, errorMessage, request } from "@/lib/portal";
import { Brand, ErrorBox, Loading } from "@/components/ui";
export default function OrganisationEntry() {
  const { organisation, loading, remember, error: initialError } = useAuth();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (organisation) router.replace("/login");
  }, [organisation, router]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const h = await request<Organisation>(
        `/organisation/${encodeURIComponent(code.trim().toUpperCase())}`,
      );
      remember(h);
      router.push("/login");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (loading || organisation) return <Loading />;
  return (
    <div className="entry">
      <header className="entry-header">
        <Brand />
        <span className="entry-secure">
          <LockKeyhole size={15} /> Secure organisation access
        </span>
      </header>
      <main className="entry-grid">
        <section className="entry-story">
          <Link href="/" className="text-btn">
            ← ClinOps Autopilot
          </Link>
          <p className="eyebrow">CLOSER TO YOUR CARE TEAM</p>
          <h1>
            Your voice.
            <br />
            Your care.
            <br />
            <em>One connection.</em>
          </h1>
          <p className="entry-description">
            A simple, private way to share how you feel during your study.
            Connect with your organisation and keep your care team informed.
          </p>
          <div className="trust-line">
            <ShieldCheck size={18} />
            <span>Private by design. Human care at the centre.</span>
          </div>
          <div className="entry-art" aria-hidden="true">
            <div className="art-orbit" />
            <div className="art-heart">
              <HeartPulse size={58} />
            </div>
            <div className="art-card art-card-one">
              <MessageCircle size={22} />
              <span>
                Every report matters.<small>Text, voice, photos & video</small>
              </span>
            </div>
            <div className="art-card art-card-two">
              <span className="status-dot" />
              <span>Connected to your care team</span>
            </div>
          </div>
        </section>
        <section className="entry-form panel">
          <span className="large-icon">
            <Building2 size={27} />
          </span>
          <p className="eyebrow">START HERE</p>
          <h2>Find your organisation</h2>
          <p>
            Enter the code shared by your organisation or research organisation.
          </p>
          <form onSubmit={submit}>
            <label htmlFor="organisation-code">Organisation entry code</label>
            <input
              id="organisation-code"
              className="code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. ORG-2026"
              autoComplete="off"
              maxLength={24}
              required
            />
            <ErrorBox message={error || initialError} />
            <button
              className="btn btn-primary btn-full"
              disabled={busy || !code.trim()}
            >
              {busy ? "Finding your organisation…" : "Continue to organisation"}
              <ArrowRight size={18} />
            </button>
          </form>
          <div className="remember-note">
            <ShieldCheck size={18} />
            <span>
              We’ll remember your organisation on this device. You’ll still sign
              in again when your session ends to protect your information.
            </span>
          </div>
          <p className="help-text">
            Don’t have a code? Contact your study care team.
          </p>
        </section>
      </main>
      <footer className="entry-footer">
        ClinOps Autopilot • Nexatria Technologies{" "}
        <span>Built around people. Designed for care.</span>
      </footer>
    </div>
  );
}

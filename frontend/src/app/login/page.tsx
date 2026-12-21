"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Building2,
  Eye,
  EyeOff,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/portal";
import { Brand, ErrorBox, Loading } from "@/components/ui";
export default function Login() {
  const { organisation, loading, member, signIn, forget } = useAuth();
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!loading && !organisation) router.replace("/organisation");
    if (!loading && member)
      router.replace(
        member.must_change_password
          ? "/change-password"
          : member.role === "participant"
            ? "/participant"
            : "/dashboard",
      );
  }, [organisation, loading, member, router]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await signIn(identifier, password);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (loading || !organisation) return <Loading />;
  return (
    <div className="login-grid">
      <aside className="login-story">
        <Brand light />
        <div>
          <p className="eyebrow">YOUR ORGANISATION. YOUR CARE TEAM.</p>
          <h1>
            Better care starts
            <br />
            with a conversation.
          </h1>
          <p>
            Share what matters, in your own words.
            <br />
            Your care team is here to listen.
          </p>
          <div className="login-organisation">
            <Building2 size={25} />
            <span>
              <strong>{organisation.name}</strong>
              <small>
                {organisation.city || "Clinical research organisation"}
              </small>
            </span>
          </div>
        </div>
        <span className="trust-line">
          <ShieldCheck size={18} /> A private space for your care
        </span>
      </aside>
      <main className="login-main">
        <button
          className="text-btn switch-organisation"
          onClick={() =>
            void forget().then(() => router.replace("/organisation"))
          }
        >
          <ArrowLeft size={16} /> Switch organisation
        </button>
        <div className="login-form">
          <span className="large-icon">
            <ShieldCheck size={27} />
          </span>
          <p className="eyebrow">WELCOME BACK</p>
          <h1>Sign in to your organisation</h1>
          <p className="subtitle">
            Use the credentials provided by your organisation.
          </p>
          <form onSubmit={submit}>
            <label htmlFor="identifier">Login name or email</label>
            <input
              id="identifier"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              placeholder="Your assigned login name"
              required
            />
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input
                id="password"
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="icon-btn"
                aria-label={show ? "Hide password" : "Show password"}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <ErrorBox message={error} />
            <button className="btn btn-primary btn-full" disabled={busy}>
              {busy ? "Signing in…" : "Sign in securely"}
              <ArrowRight size={18} />
            </button>
          </form>
          <Link href="/recover-password" className="text-link">
            Forgot your password?
          </Link>
          <p className="help-text">
            Need help signing in? Contact your organisation’s care team.
            {organisation.support_phone && (
              <a href={`tel:${organisation.support_phone}`}>
                {organisation.support_phone}
              </a>
            )}
          </p>
          <div className="remember-note">
            <ShieldCheck size={18} />
            <span>
              Your session stays active across page refreshes in this tab and
              ends after 15 minutes of inactivity. Your password and patient
              reports are never saved in browser storage.
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}

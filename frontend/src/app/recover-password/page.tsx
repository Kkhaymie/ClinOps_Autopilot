"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { post, errorMessage } from "@/lib/portal";
import { Brand, ErrorBox } from "@/components/ui";

export default function Recovery() {
  const { organisation, signOut } = useAuth();
  const [token, setToken] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const value = hash.get("token_hash");
      if (value) {
        setToken(value);
        window.history.replaceState(null, "", window.location.pathname);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (token && password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (token) {
        await post("/password-recovery/complete", {
          token_hash: token,
          password,
        });
        await signOut();
        setToken("");
        setPassword("");
        setConfirm("");
        setDone(true);
        setMessage(
          "Your password has been changed. Sign in again with your new password.",
        );
      } else if (organisation) {
        const result = await post<{ message: string }>("/password-recovery", {
          organisation_id: organisation.id,
          identifier,
        });
        setMessage(result.message);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="center-page">
      <section className="panel recovery-panel">
        <Brand />
        <h1>{token ? "Choose a new password" : "Recover your account"}</h1>
        <p>
          {token
            ? "Use a unique passphrase of at least 12 characters."
            : "Request help for the account issued by your organisation."}
        </p>
        <ErrorBox message={error} />
        {message && (
          <p role="status" className="success">
            {message}
          </p>
        )}
        {!done && (token || organisation) && (
          <form onSubmit={submit}>
            {token ? (
              <>
                <label htmlFor="recovery-password">New password</label>
                <input
                  id="recovery-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={200}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <label htmlFor="recovery-confirm">Confirm new password</label>
                <input
                  id="recovery-confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={200}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </>
            ) : (
              <>
                <p>
                  Organisation: <strong>{organisation?.name}</strong>
                </p>
                <label htmlFor="recovery-identifier">
                  Assigned login name or registered contact email
                </label>
                <input
                  id="recovery-identifier"
                  autoComplete="username"
                  maxLength={200}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                />
              </>
            )}
            <button className="btn btn-primary btn-full" disabled={busy}>
              {busy
                ? "Please wait…"
                : token
                  ? "Save new password"
                  : "Request recovery"}
            </button>
          </form>
        )}
        {!done && !token && !organisation && (
          <p>
            <Link className="text-link" href="/organisation">
              Select your organisation first
            </Link>
          </p>
        )}
        {!token && !done && (
          <p className="help-text">
            A link can only go to the contact email already registered for the
            account. If you have no email or cannot access it, your care team
            can verify your identity and issue a temporary password.
            {organisation?.support_email && (
              <>
                {" "}
                Contact{" "}
                <a
                  className="text-link"
                  href={`mailto:${organisation.support_email}`}
                >
                  {organisation.support_email}
                </a>
                .
              </>
            )}
            {organisation?.support_phone && (
              <>
                {" "}
                Call{" "}
                <a
                  className="text-link"
                  href={`tel:${organisation.support_phone}`}
                >
                  {organisation.support_phone}
                </a>
                .
              </>
            )}
          </p>
        )}
        <Link className="text-link" href="/login">
          Back to sign in
        </Link>
      </section>
    </main>
  );
}

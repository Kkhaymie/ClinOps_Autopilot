"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { post, errorMessage } from "@/lib/portal";
import { Brand, ErrorBox, Loading } from "@/components/ui";
export default function Password() {
  const { member, session, refresh, signOut, loading } = useAuth();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!loading && !session) router.replace("/login");
  }, [loading, session, router]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      await post("/password", { password });
      await refresh();
      router.replace(
        member?.role === "participant" ? "/participant" : "/dashboard",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (loading || !session) return <Loading />;
  return (
    <div className="center-page">
      <div className="panel password-panel">
        <Brand />
        <span className="large-icon">
          <LockKeyhole />
        </span>
        <h1>Make this account yours</h1>
        <p className="subtitle">
          Replace your temporary password before opening your workspace.
        </p>
        <form onSubmit={submit}>
          <label htmlFor="new-password">New password</label>
          <input
            id="new-password"
            type="password"
            minLength={12}
            required
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <small>
            At least 12 characters. Use a memorable, unique passphrase.
          </small>
          <label htmlFor="confirm-password">Confirm password</label>
          <input
            id="confirm-password"
            type="password"
            minLength={12}
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <ErrorBox message={error} />
          <button disabled={busy} className="btn btn-primary btn-full">
            {busy ? "Updating…" : "Save password & continue"}
          </button>
        </form>
        <button
          className="text-btn"
          onClick={() => void signOut().then(() => router.replace("/login"))}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

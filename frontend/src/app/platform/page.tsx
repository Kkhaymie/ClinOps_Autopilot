"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Credentials, request, post, errorMessage } from "@/lib/portal";
import { Shell } from "@/components/shell";
import { Badge, Empty, ErrorBox, Loading } from "@/components/ui";

type Admin = {
  id: string;
  login_name: string;
  full_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  active: boolean;
  must_change_password: boolean;
};
type Organisation = {
  id: string;
  name: string;
  city: string;
  entry_code: string;
  organisation_type: string;
  active: boolean;
  admins: Admin[];
};
export default function Platform() {
  const { member } = useAuth();
  const [access, setAccess] = useState<{
    enabled: boolean;
    account_id: string;
    actor: string;
  } | null>(null);
  const [rows, setRows] = useState<Organisation[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [credentials, setCredentials] = useState<
    (Credentials & { actor: string }) | null
  >(null);
  const loadVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    if (member?.role !== "admin" || member.must_change_password) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const permission = await request<{
        enabled: boolean;
        account_id: string;
      }>("/platform/access");
      if (version !== loadVersion.current) return;
      setAccess({ ...permission, actor: member.id });
      if (permission.enabled) {
        const data = await request<{ data: Organisation[]; total: number }>(
          `/platform/organisations?page=${page}&search=${encodeURIComponent(search)}`,
        );
        if (version !== loadVersion.current) return;
        setRows(data.data);
        setTotal(data.total);
      }
    } catch (e) {
      if (version === loadVersion.current) setError(errorMessage(e));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [member, page, search]);
  useEffect(() => {
    let active = true;
    const versionRef = loadVersion;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
      versionRef.current++;
    };
  }, [load]);
  async function reset(organisation: Organisation, admin: Admin) {
    if (
      !window.confirm(
        `Reset the password for ${admin.full_name} at ${organisation.name}? Existing access will be revoked. Verify their identity before sharing the temporary password.`,
      )
    )
      return;
    const version = loadVersion.current;
    setBusy(true);
    setError("");
    setCredentials(null);
    try {
      const result = await post<Credentials>(
        `/platform/organisations/${organisation.id}/admins/${admin.id}/reset-password`,
      );
      if (version !== loadVersion.current || !member) return;
      setCredentials({ ...result, actor: member.id });
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell
      title="Platform organisation directory"
      eyebrow="PLATFORM OWNER"
      description="Review registered organisations and their administrator accounts."
    >
      <ErrorBox message={error} />
      {loading || (access && access.actor !== member?.id) ? (
        <Loading />
      ) : member?.role !== "admin" ? (
        <Empty
          title="Restricted access"
          description="Platform-owner access is required."
        />
      ) : access && !access.enabled ? (
        <section className="panel owner-setup">
          <h2>Platform-owner access is not enabled for this account</h2>
          <p>
            Organisation administrator access covers one organisation. The
            platform operator must separately authorise this account to view the
            platform directory.
          </p>
          <p>
            Your account ID: <code>{access.account_id}</code>
          </p>
          <button
            className="btn btn-outline"
            onClick={() =>
              void navigator.clipboard
                .writeText(access.account_id)
                .catch(() => setError("Copy the account ID manually."))
            }
          >
            Copy account ID
          </button>
        </section>
      ) : (
        access?.enabled && (
          <>
            {credentials && credentials.actor === member?.id && (
              <section className="panel credentials" role="status">
                <h2>Temporary credentials</h2>
                <p>
                  Share privately with the verified administrator. They must
                  change this password on sign-in.
                </p>
                <p>
                  Organisation code:{" "}
                  <strong>{credentials.organisation_code}</strong>
                </p>
                <p>
                  Login: <strong>{credentials.login_name}</strong>
                </p>
                <p>
                  Temporary password:{" "}
                  <strong>{credentials.temporary_password}</strong>
                </p>
                <button
                  className="btn btn-outline"
                  onClick={() => setCredentials(null)}
                >
                  Dismiss credentials
                </button>
              </section>
            )}
            <form
              className="toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                setSearch(input);
              }}
            >
              <label htmlFor="organisation-search">Find an organisation</label>
              <input
                id="organisation-search"
                value={input}
                maxLength={100}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Organisation name"
              />
              <button className="btn btn-primary">Search</button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => void load()}
              >
                Refresh
              </button>
            </form>
            <p>{total} registered organisations</p>
            <div className="owner-directory">
              {rows.map((organisation) => (
                <section
                  className="panel owner-organisation"
                  key={organisation.id}
                >
                  <div className="section-heading">
                    <h2>{organisation.name}</h2>
                    <Badge
                      value={organisation.active ? "Active" : "Inactive"}
                    />
                  </div>
                  <p>
                    {organisation.city || "Location not recorded"} ·{" "}
                    {organisation.organisation_type.replaceAll("_", " ")}
                  </p>
                  <p>
                    Entry code: <strong>{organisation.entry_code}</strong>
                  </p>
                  <div className="owner-admins">
                    {!organisation.admins.length ? (
                      <p>No administrator accounts recorded.</p>
                    ) : (
                      organisation.admins.map((admin) => (
                        <div className="owner-admin" key={admin.id}>
                          <div>
                            <strong>{admin.full_name}</strong>
                            <p>
                              Login: {admin.login_name} ·{" "}
                              {admin.active ? "Active" : "Inactive"}
                            </p>
                            <p>
                              {admin.contact_email ||
                                "No contact email registered"}
                              {admin.contact_phone &&
                                ` · ${admin.contact_phone}`}
                            </p>
                            {admin.must_change_password && (
                              <p>Password change required</p>
                            )}
                          </div>
                          <button
                            className="btn btn-outline"
                            disabled={busy || !admin.active}
                            onClick={() => void reset(organisation, admin)}
                          >
                            Reset administrator password
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              ))}
            </div>
            {!rows.length && (
              <Empty
                title="No organisations found"
                description="Try another organisation name."
              />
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
          </>
        )
      )}
    </Shell>
  );
}

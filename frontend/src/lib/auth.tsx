"use client";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from "react";
import type { Session } from "@supabase/supabase-js";
import {
  Organisation,
  ResearchSite,
  Member,
  Participant,
  ORGANISATION_KEY,
  supabase,
  request,
  errorMessage,
} from "./portal";

import { clearActivity, idleExpired, recordActivity } from "./session";

interface Context {
  organisation: Organisation | null;
  member: Member | null;
  participant: Participant | null;
  site: ResearchSite | null;
  session: Session | null;
  loading: boolean;
  error: string;
  remember: (h: Organisation) => void;
  forget: () => Promise<void>;
  signIn: (identifier: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}
const Auth = createContext<Context | null>(null);
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [organisation, setOrganisation] = useState<Organisation | null>(null);
  const [member, setMember] = useState<Member | null>(null);
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [site, setSite] = useState<ResearchSite | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const signingIn = useRef(false);
  const organisationRef = useRef<Organisation | null>(null);
  const remember = useCallback((h: Organisation) => {
    localStorage.setItem(
      ORGANISATION_KEY,
      JSON.stringify({ id: h.id, entry_code: h.entry_code }),
    );
    organisationRef.current = h;
    setOrganisation(h);
  }, []);
  const signOut = useCallback(async () => {
    generation.current++;
    clearActivity();
    setSession(null);
    setMember(null);
    setParticipant(null);
    setSite(null);
    await supabase.auth.signOut({ scope: "local" });
  }, []);
  const refresh = useCallback(async () => {
    if (!organisationRef.current) return;
    const current = ++generation.current;
    const me = await request<{
      organisation: Organisation;
      membership: Member;
      participant: Participant | null;
      site: ResearchSite | null;
      site_ids: string[];
    }>("/me", {}, organisationRef.current.id);
    if (generation.current !== current) return;
    remember(me.organisation);
    setMember({ ...me.membership, site_ids: me.site_ids });
    setSite(me.site);
    setParticipant(me.participant);
    setError("");
  }, [remember]);
  useEffect(() => {
    let cancelled = false;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (cancelled) return;
      // Keep callbacks synchronous: awaiting Supabase here can deadlock its auth lock.
      if (event === "SIGNED_OUT") {
        generation.current++;
        clearActivity();
        setSession(null);
        setMember(null);
        setParticipant(null);
        setSite(null);
      } else if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
        setSession(newSession);
      }
    });
    async function load() {
      try {
        const saved = JSON.parse(
          localStorage.getItem(ORGANISATION_KEY) ||
            localStorage.getItem("clinops.hospital.v2") ||
            "null",
        );
        if (saved?.entry_code) {
          const h = await request<Organisation>(
            `/organisation/${encodeURIComponent(saved.entry_code)}`,
          );
          if (cancelled) return;
          remember(h);
        }
        if (cancelled) return;
        if (idleExpired()) {
          await signOut();
          return;
        }
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (cancelled) return;
        if (data.session && organisationRef.current) {
          await refresh();
          if (cancelled) return;
          if (idleExpired()) await signOut();
          else setSession(data.session);
        }
      } catch (e) {
        if (!cancelled) {
          setError(errorMessage(e));
          await signOut();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [remember, refresh, signOut]);
  const sessionUserId = session?.user.id;
  useEffect(() => {
    if (!sessionUserId) return;
    const check = () => {
      if (idleExpired()) {
        void signOut();
        return false;
      }
      return true;
    };
    const activity = () => {
      // A late click must not revive an expired session, including after sleep.
      if (!check() || document.hidden) return;
      recordActivity();
    };
    const visibility = () => {
      if (!document.hidden) check();
    };
    const timer = setInterval(check, 1000);
    const events = ["pointerdown", "keydown", "scroll", "pointermove"] as const;
    events.forEach((event) =>
      window.addEventListener(event, activity, { passive: true }),
    );
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", check);
    check();
    return () => {
      clearInterval(timer);
      events.forEach((event) => window.removeEventListener(event, activity));
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", check);
    };
  }, [sessionUserId, signOut]);
  async function signIn(identifier: string, password: string) {
    if (!organisation) throw new Error("Select your organisation first");
    if (signingIn.current) return;
    signingIn.current = true;
    setLoading(true);
    setError("");
    try {
      const tokens = await request<{
        access_token: string;
        refresh_token: string;
      }>(
        "/login",
        {
          method: "POST",
          body: JSON.stringify({
            organisation_id: organisation.id,
            identifier,
            password,
          }),
        },
        organisation.id,
      );
      const { data, error } = await supabase.auth.setSession(tokens);
      if (error) throw error;
      if (!data.session)
        throw new Error("Sign-in did not return a session. Please try again.");
      recordActivity();
      await refresh();
      setSession(data.session);
    } catch (e) {
      await signOut();
      throw e;
    } finally {
      signingIn.current = false;
      setLoading(false);
    }
  }
  async function forget() {
    await signOut();
    localStorage.removeItem(ORGANISATION_KEY);
    localStorage.removeItem("clinops.hospital.v2");
    organisationRef.current = null;
    setOrganisation(null);
    setError("");
  }
  return (
    <Auth.Provider
      value={{
        organisation,
        member,
        participant,
        site,
        session,
        loading,
        error,
        remember,
        forget,
        signIn,
        signOut,
        refresh,
      }}
    >
      {children}
    </Auth.Provider>
  );
}
export function useAuth() {
  const value = useContext(Auth);
  if (!value) throw new Error("Auth provider missing");
  return value;
}

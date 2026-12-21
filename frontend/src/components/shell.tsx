"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Users,
  FlaskConical,
  Plug,
  Settings,
  LogOut,
  Menu,
  Activity,
  ClipboardList,
  HeartHandshake,
  ArrowUpRight,
  Bell,
  X,
  ShieldCheck,
} from "lucide-react";
import { isParticipantRoute } from "@/lib/routes";
import { useAuth } from "@/lib/auth";
import { Brand, Loading } from "./ui";
const links = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/participants", label: "Participants", icon: Users },
  { href: "/studies", label: "Studies", icon: FlaskConical },
  { href: "/sites", label: "Research sites", icon: Users },
  { href: "/analytics", label: "Analytics", icon: Activity },
  { href: "/clock", label: "Reporting deadlines", icon: ClipboardList },
  { href: "/letters", label: "Import a report", icon: ClipboardList },
  { href: "/signals", label: "Safety signals", icon: Activity },
  { href: "/operations", label: "Operations", icon: Bell },
];
const adminLinks = [
  { href: "/team", label: "Team & access", icon: ShieldCheck },
  { href: "/integrations", label: "Integrations", icon: Plug },
  { href: "/settings", label: "Organisation settings", icon: Settings },
];
export function Shell({
  children,
  title,
  eyebrow = "ORGANISATION WORKSPACE",
  description,
}: {
  children: React.ReactNode;
  title: string;
  eyebrow?: string;
  description?: string;
}) {
  const { session, member, organisation, loading, signOut } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!loading && (!session || !member)) router.replace("/login");
    else if (member?.must_change_password) router.replace("/change-password");
    else if (member?.role === "participant" && !isParticipantRoute(path))
      router.replace("/participant");
    else if (
      member &&
      member.role !== "participant" &&
      isParticipantRoute(path)
    )
      router.replace("/dashboard");
  }, [loading, session, member, path, router]);
  if (loading || !session || !member || member.must_change_password)
    return <Loading />;
  const items =
    member.role === "participant"
      ? [
          {
            href: "/participant",
            label: "Report how you feel",
            icon: HeartHandshake,
          },
          {
            href: "/participant/reports",
            label: "My reports",
            icon: ClipboardList,
          },
        ]
      : [
          ...links.filter(
            (l) =>
              l.href !== "/signals" ||
              member.role === "admin" ||
              member.access_scope === "organisation",
          ),
          ...(member.role === "admin" ? adminLinks : []),
          ...(member.platform_owner
            ? [
                {
                  href: "/platform",
                  label: "Platform directory",
                  icon: ShieldCheck,
                },
              ]
            : []),
        ];
  return (
    <div className="app-shell">
      {menu && (
        <button
          className="nav-scrim"
          onClick={() => setMenu(false)}
          aria-label="Close menu"
        />
      )}
      <aside className={`sidebar ${menu ? "sidebar-open" : ""}`}>
        <div className="sidebar-top">
          <Brand light />
          <button
            className="icon-btn mobile-close"
            onClick={() => setMenu(false)}
            aria-label="Close menu"
          >
            <X />
          </button>
        </div>
        <div className="organisation-mark">
          <span className="organisation-avatar">{organisation?.name[0]}</span>
          <div>
            <strong>{organisation?.name}</strong>
            <small>
              {member.role === "staff" && member.access_scope === "site"
                ? "Assigned research sites"
                : organisation?.city || "Research organisation"}
            </small>
          </div>
        </div>
        <p className="nav-label">
          {member.role === "participant" ? "YOUR CARE" : "WORKSPACE"}
        </p>
        <nav>
          {items.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setMenu(false)}
              className={path === href ? "nav-active" : ""}
            >
              <Icon size={18} />
              {label}
              {path === href && <span className="nav-indicator" />}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="care-note">
            <ShieldCheck size={18} />
            <p>
              Your privacy comes first.
              <br />
              <span>Protected organisation workspace</span>
            </p>
          </div>
          <button
            className="user-row"
            onClick={() => void signOut().then(() => router.replace("/login"))}
          >
            <span className="user-avatar">
              {member.full_name
                .split(" ")
                .map((x) => x[0])
                .slice(0, 2)
                .join("")}
            </span>
            <span>
              <strong>{member.full_name}</strong>
              <small>
                {member.role === "participant"
                  ? "Study participant"
                  : member.role === "admin"
                    ? "Organisation administrator"
                    : "Care team"}
              </small>
            </span>
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      <div className="main-area">
        <header className="topbar">
          <button
            className="icon-btn mobile-menu"
            onClick={() => setMenu(true)}
            aria-label="Open navigation"
          >
            <Menu />
          </button>
          <span>
            <span className="status-dot" /> {organisation?.name}
          </span>
          <div className="topbar-right">
            <ShieldCheck size={15} />
            <span>Private workspace</span>
          </div>
        </header>
        <main className="page">
          <div className="page-heading">
            <div>
              <p className="eyebrow">{eyebrow}</p>
              <h1>{title}</h1>
              {description && <p className="subtitle">{description}</p>}
            </div>
            <span className="workspace-tag">
              {member.role === "participant"
                ? "Participant portal"
                : "Care team portal"}
              <ArrowUpRight size={15} />
            </span>
          </div>
          {children}
        </main>
        <footer className="app-footer">
          ClinOps Autopilot <span>Connected care. Clear decisions.</span>
        </footer>
      </div>
    </div>
  );
}

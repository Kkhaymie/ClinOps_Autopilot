"use client";
import Image from "next/image";
import { useState, useEffect, useRef, useEffectEvent } from "react";
import {
  ShieldCheck,
  ArrowUpRight,
  LoaderCircle,
  X,
  FileText,
  Download,
} from "lucide-react";
import { Attachment, errorMessage, request, stateLabel } from "@/lib/portal";
export function Brand({ light = false }: { light?: boolean }) {
  return (
    <div className={`brand ${light ? "brand-light" : ""}`}>
      <span className="brand-icon">
        <svg viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <path
            d="M28 8A14 14 0 1 0 28 32"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <path
            d="M13 21h7l4-7 4 13 3-6h6"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span>
        ClinOps<span className="brand-dot">.</span>
        <small>AUTOPILOT</small>
      </span>
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading">
      <LoaderCircle className="spin" size={22} />
      <span>Loading your workspace…</span>
    </div>
  );
}
export function ErrorBox({ message }: { message: string }) {
  return message ? (
    <div className="error" role="alert">
      {message}
    </div>
  ) : null;
}
export function Badge({ value }: { value: string }) {
  return (
    <span
      className={`badge badge-${value.toLowerCase().replaceAll(" ", "-").replaceAll("_", "-")}`}
    >
      {stateLabel(value)}
    </span>
  );
}
export function Empty({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="empty">
      <ShieldCheck size={34} />
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLElement>(null);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    const selector =
      'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]';
    const first = element?.querySelector<HTMLElement>(selector);
    first?.focus();
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const nodes = Array.from(
          element?.querySelectorAll<HTMLElement>(selector) || [],
        );
        if (!nodes.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", fn);
    return () => {
      document.removeEventListener("keydown", fn);
      previous?.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop">
      <section
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
export function FilePreview({ file }: { file: Attachment }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    setError("");
    try {
      const r = await request<{ url: string }>(`/attachments/${file.id}`);
      setUrl(r.url);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="attachment">
      <button className="file-button" onClick={open} disabled={busy}>
        <FileText size={18} />
        <span>
          {file.filename}
          <small>
            {(file.size_bytes / 1024 / 1024).toFixed(1)} MB • Private attachment
          </small>
        </span>
        {busy ? (
          <LoaderCircle className="spin" size={16} />
        ) : (
          <ArrowUpRight size={17} />
        )}
      </button>
      <ErrorBox message={error} />
      {url && (
        <div className="media-preview">
          {file.content_type.startsWith("audio/") ? (
            <audio controls src={url} />
          ) : file.content_type.startsWith("video/") ? (
            <video controls src={url} />
          ) : file.content_type.startsWith("image/") ? (
            <Image
              unoptimized
              src={url}
              alt={file.filename}
              width={800}
              height={600}
              style={{ width: "100%", height: "auto" }}
            />
          ) : (
            <a href={url} target="_blank" rel="noreferrer">
              Open document <Download size={16} />
            </a>
          )}
          <button className="text-btn" onClick={() => setUrl("")}>
            Close preview
          </button>
        </div>
      )}
    </div>
  );
}

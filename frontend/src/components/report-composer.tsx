"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Mic,
  Paperclip,
  Send,
  Square,
  X,
  Video,
  FileText,
  LoaderCircle,
} from "lucide-react";
import { post, errorMessage, supabase } from "@/lib/portal";
import { ErrorBox } from "./ui";
export function ReportComposer({
  caseId,
  participantId,
  onSent,
}: {
  caseId?: string;
  participantId?: string;
  onSent?: () => void;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [video, setVideo] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const preview = useRef<HTMLVideoElement | null>(null);
  const mounted = useRef(true);
  const discard = useRef(false);
  const input = useRef<HTMLInputElement | null>(null);
  const idem = useRef(crypto.randomUUID());
  const uploaded = useRef<Map<File, string>>(new Map());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discard.current = true;
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(
      () =>
        setSeconds((s) => {
          if (s >= 119) {
            recorder.current?.stop();
            return 120;
          }
          return s + 1;
        }),
      1000,
    );
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (video && preview.current) preview.current.srcObject = stream.current;
  }, [video, recording]);
  function addFiles(incoming: File[]) {
    setError("");
    setFiles((current) => {
      const merged = [...current, ...incoming];
      if (merged.length > 5) {
        setError("Attach up to five files per report.");
        return current;
      }
      if (incoming.some((f) => f.size > 50 * 1024 * 1024)) {
        setError("Each file must be 50 MB or smaller.");
        return current;
      }
      return merged;
    });
  }
  async function start(withVideo: boolean) {
    setError("");
    if (files.length >= 5) {
      setError("Remove an attachment before recording.");
      return;
    }
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError(
        "Recording is not available in this browser. You can upload an audio or video file instead.",
      );
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: withVideo ? { facingMode: "user" } : false,
      });
      if (!mounted.current) {
        stream.current.getTracks().forEach((t) => t.stop());
        return;
      }
      const choices = withVideo
        ? ["video/webm;codecs=vp8,opus", "video/mp4", "video/webm"]
        : ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"];
      const mime = choices.find((t) => MediaRecorder.isTypeSupported(t));
      if (!mime)
        throw new Error(
          "This browser cannot record a supported format. Upload a recording instead.",
        );
      const rec = new MediaRecorder(stream.current, { mimeType: mime });
      recorder.current = rec;
      discard.current = false;
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        stream.current?.getTracks().forEach((t) => t.stop());
        if (mounted.current) {
          setRecording(false);
          setVideo(false);
          if (!discard.current) {
            const type = mime.split(";")[0];
            addFiles([
              new File(
                chunks,
                `report-${withVideo ? "video" : "voice"}-${Date.now()}.${type.split("/")[1]}`,
                { type },
              ),
            ]);
          }
        }
      };
      setSeconds(0);
      setVideo(withVideo);
      setRecording(true);
      rec.start(1000);
    } catch (e) {
      stream.current?.getTracks().forEach((t) => t.stop());
      setError(errorMessage(e));
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim() && !files.length) {
      setError("Write a message or add a recording or file.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const attachments: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setProgress(`Uploading attachment ${i + 1} of ${files.length}…`);
        let id = uploaded.current.get(file);
        if (!id) {
          const upload = await post<{
            id: string;
            path: string;
            token: string;
          }>("/uploads", {
            filename: file.name,
            content_type: file.type || "application/octet-stream",
            size_bytes: file.size,
          });
          const { error } = await supabase.storage
            .from("clinops-private")
            .uploadToSignedUrl(upload.path, upload.token, file, {
              contentType: file.type,
            });
          if (error) throw error;
          await post(`/uploads/${upload.id}/complete`);
          id = upload.id;
          uploaded.current.set(file, id);
        }
        attachments.push(id);
      }
      setProgress("Saving your report…");
      const result = await post<{ case_id: string }>(
        participantId ? "/staff-reports" : "/reports",
        {
          ...(participantId ? { participant_id: participantId } : {}),
          body,
          case_id: caseId || null,
          attachment_ids: attachments,
          idempotency_key: idem.current,
        },
      );
      setBody("");
      setFiles([]);
      uploaded.current.clear();
      idem.current = crypto.randomUUID();
      if (onSent) onSent();
      else
        router.push(
          participantId
            ? `/cases/${result.case_id}`
            : `/participant/reports/${result.case_id}`,
        );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setProgress("");
    }
  }
  return (
    <form className="report-composer" onSubmit={submit}>
      <label htmlFor={caseId ? "followup" : "report"}>
        {caseId
          ? "Add an update for your care team"
          : "What would you like your care team to know?"}
      </label>
      <textarea
        id={caseId ? "followup" : "report"}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Tell us how you feel, when it started, and anything else you think matters. You can record a message instead."
        rows={6}
        maxLength={20000}
        disabled={busy || recording}
      />
      <div className="report-tools">
        <button
          type="button"
          disabled={busy || recording}
          onClick={() => void start(false)}
        >
          <Mic size={19} /> Voice note
        </button>
        <button
          type="button"
          disabled={busy || recording}
          onClick={() => void start(true)}
        >
          <Video size={19} /> Record video
        </button>
        <button
          type="button"
          disabled={busy || recording}
          onClick={() => input.current?.click()}
        >
          <Paperclip size={19} /> Attach files
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/heic,audio/webm,audio/ogg,audio/mpeg,audio/mp4,audio/wav,video/mp4,video/webm,video/quicktime,application/pdf,text/plain"
          className="visually-hidden"
          onChange={(e) => {
            addFiles(Array.from(e.target.files || []));
            e.target.value = "";
          }}
        />
      </div>
      {recording && (
        <div className="recording-panel">
          {video && <video ref={preview} autoPlay muted playsInline />}
          <span className="record-dot" />
          <strong>
            Recording {Math.floor(seconds / 60)}:
            {String(seconds % 60).padStart(2, "0")}
          </strong>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => recorder.current?.stop()}
          >
            <Square size={15} /> Use recording
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              discard.current = true;
              recorder.current?.stop();
            }}
          >
            Discard
          </button>
        </div>
      )}
      {files.length > 0 && (
        <div className="file-list">
          {files.map((file, index) => (
            <div key={`${file.name}-${index}`}>
              <FileText size={18} />
              <span>
                {file.name}
                <small>{(file.size / 1024 / 1024).toFixed(1)} MB</small>
              </span>
              <button
                type="button"
                className="icon-btn"
                disabled={busy}
                onClick={() => setFiles(files.filter((_, i) => i !== index))}
                aria-label={`Remove ${file.name}`}
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      <ErrorBox message={error} />
      <div className="composer-footer">
        <p>
          Up to 5 attachments • 50 MB each
          <br />
          <span>Your message goes directly to your organisation.</span>
        </p>
        <button
          className="btn btn-primary"
          disabled={busy || recording || (!body.trim() && !files.length)}
        >
          {busy ? (
            <LoaderCircle size={18} className="spin" />
          ) : (
            <Send size={18} />
          )}{" "}
          {busy ? progress : "Send report"}
        </button>
      </div>
    </form>
  );
}

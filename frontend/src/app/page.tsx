"use client";
import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  ArrowRight,
  MessageCircle,
  Mic,
  Phone,
  Mail,
  Send,
  ShieldCheck,
  Check,
  Activity,
  Radio,
  HeartPulse,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Brand } from "@/components/ui";

export default function Landing() {
  const { organisation, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading && organisation) router.replace("/login");
  }, [organisation, loading, router]);
  return (
    <div className="home-v3">
      <header className="home-nav">
        <Link href="/" aria-label="ClinOps Autopilot home">
          <Brand />
        </Link>
        <nav aria-label="Main navigation">
          <a href="#connection">The connection</a>
          <a href="#channels">Ways to report</a>
          <Link href="/organisation" className="home-access">
            Organisation access <ArrowUpRight size={16} />
          </Link>
        </nav>
      </header>
      <main>
        <section className="home-hero">
          <div className="home-copy">
            <p className="home-kicker">
              <span /> CLINICAL RESEARCH. HUMAN CONNECTION.
            </p>
            <h1>
              Care shouldn’t
              <br />
              end at the
              <br />
              <em>clinic door.</em>
            </h1>
            <p className="home-description">
              Every participant deserves to be heard. Share how you feel. Reach
              your study team. Stay connected, wherever life takes you.
            </p>
            <div className="home-actions">
              <Link className="btn btn-primary" href="/organisation">
                Enter organisation code <ArrowRight size={18} />
              </Link>
              <a href="#connection" className="home-secondary">
                Meet ClinOps <ArrowUpRight size={17} />
              </a>
            </div>
            <p className="home-assurance">
              <ShieldCheck size={17} /> Private reporting. A human care team.
            </p>
          </div>
          <div
            className="care-scene"
            aria-label="Illustration of a report reaching a care team"
          >
            <div className="scene-orbit scene-orbit-one" />
            <div className="scene-orbit scene-orbit-two" />
            <span className="scene-caption">A CLOSER CONNECTION</span>
            <div className="scene-message">
              <span className="scene-avatar">
                <Mic size={21} />
              </span>
              <div>
                <small>IN YOUR OWN WORDS</small>
                <div className="voice-wave" aria-hidden="true">
                  {[
                    12, 25, 17, 36, 48, 24, 39, 18, 30, 46, 27, 14, 32, 21, 11,
                  ].map((h, i) => (
                    <i key={i} style={{ height: h }} />
                  ))}
                </div>
                <span>A message. A voice note. An update.</span>
              </div>
            </div>
            <div className="scene-heart">
              <HeartPulse size={58} strokeWidth={1.4} />
            </div>
            <div className="scene-receipt">
              <span className="scene-check">
                <Check size={18} />
              </span>
              <div>
                <strong>Received. Recorded. Connected.</strong>
                <p>Your update is ready for your care team.</p>
              </div>
            </div>
            <div className="scene-team">
              <span className="scene-team-icon">
                <Activity size={23} />
              </span>
              <div>
                <small>THE PEOPLE BEHIND YOUR CARE</small>
                <strong>Your organisation. Your study team.</strong>
              </div>
              <span className="scene-dot" />
            </div>
            <span className="scene-label">Illustrated reporting journey</span>
          </div>
        </section>
        <section className="channel-strip" id="channels">
          <p>
            MORE WAYS TO SAY
            <br />
            <strong>“Here’s how I’m feeling.”</strong>
          </p>
          <div>
            {[
              [MessageCircle, "Web & WhatsApp"],
              [Send, "Telegram"],
              [Mail, "Email"],
              [Phone, "SMS & USSD"],
              [Mic, "Voice & video"],
            ].map(([Icon, label]) => {
              const I = Icon as typeof Phone;
              return (
                <span key={String(label)}>
                  <I size={20} />
                  {String(label)}
                </span>
              );
            })}
          </div>
          <small>Available channels are set up by your organisation.</small>
        </section>
        <section className="home-connection" id="connection">
          <div>
            <p className="home-kicker">ONE REPORT. A CLEAR NEXT STEP.</p>
            <h2>
              Less distance.
              <br />
              <em>More connection.</em>
            </h2>
            <p>
              From the first update to the next conversation, ClinOps brings
              participants and research teams together.
            </p>
          </div>
          <ol className="journey-list">
            <li>
              <span>01</span>
              <div>
                <h3>Find your care team</h3>
                <p>
                  Enter the organisation code your team provided. We remember
                  your organisation on this device.
                </p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <h3>Report in your own way</h3>
                <p>
                  Sign in to send text, voice, photos or video. Use your
                  participant code on connected channels, including SMS and
                  USSD.
                </p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <h3>Keep the conversation going</h3>
                <p>
                  Receive an acknowledgement and let your study team review,
                  respond and arrange follow-up.
                </p>
              </div>
            </li>
          </ol>
        </section>
        <section className="home-inclusion">
          <div className="inclusion-mark">
            <Radio size={44} strokeWidth={1.3} />
          </div>
          <div>
            <p className="home-kicker">BUILT FOR DIFFERENT REALITIES</p>
            <h2>
              A smartphone shouldn’t
              <br />
              be the price of being heard.
            </h2>
            <p>
              SMS and USSD give research organisations a way to receive updates
              from basic phones, without mobile data. Your organisation will
              provide the number or code when its service is available.
            </p>
          </div>
          <Link href="/organisation" className="home-secondary">
            Connect to your organisation <ArrowUpRight size={18} />
          </Link>
        </section>
        <section className="home-closing">
          <span>YOUR NEXT UPDATE MATTERS.</span>
          <h2>Let’s stay connected.</h2>
          <Link href="/organisation" className="btn btn-primary">
            Enter organisation code <ArrowRight size={18} />
          </Link>
          <p>
            If you need urgent medical help, do not wait for an online reply.
          </p>
        </section>
      </main>
      <footer className="home-footer">
        <Brand />
        <p>ClinOps Autopilot · Connected clinical study care</p>
        <Link href="/organisation">
          Organisation access <ArrowUpRight size={14} />
        </Link>
      </footer>
    </div>
  );
}

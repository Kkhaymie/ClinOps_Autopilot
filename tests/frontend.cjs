const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const { createRequire } = require("node:module");
const appRequire = createRequire(path.resolve("frontend/package.json"));
const ts = appRequire("typescript");
const dom = new JSDOM(
  '<!doctype html><html><body><button id="opener">Open form</button><div id="root"></div></body></html>',
  { url: "http://localhost" },
);
global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.localStorage = dom.window.localStorage;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = appRequire("react");
const { createRoot } = appRequire("react-dom/client");
function load(file, mocks = {}) {
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", output)(
    (name) =>
      Object.hasOwn(mocks, name)
        ? mocks[name]
        : name === "@/lib/portal"
          ? {}
          : name === "next/image"
            ? () => null
            : appRequire(name),
    module,
    module.exports,
  );
  return module.exports;
}
const { Modal } = load("frontend/src/components/ui.tsx");
const { isParticipantRoute } = load("frontend/src/lib/routes.ts");
async function main() {
  const { analysisLabel, distressEvidence } = load(
    "frontend/src/lib/assessment.ts",
  );
  assert.equal(
    analysisLabel("MANUAL_REQUIRED", true),
    "Analysis complete · needs review",
  );
  assert.equal(
    analysisLabel("MANUAL_REQUIRED", false),
    "Manual review required",
  );
  assert.equal(analysisLabel("QUEUED", true), "QUEUED");
  assert.deepEqual(
    distressEvidence({ emotional_distress: true }, ["Nausea and diarrhea"]),
    [],
    "Legacy flags without source evidence must not display",
  );
  assert.deepEqual(
    distressEvidence(
      {
        emotional_distress: true,
        emotional_distress_evidence: ["I am anxious"],
      },
      ["Nausea and diarrhea"],
    ),
    [],
    "Invented evidence must not display",
  );
  assert.deepEqual(
    distressEvidence(
      {
        emotional_distress: true,
        emotional_distress_evidence: ["I am scared", "I am scared"],
      },
      ["I am  scared and feel unwell"],
    ),
    ["I am scared"],
  );
  assert.deepEqual(
    distressEvidence(
      {
        emotional_distress: false,
        emotional_distress_evidence: ["I am scared"],
      },
      ["I am scared"],
    ),
    [],
  );

  assert.equal(isParticipantRoute("/participants"), false);
  assert.equal(isParticipantRoute("/participant/reports/123"), true);
  assert.equal(isParticipantRoute("/participant"), true);
  const root = createRoot(document.getElementById("root"));
  const opener = document.getElementById("opener");
  opener.focus();
  let update,
    closed = 0;
  function Form() {
    const [value, setValue] = React.useState("");
    update = setValue;
    return React.createElement(
      Modal,
      {
        title: "Create trial",
        onClose: () => {
          closed++;
        },
      },
      React.createElement("input", {
        "aria-label": "Trial name",
        value,
        onChange: (e) => setValue(e.target.value),
      }),
    );
  }
  await React.act(async () => {
    root.render(React.createElement(Form));
  });
  const input = document.querySelector("input");
  input.focus();
  for (const value of ["S", "St", "Study A"]) {
    await React.act(async () => update(value));
    assert.equal(
      document.activeElement,
      input,
      "Typing must keep focus in the input",
    );
    assert.equal(input.value, value);
  }
  await React.act(async () =>
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  assert.equal(closed, 1, "Escape uses current close handler");
  await React.act(async () => root.unmount());
  assert.equal(document.activeElement, opener, "Closing restores the opener");
  console.log(
    "PASS: participant/staff route boundaries, modal typing focus, Escape and focus restoration",
  );
  await authChecks();
  await recoveryChecks();
  dom.window.close();
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

async function recoveryChecks() {
  const Link = ({ href, children, ...props }) => React.createElement("a", { href, ...props }, children);
  const root = createRoot(document.getElementById("root"));
  const Recovery = load("frontend/src/app/recover-password/page.tsx", {
    "next/link": { default: Link },
    "@/lib/auth": { useAuth: () => ({ organisation: null, signOut: async () => {} }) },
    "@/lib/portal": { post: async () => { throw new Error("No request on mount"); }, errorMessage: String },
    "@/components/ui": { Brand: () => null, ErrorBox: () => null },
  }).default;
  window.history.replaceState(null, "", "/recover-password#token_hash=synthetic-private-token");
  await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Recovery))));
  assert.equal(window.location.hash, "", "Recovery tokens must leave the browser address");
  assert.equal(document.querySelectorAll('input[type="password"]').length, 2, "StrictMode preserves the recovery form without an organisation selection");
  assert.match(document.body.textContent, /Choose a new password/);
  await React.act(async () => root.unmount());

  const calls = [];
  const directoryRoot = createRoot(document.getElementById("root"));
  const member = { id: "member", role: "admin", platform_owner: true };
  const Platform = load("frontend/src/app/platform/page.tsx", {
    "@/lib/auth": { useAuth: () => ({ member }) },
    "@/lib/portal": { request: async (path) => { calls.push(path); return { enabled: false, account_id: "own-account-id" }; }, errorMessage: String },
    "@/components/shell": { Shell: ({children}) => React.createElement("main", null, children) },
    "@/components/ui": { ErrorBox: () => null, Loading: () => null, Empty: () => null },
  }).default;
  await React.act(async () => directoryRoot.render(React.createElement(Platform)));
  assert.deepEqual(calls, ["/platform/access"], "A client owner flag must not fetch a directory when server access is denied");
  assert.match(document.body.textContent, /own-account-id/);
  await React.act(async () => directoryRoot.unmount());
  console.log("PASS: StrictMode recovery token handling and server-authorised directory access");
}

async function authChecks() {
  const helpers = load("frontend/src/lib/session.ts");
  const { idleExpired, recordActivity, ACTIVITY_KEY, IDLE_MS } = helpers;
  let now = 10000000;
  const originalNow = Date.now;
  Date.now = () => now;
  let persisted = null;
  let listener = () => {};
  let meGate = null;
  let loginCalls = 0;
  const organisation = { id: "org", entry_code: "CODE", name: "Research" };
  const signed = { access_token: "fake", user: { id: "user" } };
  const client = {
    auth: {
      onAuthStateChange: (fn) => {
        listener = fn;
        return { data: { subscription: { unsubscribe() {} } } };
      },
      getSession: async () => ({ data: { session: persisted }, error: null }),
      setSession: async () => {
        persisted = signed;
        listener("SIGNED_IN", signed);
        return { data: { session: signed }, error: null };
      },
      signOut: async () => {
        persisted = null;
        listener("SIGNED_OUT", null);
      },
    },
  };
  const portal = {
    ORGANISATION_KEY: "organisation-test",
    supabase: client,
    errorMessage: (e) => e.message,
    request: async (path) => {
      if (path.startsWith("/organisation/")) return organisation;
      if (path === "/login") {
        loginCalls++;
        return { access_token: "fake", refresh_token: "fake" };
      }
      if (path === "/me") {
        if (meGate) await meGate;
        return {
          organisation,
          membership: { id: "member", role: "staff" },
          participant: null,
          site: null,
          site_ids: [],
        };
      }
      throw new Error(path);
    },
  };
  const { AuthProvider, useAuth } = load("frontend/src/lib/auth.tsx", {
    "./portal": portal,
    "./session": helpers,
  });
  let ctx;
  function Probe() {
    ctx = useAuth();
    return null;
  }
  let root;
  async function mount() {
    root = createRoot(document.getElementById("root"));
    await React.act(async () =>
      root.render(
        React.createElement(AuthProvider, null, React.createElement(Probe)),
      ),
    );
  }
  try {
    localStorage.setItem(portal.ORGANISATION_KEY, JSON.stringify(organisation));
    await mount();
    assert.equal(ctx.loading, false);
    assert.equal(ctx.session, null);
    let release;
    meGate = new Promise((r) => (release = r));
    let login;
    await React.act(async () => {
      login = ctx.signIn("staff", "password");
    });
    assert.equal(
      ctx.loading,
      true,
      "Routes must wait until profile and session are ready",
    );
    assert.equal(ctx.member, null);
    await React.act(async () => {
      release();
      await login;
    });
    meGate = null;
    assert.equal(loginCalls, 1, "One submission signs the user in");
    assert.equal(ctx.loading, false);
    assert.equal(ctx.session.user.id, "user");
    assert.equal(ctx.member.role, "staff");
    const activity = window.sessionStorage.getItem(ACTIVITY_KEY);
    await React.act(async () => root.unmount());
    now += 4 * 60 * 1000;
    await mount();
    assert.equal(ctx.member.role, "staff", "Reload restores the role profile");
    assert.equal(ctx.session.user.id, "user", "Reload restores the session");
    assert.equal(
      window.sessionStorage.getItem(ACTIVITY_KEY),
      activity,
      "Reload must not extend idle deadline",
    );
    now += 2 * 60 * 1000;
    await React.act(async () =>
      listener("TOKEN_REFRESHED", { ...signed, access_token: "new" }),
    );
    assert.equal(
      window.sessionStorage.getItem(ACTIVITY_KEY),
      activity,
      "Token refresh is not user activity",
    );
    await React.act(async () =>
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "a" })),
    );
    assert.equal(idleExpired(), false);
    now += IDLE_MS;
    await React.act(async () =>
      window.dispatchEvent(new window.Event("focus")),
    );
    assert.equal(ctx.session, null, "Returning after idle timeout signs out");
    assert.equal(ctx.member, null);
    assert.equal(window.sessionStorage.getItem(ACTIVITY_KEY), null);
    await React.act(async () => root.unmount());
    // An expired saved session must be discarded before protected content is ready.
    persisted = signed;
    recordActivity(now - IDLE_MS);
    await mount();
    assert.equal(ctx.session, null);
    assert.equal(ctx.member, null);
    assert.equal(persisted, null);
    helpers.tabStorage.setItem("token-test", "fake-token");
    assert.equal(helpers.tabStorage.getItem("token-test"), "fake-token");
    assert.equal(
      localStorage.getItem("token-test"),
      null,
      "Tokens must not use localStorage",
    );
    console.log(
      "PASS: single-submit login readiness, reload restoration, persistent idle deadline, token refresh, activity and expired-session logout",
    );
  } finally {
    await React.act(async () => root.unmount());
    Date.now = originalNow;
  }
}

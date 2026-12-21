// Tab-scoped persistence: refresh survives, without a long-lived localStorage token.
export const IDLE_MS = 15 * 60 * 1000;
export const ACTIVITY_KEY = "clinops.activity.v1";
export const SESSION_KEY = "clinops.session.v1";
export const tabStorage = {
  getItem: (key: string) =>
    typeof window === "undefined" ? null : window.sessionStorage.getItem(key),
  setItem: (key: string, value: string) => {
    if (typeof window !== "undefined")
      window.sessionStorage.setItem(key, value);
  },
  removeItem: (key: string) => {
    if (typeof window !== "undefined") window.sessionStorage.removeItem(key);
  },
};
export function idleExpired(now = Date.now()) {
  const last = Number(tabStorage.getItem(ACTIVITY_KEY));
  return (
    !Number.isFinite(last) || last <= 0 || last > now || now - last >= IDLE_MS
  );
}
export function recordActivity(now = Date.now()) {
  tabStorage.setItem(ACTIVITY_KEY, String(now));
}
export function clearActivity() {
  tabStorage.removeItem(ACTIVITY_KEY);
}

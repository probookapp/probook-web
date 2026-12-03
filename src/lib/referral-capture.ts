/**
 * A referral code read from any page's ?ref= and kept 30 days in this browser,
 * so a visitor who lands on the home page through a shared link, reads the
 * pricing, and signs up a week later is still counted. Read by the signup
 * form; client-only.
 */
const KEY = "probook_ref";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function captureReferralFromUrl(): void {
  try {
    const code = new URLSearchParams(window.location.search).get("ref");
    if (code && /^[A-Za-z0-9-]{3,40}$/.test(code)) {
      localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() }));
    }
  } catch {
    // Storage refused (private mode): the link simply is not remembered.
  }
}

export function storedReferralCode(): string {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return "";
    const { code, at } = JSON.parse(raw) as { code?: string; at?: number };
    if (!code || !at || Date.now() - at > TTL_MS) {
      localStorage.removeItem(KEY);
      return "";
    }
    return code;
  } catch {
    return "";
  }
}

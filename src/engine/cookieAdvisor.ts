import type { BannerSignals, CookieAuditResult, CookieEntry, RuleMatch, UrlAuditResult } from './types';

const KNOWN_TRACKER_COOKIE_PREFIXES = ['_ga', '_gid', '_fbp', '_fbc', '_gcl', '__gads', 'ide', 'fr', 'muc', 'personalization_id'];

export function classifyCookie(cookie: CookieEntry): CookieEntry['category'] {
  if (cookie.category !== 'unknown') return cookie.category;
  const lower = cookie.name.toLowerCase();
  if (KNOWN_TRACKER_COOKIE_PREFIXES.some((p) => lower.startsWith(p))) {
    return lower.startsWith('_ga') || lower.startsWith('_gid') ? 'analytics' : 'advertising';
  }
  if (/^(session|sid|csrf|xsrf|auth|token|__host-|__secure-)/i.test(lower)) {
    return 'essential';
  }
  return 'unknown';
}

export function auditCookiesAndConsent(
  cookies: CookieEntry[],
  banner: BannerSignals,
  trackerCount: number,
  urlAudit: UrlAuditResult,
): CookieAuditResult {
  const rules: RuleMatch[] = [];
  let nonEssentialCount = 0;
  let insecureCookieCount = 0;

  for (const cookie of cookies) {
    const cat = classifyCookie(cookie);
    if (cat === 'analytics' || cat === 'advertising') {
      nonEssentialCount += 1;
    }
    if (!cookie.secure || (!cookie.httpOnly && cat === 'essential')) {
      insecureCookieCount += 1;
    }
  }

  if (insecureCookieCount > 0) {
    rules.push({
      id: 'COOKIE_WEAK_FLAGS',
      category: 'cookie',
      severity: 'medium',
      points: 15,
      title: `${insecureCookieCount} cookie(s) missing Secure or HttpOnly flags`,
      detail: 'Cookies without Secure/HttpOnly can be exposed over plaintext HTTP or read by injected scripts.',
    });
  }

  if (nonEssentialCount > 0 || trackerCount > 0) {
    rules.push({
      id: 'COOKIE_NON_ESSENTIAL_TRACKING',
      category: 'cookie',
      severity: nonEssentialCount >= 3 || trackerCount >= 3 ? 'medium' : 'low',
      points: 10,
      title: `${nonEssentialCount} tracking cookie(s) & ${trackerCount} tracker script(s)`,
      detail: 'Non-essential analytics/advertising identifiers are present on this page.',
    });
  }

  if (banner.darkPatternDetected) {
    rules.push({
      id: 'COOKIE_BANNER_MANIPULATION',
      category: 'cookie',
      severity: 'medium',
      points: 15,
      title: 'Consent banner uses dark patterns',
      detail: banner.precheckedMarketing
        ? 'Uncheck pre-selected marketing/partner toggles before saving preferences.'
        : 'Avoid clicking "Accept All"; look inside "Manage Preferences" to disable non-essential cookies.',
    });
  }

  // High/Critical phishing site overrides normal cookie advice
  if (urlAudit.riskLevel === 'high' || urlAudit.riskLevel === 'critical') {
    return {
      recommendation: 'avoid_site',
      headline: 'Do NOT accept cookies or submit any data — site flagged as high risk',
      summary:
        'This origin failed URL/phishing checks. Close the tab instead of interacting with its cookie banner or forms.',
      totalCookies: cookies.length,
      nonEssentialCount,
      trackerCount,
      insecureCookieCount,
      rules,
    };
  }

  if (banner.darkPatternDetected || nonEssentialCount >= 2 || trackerCount >= 2) {
    return {
      recommendation: 'reject_non_essential',
      headline: 'Reject Non-Essential Cookies (Do NOT click "Accept All")',
      summary: `Detected ${nonEssentialCount} tracking cookies, ${trackerCount} tracker scripts${banner.darkPatternDetected ? ', and a consent dark pattern' : ''}. Choose Essential Only / Reject All.`,
      totalCookies: cookies.length,
      nonEssentialCount,
      trackerCount,
      insecureCookieCount,
      rules,
    };
  }

  if (nonEssentialCount === 1 || trackerCount === 1) {
    return {
      recommendation: 'essential_only',
      headline: 'Accept Essential Cookies Only',
      summary: 'Minimal analytics detected. You can safely keep only essential session cookies enabled.',
      totalCookies: cookies.length,
      nonEssentialCount,
      trackerCount,
      insecureCookieCount,
      rules,
    };
  }

  return {
    recommendation: 'safe_minimal',
    headline: 'Safe — Essential Cookies Only',
    summary: 'No advertising trackers or manipulative consent dark patterns detected on this page.',
    totalCookies: cookies.length,
    nonEssentialCount,
    trackerCount,
    insecureCookieCount,
    rules,
  };
}

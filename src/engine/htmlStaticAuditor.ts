import { MAX_HTML_LENGTH, type AuditedForm, type BannerSignals, type HtmlAuditResult, type RuleMatch } from './types';
import { stripInvisibleControls } from './urlRiskEngine';

const TRACKER_DOMAINS = [
  'doubleclick.net',
  'googlesyndication.com',
  'google-analytics.com',
  'googletagmanager.com',
  'connect.facebook.net',
  'facebook.com/tr',
  'ads-twitter.com',
  'criteo.com',
  'taboola.com',
  'outbrain.com',
  'hotjar.com',
  'adservice',
];

const DOWNLOAD_EXT_RE = /\.(apk|xapk|exe|msi|bat|cmd|ps1|scr|iso)(\?|#|"|'|$)/i;

function extractTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i);
  return match?.[1] ? stripInvisibleControls(match[1].replace(/<[^>]+>/g, '')) : '(No title)';
}

function extractAttr(tag: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(re);
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

function getHostSafely(rawUrl: string, baseHost: string): string {
  if (!rawUrl || rawUrl.startsWith('/') || rawUrl.startsWith('#')) return baseHost;
  try {
    return new URL(rawUrl, `https://${baseHost || 'example.com'}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function auditStaticHtml(rawHtml: string, pageOriginHost: string): HtmlAuditResult {
  const bounded = rawHtml.length > MAX_HTML_LENGTH ? rawHtml.slice(0, MAX_HTML_LENGTH) : rawHtml;
  const title = extractTitle(bounded);
  const rules: RuleMatch[] = [];

  // 1. External scripts & tracker scripts (static tag scan — zero JS execution)
  const scriptTags = bounded.match(/<script\b[^>]*>/gi) ?? [];
  const externalScripts: string[] = [];
  const trackerScripts: string[] = [];

  for (const tag of scriptTags) {
    const src = extractAttr(tag, 'src');
    if (!src) continue;
    const host = getHostSafely(src, pageOriginHost);
    if (host && host !== pageOriginHost) {
      externalScripts.push(src);
    }
    if (TRACKER_DOMAINS.some((t) => src.toLowerCase().includes(t))) {
      trackerScripts.push(src);
    }
  }

  // 2. Meta-refresh hidden redirects
  const metaTags = bounded.match(/<meta\b[^>]*>/gi) ?? [];
  const metaRefreshes: string[] = [];
  for (const tag of metaTags) {
    if (/http-equiv\s*=\s*["']?refresh/i.test(tag)) {
      const content = extractAttr(tag, 'content');
      if (content) metaRefreshes.push(content);
    }
  }
  if (metaRefreshes.length > 0) {
    rules.push({
      id: 'HTML_META_REFRESH',
      category: 'html',
      severity: 'medium',
      points: 20,
      title: 'Automatic meta-refresh redirect in HTML',
      detail: 'Page attempts to redirect visitors automatically via <meta http-equiv="refresh">.',
      evidence: metaRefreshes[0],
    });
  }

  // 3. Forms & sensitive credential harvesting checks
  const formMatches = [...bounded.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
  const forms: AuditedForm[] = [];
  for (const match of formMatches) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    const action = extractAttr(`<form ${attrs}>`, 'action') || '(same-page)';
    const method = (extractAttr(`<form ${attrs}>`, 'method') || 'GET').toUpperCase();
    const hasPasswordOrCard =
      /type\s*=\s*["']?password/i.test(body) ||
      /(cvv|cardnumber|card-number|otp|aadhaar|pan\b|pin\b|netbanking)/i.test(body);
    const insecureHttp = action.toLowerCase().startsWith('http://');
    const actionHost = getHostSafely(action, pageOriginHost);
    const crossOrigin = Boolean(actionHost && pageOriginHost && actionHost !== pageOriginHost);

    forms.push({ action, method, hasPasswordOrCard, insecureHttp, crossOrigin });

    if (hasPasswordOrCard && insecureHttp) {
      rules.push({
        id: 'HTML_INSECURE_CREDENTIAL_FORM',
        category: 'html',
        severity: 'critical',
        points: 50,
        title: 'Credential/card form submits over unencrypted HTTP',
        detail: `Sensitive inputs submit to "${action}" without TLS encryption.`,
        evidence: action,
      });
    } else if (hasPasswordOrCard && crossOrigin) {
      rules.push({
        id: 'HTML_CROSS_ORIGIN_CRED_FORM',
        category: 'html',
        severity: 'high',
        points: 35,
        title: 'Credential form posts to a different domain',
        detail: `Form collects password/OTP/card fields and sends them to external host "${actionHost}".`,
        evidence: action,
      });
    }
  }

  // 4. Downloadable payloads inside anchors
  const anchorTags = bounded.match(/<a\b[^>]*>/gi) ?? [];
  const downloadLinks: string[] = [];
  for (const tag of anchorTags) {
    const href = extractAttr(tag, 'href');
    const hasDownloadAttr = /\bdownload\b/i.test(tag);
    if (href && (hasDownloadAttr || DOWNLOAD_EXT_RE.test(href))) {
      downloadLinks.push(href);
    }
  }
  if (downloadLinks.some((d) => DOWNLOAD_EXT_RE.test(d))) {
    rules.push({
      id: 'HTML_EXECUTABLE_LINK',
      category: 'html',
      severity: 'high',
      points: 35,
      title: 'Page promotes executable/APK download link',
      detail: 'Static scan found direct links to installable files (.apk/.exe) inside the page.',
      evidence: downloadLinks[0],
    });
  }

  // 5. Cookie consent dark-pattern audit
  const lowerHtml = bounded.toLowerCase();
  const hasAcceptAll = /(accept all|allow all|agree to all|i accept all)/i.test(lowerHtml);
  const hasRejectAll = /(reject all|decline all|deny all|essential only|necessary only)/i.test(lowerHtml);
  const precheckedMarketing =
    /<input\b[^>]*checked[^>]*>/i.test(bounded) &&
    /(marketing|advertising|personalized ads|third-party|partner sharing)/i.test(lowerHtml);
  const darkPatternDetected =
    (hasAcceptAll && !hasRejectAll) || precheckedMarketing;

  const bannerSignals: BannerSignals = {
    hasAcceptAll,
    hasRejectAll,
    precheckedMarketing,
    darkPatternDetected,
  };

  if (darkPatternDetected) {
    rules.push({
      id: 'HTML_COOKIE_DARK_PATTERN',
      category: 'cookie',
      severity: 'medium',
      points: 12,
      title: 'Cookie consent dark pattern detected',
      detail: precheckedMarketing
        ? 'Consent banner pre-checks marketing/advertising boxes.'
        : 'Banner offers "Accept All" without an equally visible "Reject All / Essential Only" option.',
    });
  }

  if (trackerScripts.length > 0) {
    rules.push({
      id: 'HTML_THIRD_PARTY_TRACKERS',
      category: 'cookie',
      severity: trackerScripts.length >= 3 ? 'medium' : 'low',
      points: Math.min(18, trackerScripts.length * 5),
      title: `${trackerScripts.length} third-party ad/analytics tracker script(s) found`,
      detail: 'External tracking scripts can profile browsing behavior across sites.',
      evidence: trackerScripts.slice(0, 3).join(', '),
    });
  }

  const scoreDelta = rules.reduce((sum, r) => sum + r.points, 0);

  return {
    title,
    externalScripts,
    trackerScripts,
    forms,
    metaRefreshes,
    downloadLinks,
    bannerSignals,
    rules,
    scoreDelta,
  };
}

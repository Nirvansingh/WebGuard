import { MAX_URL_LENGTH, type RiskLevel, type RuleMatch, type UrlAuditResult, type VerdictAction } from './types';

// Map-backed brand registry avoids prototype pollution on arbitrary hostname tokens.
const PROTECTED_BRANDS = new Map<string, string[]>([
  ['sbi', ['sbi.co.in', 'onlinesbi.sbi', 'sbi.co']],
  ['hdfc', ['hdfcbank.com', 'hdfc.com']],
  ['icici', ['icicibank.com']],
  ['axis', ['axisbank.com']],
  ['paytm', ['paytm.com', 'paytmbank.com']],
  ['phonepe', ['phonepe.com']],
  ['google', ['google.com', 'google.co.in', 'accounts.google.com']],
  ['uidai', ['uidai.gov.in', 'myaadhaar.uidai.gov.in']],
  ['epfo', ['epfindia.gov.in']],
  ['trai', ['trai.gov.in']],
  ['sancharsaathi', ['sancharsaathi.gov.in']],
  ['cybercrime', ['cybercrime.gov.in']],
  ['indiapost', ['indiapost.gov.in']],
  ['mahavitaran', ['mahadiscom.in']],
  ['echallan', ['echallan.parivahan.gov.in']],
  ['paypal', ['paypal.com']],
  ['microsoft', ['microsoft.com', 'login.microsoftonline.com']],
]);

const RISKY_TLDS = new Set([
  'top',
  'xyz',
  'click',
  'icu',
  'vip',
  'shop',
  'cfd',
  'gq',
  'tk',
  'ml',
  'ga',
  'buzz',
  'work',
  'link',
]);

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.ly',
  'rb.gy',
  'cutt.ly',
  'is.gd',
  'shorturl.at',
  'ow.ly',
]);

const EXECUTABLE_PATH_RE = /\.(apk|xapk|exe|msi|bat|cmd|ps1|vbs|scr|iso|dmg)(\?|#|$)/i;
const URL_DECEPTIVE_KEYWORDS = [
  'kyc',
  'verify',
  'blocked',
  'suspend',
  'suspended',
  'refund',
  'challan',
  'urgent',
  'login',
  'secure-update',
  'claim-prize',
  'electricity-bill',
];

export function stripInvisibleControls(raw: string): string {
  // Remove zero-width & ASCII control chars except standard printable range
  return raw.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\uFEFF]/g, '').trim();
}

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function scoreToRiskLevel(score: number): RiskLevel {
  const safeScore = clampScore(score);
  if (safeScore >= 70) return 'critical';
  if (safeScore >= 45) return 'high';
  if (safeScore >= 20) return 'caution';
  return 'safe';
}

export function scoreToVerdict(score: number): VerdictAction {
  const safeScore = clampScore(score);
  if (safeScore >= 45) return 'do_not_visit';
  if (safeScore >= 20) return 'caution_inspect';
  return 'visit';
}

function isIpv4Literal(host: string): boolean {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(host);
}

function isPrivateOrLoopbackHost(host: string): { blocked: boolean; reason?: string } {
  const lower = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return { blocked: true, reason: 'Empty hostname' };
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower === '::1') {
    return { blocked: true, reason: 'Loopback host blocked for SSRF protection' };
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(lower)) {
    return { blocked: true, reason: 'Numeric/hex IP notation blocked' };
  }
  if (isIpv4Literal(lower)) {
    const parts = lower.split('.').map((n) => Number(n));
    const a = parts[0] ?? -1;
    const b = parts[1] ?? -1;
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return { blocked: true, reason: `Private/reserved IPv4 range (${lower}) blocked` };
    }
  }
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return { blocked: true, reason: 'Private/link-local IPv6 range blocked' };
  }
  return { blocked: false };
}

function detectMixedScriptOrHomoglyph(host: string): boolean {
  // Detects Cyrillic (\u0400-\u04FF) or Greek (\u0370-\u03FF) mixed with ASCII Latin in hostname
  const hasAsciiLatin = /[a-z]/i.test(host);
  const hasCyrillicOrGreek = /[\u0370-\u03FF\u0400-\u04FF]/.test(host);
  return hasAsciiLatin && hasCyrillicOrGreek;
}

function hostnameMatchesAllowed(hostname: string, allowedList: string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowedList.some((allowed) => lower === allowed || lower.endsWith(`.${allowed}`));
}

export function analyzeUrl(rawInput: string): UrlAuditResult {
  const cleaned = stripInvisibleControls(rawInput);
  const truncated = cleaned.length > MAX_URL_LENGTH;
  const bounded = truncated ? cleaned.slice(0, MAX_URL_LENGTH) : cleaned;
  const rules: RuleMatch[] = [];

  if (!bounded) {
    return {
      normalizedUrl: '',
      hostname: '',
      protocol: '',
      score: 0,
      riskLevel: 'safe',
      verdict: 'visit',
      ssrfBlocked: true,
      ssrfReason: 'No URL provided',
      truncated,
      rules: [
        {
          id: 'URL_EMPTY',
          category: 'url',
          severity: 'low',
          points: 0,
          title: 'Empty URL input',
          detail: 'Enter or click a URL to evaluate.',
        },
      ],
    };
  }

  // Reject dangerous executable/script URI schemes immediately
  const schemeMatch = bounded.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  const explicitScheme = schemeMatch?.[1]?.toLowerCase() ?? '';
  if (
    explicitScheme &&
    !['http', 'https'].includes(explicitScheme)
  ) {
    const isScriptScheme = ['javascript', 'data', 'vbscript', 'intent', 'file'].includes(explicitScheme);
    rules.push({
      id: 'URL_DANGEROUS_SCHEME',
      category: 'url',
      severity: 'critical',
      points: isScriptScheme ? 95 : 70,
      title: `Dangerous URI scheme (${explicitScheme}:)`,
      detail: `Scheme "${explicitScheme}:" can execute inline code, access local files, or trigger unexpected app intents instead of loading a webpage.`,
      evidence: bounded.slice(0, 120),
    });
    const score = clampScore(rules.reduce((acc, r) => acc + r.points, 0));
    return {
      normalizedUrl: bounded,
      hostname: '',
      protocol: `${explicitScheme}:`,
      score,
      riskLevel: scoreToRiskLevel(score),
      verdict: scoreToVerdict(score),
      ssrfBlocked: true,
      ssrfReason: `Non-HTTP(S) scheme "${explicitScheme}:" blocked from background fetch`,
      truncated,
      rules,
    };
  }

  const candidateUrl = explicitScheme ? bounded : `https://${bounded}`;
  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    rules.push({
      id: 'URL_MALFORMED',
      category: 'url',
      severity: 'high',
      points: 55,
      title: 'Malformed or obfuscated URL syntax',
      detail: 'The URL failed standard RFC parsing, which is commonly used to bypass naive link checkers.',
      evidence: bounded.slice(0, 120),
    });
    const score = clampScore(55);
    return {
      normalizedUrl: bounded,
      hostname: '',
      protocol: '',
      score,
      riskLevel: scoreToRiskLevel(score),
      verdict: scoreToVerdict(score),
      ssrfBlocked: true,
      ssrfReason: 'Malformed URL cannot be safely fetched',
      truncated,
      rules,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  const protocol = parsed.protocol.toLowerCase();

  // Check raw input for Unicode homoglyphs before Punycode normalization masks them
  const rawHostSegment = candidateUrl.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0] ?? '';
  if (detectMixedScriptOrHomoglyph(rawHostSegment)) {
    rules.push({
      id: 'URL_HOMOGLYPH',
      category: 'url',
      severity: 'critical',
      points: 65,
      title: 'Mixed-script Unicode homoglyph detected',
      detail: 'Domain mixes Cyrillic/Greek lookalike characters with Latin letters to impersonate a legitimate site.',
      evidence: rawHostSegment,
    });
  }

  if (hostname.includes('xn--')) {
    rules.push({
      id: 'URL_PUNYCODE',
      category: 'url',
      severity: 'high',
      points: 45,
      title: 'Punycode (IDN) domain detected',
      detail: 'Encoded "xn--" domain can visually mimic trusted brands using international characters.',
      evidence: hostname,
    });
  }

  if (parsed.username || parsed.password || rawHostSegment.includes('@')) {
    rules.push({
      id: 'URL_USERINFO_SPOOF',
      category: 'url',
      severity: 'critical',
      points: 65,
      title: '"@" credential/authority spoofing',
      detail: 'Text before "@" is treated as a username while the browser actually connects to the host after "@".',
      evidence: rawHostSegment,
    });
  }

  const ssrf = isPrivateOrLoopbackHost(hostname);
  if (ssrf.blocked) {
    rules.push({
      id: 'URL_SSRF_PRIVATE_HOST',
      category: 'ssrf',
      severity: 'high',
      points: 50,
      title: 'Local/private network target blocked',
      detail: ssrf.reason ?? 'Targets internal/loopback infrastructure.',
      evidence: hostname,
    });
  } else if (isIpv4Literal(hostname)) {
    rules.push({
      id: 'URL_RAW_IP',
      category: 'url',
      severity: 'high',
      points: 45,
      title: 'Raw IP address instead of domain name',
      detail: 'Legitimate banks and government portals rarely serve login/payment pages from a bare IPv4 address.',
      evidence: hostname,
    });
  }

  if (protocol === 'http:') {
    rules.push({
      id: 'URL_INSECURE_HTTP',
      category: 'url',
      severity: 'medium',
      points: 25,
      title: 'Unencrypted HTTP connection',
      detail: 'Traffic is unencrypted; credentials, cookies, and downloads can be intercepted or altered.',
      evidence: protocol,
    });
  }

  const labels = hostname.split('.').filter(Boolean);
  const tld = labels[labels.length - 1] ?? '';
  if (RISKY_TLDS.has(tld)) {
    rules.push({
      id: 'URL_RISKY_TLD',
      category: 'url',
      severity: 'medium',
      points: 25,
      title: `High-abuse top-level domain (.${tld})`,
      detail: `The ".${tld}" TLD is heavily over-represented in disposable phishing campaigns.`,
      evidence: hostname,
    });
  }

  if (labels.length >= 5) {
    rules.push({
      id: 'URL_EXCESSIVE_SUBDOMAINS',
      category: 'url',
      severity: 'medium',
      points: 20,
      title: 'Excessive subdomain nesting',
      detail: `Hostname has ${labels.length} dot-separated levels, often used to push the real domain out of view on mobile.`,
      evidence: hostname,
    });
  }

  if (SHORTENER_HOSTS.has(hostname)) {
    rules.push({
      id: 'URL_SHORTENER',
      category: 'url',
      severity: 'medium',
      points: 25,
      title: 'Opaque URL shortener',
      detail: 'Shortened URL hides the true destination; run Background Inspection before visiting.',
      evidence: hostname,
    });
  }

  const fullPath = `${parsed.pathname}${parsed.search}`;
  const execMatch = fullPath.match(EXECUTABLE_PATH_RE);
  if (execMatch) {
    rules.push({
      id: 'URL_EXECUTABLE_PAYLOAD',
      category: 'url',
      severity: 'critical',
      points: 60,
      title: `Direct executable / sideload link (${execMatch[1]?.toUpperCase()})`,
      detail: 'Links pointing directly to .apk or desktop installers are a primary vector for OTP-stealing trojans.',
      evidence: parsed.pathname,
    });
  }

  // Brand impersonation check (host contains protected brand token, but root domain is not official)
  const hostNoDots = hostname.replace(/[^a-z0-9]/g, '');
  for (const [brand, officialDomains] of PROTECTED_BRANDS.entries()) {
    if (hostNoDots.includes(brand) && !hostnameMatchesAllowed(hostname, officialDomains)) {
      rules.push({
        id: 'URL_BRAND_IMPERSONATION',
        category: 'url',
        severity: 'critical',
        points: 55,
        title: `Possible "${brand.toUpperCase()}" brand impersonation`,
        detail: `Domain mentions "${brand}" but is not an official domain (${officialDomains.join(', ')}).`,
        evidence: hostname,
      });
      break;
    }
  }

  // Deceptive lure keywords in host/path
  const lowerCombined = `${hostname}${parsed.pathname}`.toLowerCase();
  const matchedKeywords = URL_DECEPTIVE_KEYWORDS.filter((kw) => lowerCombined.includes(kw));
  if (matchedKeywords.length > 0 && !hostname.endsWith('.gov.in')) {
    rules.push({
      id: 'URL_LURE_KEYWORDS',
      category: 'url',
      severity: matchedKeywords.length >= 2 ? 'high' : 'medium',
      points: Math.min(30, matchedKeywords.length * 12),
      title: 'Urgency / KYC / Verification lure tokens in URL',
      detail: `URL contains common phishing path/domain keywords: ${matchedKeywords.join(', ')}.`,
      evidence: matchedKeywords.join(', '),
    });
  }

  const score = clampScore(rules.reduce((sum, r) => sum + r.points, 0));
  return {
    normalizedUrl: parsed.toString(),
    hostname,
    protocol,
    score,
    riskLevel: scoreToRiskLevel(score),
    verdict: scoreToVerdict(score),
    ssrfBlocked: ssrf.blocked,
    ssrfReason: ssrf.reason,
    truncated,
    rules,
  };
}

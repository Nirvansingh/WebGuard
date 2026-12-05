export const MAX_URL_LENGTH = 2048;
export const MAX_HTML_LENGTH = 50000;
export const MAX_FILENAME_LENGTH = 255;
export const MAX_HISTORY_ITEMS = 25;

export type RiskLevel = 'safe' | 'caution' | 'high' | 'critical';
export type VerdictAction = 'visit' | 'caution_inspect' | 'do_not_visit';

export interface RuleMatch {
  id: string;
  category: 'url' | 'ssrf' | 'html' | 'cookie' | 'download';
  severity: 'low' | 'medium' | 'high' | 'critical';
  points: number;
  title: string;
  detail: string;
  evidence?: string;
}

export interface UrlAuditResult {
  normalizedUrl: string;
  hostname: string;
  protocol: string;
  score: number;
  riskLevel: RiskLevel;
  verdict: VerdictAction;
  ssrfBlocked: boolean;
  ssrfReason?: string;
  truncated: boolean;
  rules: RuleMatch[];
}

export interface CookieEntry {
  name: string;
  domain: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
  category: 'essential' | 'analytics' | 'advertising' | 'unknown';
}

export interface BannerSignals {
  hasAcceptAll: boolean;
  hasRejectAll: boolean;
  precheckedMarketing: boolean;
  darkPatternDetected: boolean;
  bannerText?: string;
}

export interface AuditedForm {
  action: string;
  method: string;
  hasPasswordOrCard: boolean;
  insecureHttp: boolean;
  crossOrigin: boolean;
}

export interface HtmlAuditResult {
  title: string;
  externalScripts: string[];
  trackerScripts: string[];
  forms: AuditedForm[];
  metaRefreshes: string[];
  downloadLinks: string[];
  bannerSignals: BannerSignals;
  rules: RuleMatch[];
  scoreDelta: number;
}

export type CookieRecommendation =
  | 'safe_minimal'
  | 'essential_only'
  | 'reject_non_essential'
  | 'avoid_site';

export interface CookieAuditResult {
  recommendation: CookieRecommendation;
  headline: string;
  summary: string;
  totalCookies: number;
  nonEssentialCount: number;
  trackerCount: number;
  insecureCookieCount: number;
  rules: RuleMatch[];
}

export type DownloadGuardMode = 'risky_only' | 'ask_all';

export interface DownloadAuditResult {
  filename: string;
  sourceUrl: string;
  mimeType: string;
  shouldPause: boolean;
  score: number;
  riskLevel: RiskLevel;
  recommendation: 'cancel_delete' | 'confirm_carefully' | 'allow';
  rules: RuleMatch[];
}

export type AgentStepStatus = 'passed' | 'warning' | 'blocked' | 'skipped';

export interface AgentStep {
  stepNumber: number;
  name: string;
  status: AgentStepStatus;
  summary: string;
  evidence?: string;
  durationMs: number;
}

export interface AgentInspectionReport {
  id: string;
  timestamp: number;
  urlAudit: UrlAuditResult;
  htmlAudit: HtmlAuditResult | null;
  cookieAudit: CookieAuditResult | null;
  combinedScore: number;
  combinedRisk: RiskLevel;
  verdict: VerdictAction;
  steps: AgentStep[];
  aiSummary?: string;
  sourceMode: 'sandbox_site' | 'live_url_triage' | 'custom_html';
}

export interface ScanHistoryItem {
  id: string;
  timestamp: number;
  url: string;
  hostname: string;
  combinedScore: number;
  combinedRisk: RiskLevel;
  verdict: VerdictAction;
  topReason: string;
}

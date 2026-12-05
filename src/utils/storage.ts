import {
  MAX_HISTORY_ITEMS,
  type DownloadGuardMode,
  type RiskLevel,
  type ScanHistoryItem,
  type VerdictAction,
} from '../engine/types';

const HISTORY_KEY = 'phishguard_scan_history_v1';
const DOWNLOAD_MODE_KEY = 'phishguard_download_mode_v1';

const VALID_RISKS = new Set<RiskLevel>(['safe', 'caution', 'high', 'critical']);
const VALID_VERDICTS = new Set<VerdictAction>(['visit', 'caution_inspect', 'do_not_visit']);

function isPlainSafeRecord(value: unknown): value is ScanHistoryItem {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    obj.id.length <= 64 &&
    typeof obj.timestamp === 'number' &&
    Number.isFinite(obj.timestamp) &&
    typeof obj.url === 'string' &&
    obj.url.length <= 2048 &&
    typeof obj.hostname === 'string' &&
    obj.hostname.length <= 255 &&
    typeof obj.combinedScore === 'number' &&
    Number.isFinite(obj.combinedScore) &&
    obj.combinedScore >= 0 &&
    obj.combinedScore <= 100 &&
    typeof obj.combinedRisk === 'string' &&
    VALID_RISKS.has(obj.combinedRisk as RiskLevel) &&
    typeof obj.verdict === 'string' &&
    VALID_VERDICTS.has(obj.verdict as VerdictAction) &&
    typeof obj.topReason === 'string' &&
    obj.topReason.length <= 300
  );
}

export function loadScanHistory(): ScanHistoryItem[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      window.localStorage.removeItem(HISTORY_KEY);
      return [];
    }
    return parsed.filter(isPlainSafeRecord).slice(0, MAX_HISTORY_ITEMS);
  } catch {
    try {
      window.localStorage.removeItem(HISTORY_KEY);
    } catch {
      // Ignore storage failures in restricted contexts
    }
    return [];
  }
}

export function saveScanHistory(items: ScanHistoryItem[]): ScanHistoryItem[] {
  const sanitized = items.filter(isPlainSafeRecord).slice(0, MAX_HISTORY_ITEMS);
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore quota/storage errors safely
  }
  return sanitized;
}

export function clearScanHistory(): void {
  try {
    window.localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore
  }
}

export function loadDownloadMode(): DownloadGuardMode {
  try {
    const raw = window.localStorage.getItem(DOWNLOAD_MODE_KEY);
    return raw === 'ask_all' ? 'ask_all' : 'risky_only';
  } catch {
    return 'risky_only';
  }
}

export function saveDownloadMode(mode: DownloadGuardMode): void {
  try {
    window.localStorage.setItem(DOWNLOAD_MODE_KEY, mode);
  } catch {
    // Ignore
  }
}

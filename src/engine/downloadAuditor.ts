import {
  MAX_FILENAME_LENGTH,
  type DownloadAuditResult,
  type DownloadGuardMode,
  type RuleMatch,
} from './types';
import { analyzeUrl, clampScore, scoreToRiskLevel, stripInvisibleControls } from './urlRiskEngine';

const CRITICAL_EXTENSIONS = new Set(['apk', 'xapk', 'exe', 'msi', 'bat', 'cmd', 'ps1', 'vbs', 'scr', 'hta', 'jar']);
const CAUTION_EXTENSIONS = new Set(['zip', 'rar', '7z', 'iso', 'dmg', 'pkg', 'docm', 'xlsm']);
const BENIGN_DOC_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt', 'csv', 'json']);

export function auditDownload(
  rawFilename: string,
  rawSourceUrl: string,
  rawMimeType: string,
  mode: DownloadGuardMode,
): DownloadAuditResult {
  const filename = stripInvisibleControls(rawFilename).slice(0, MAX_FILENAME_LENGTH) || 'unknown_file';
  const sourceUrl = stripInvisibleControls(rawSourceUrl);
  const mimeType = stripInvisibleControls(rawMimeType) || 'application/octet-stream';
  const rules: RuleMatch[] = [];

  const parts = filename.split('.').filter(Boolean);
  const finalExt = (parts.length > 1 ? parts[parts.length - 1] : '')?.toLowerCase() ?? '';
  const prevExt = (parts.length > 2 ? parts[parts.length - 2] : '')?.toLowerCase() ?? '';

  // 1. Double-extension disguise (e.g. invoice.pdf.exe or challan.jpg.apk)
  if (parts.length >= 3 && BENIGN_DOC_EXTENSIONS.has(prevExt) && CRITICAL_EXTENSIONS.has(finalExt)) {
    rules.push({
      id: 'DL_DOUBLE_EXTENSION',
      category: 'download',
      severity: 'critical',
      points: 75,
      title: `Disguised double extension (.${prevExt}.${finalExt})`,
      detail: `File pretends to be a ".${prevExt}" document but is actually an executable ".${finalExt}" program.`,
      evidence: filename,
    });
  } else if (CRITICAL_EXTENSIONS.has(finalExt)) {
    rules.push({
      id: 'DL_EXECUTABLE_EXT',
      category: 'download',
      severity: 'critical',
      points: 65,
      title: `High-risk executable/installer (.${finalExt})`,
      detail:
        finalExt === 'apk' || finalExt === 'xapk'
          ? 'Side-loaded Android APKs outside official app stores are the #1 vector for OTP/banking trojans in India.'
          : `".${finalExt}" files execute code directly on your device.`,
      evidence: filename,
    });
  } else if (CAUTION_EXTENSIONS.has(finalExt)) {
    rules.push({
      id: 'DL_ARCHIVE_OR_MACRO',
      category: 'download',
      severity: 'medium',
      points: 30,
      title: `Archive / disk-image / macro file (.${finalExt})`,
      detail: 'Archives and macro-enabled documents can conceal executables inside.',
      evidence: filename,
    });
  }

  // 2. MIME mismatch sanity check (e.g. claims application/pdf but ends in .exe/.apk)
  if (
    mimeType.toLowerCase().includes('pdf') &&
    CRITICAL_EXTENSIONS.has(finalExt)
  ) {
    rules.push({
      id: 'DL_MIME_MISMATCH',
      category: 'download',
      severity: 'high',
      points: 30,
      title: 'MIME type contradicts file extension',
      detail: `Server reported MIME "${mimeType}" while filename ends with ".${finalExt}".`,
      evidence: `${mimeType} vs .${finalExt}`,
    });
  }

  // 3. Evaluate origin URL risk
  const urlAudit = analyzeUrl(sourceUrl);
  if (urlAudit.score >= 20) {
    rules.push({
      id: 'DL_RISKY_SOURCE_URL',
      category: 'download',
      severity: urlAudit.score >= 45 ? 'high' : 'medium',
      points: Math.min(40, Math.round(urlAudit.score * 0.5)),
      title: `Download originates from flagged URL (score ${urlAudit.score}/100)`,
      detail: urlAudit.rules[0]?.title ?? 'Origin URL triggered phishing/security rules.',
      evidence: urlAudit.hostname || sourceUrl,
    });
  }

  const score = clampScore(rules.reduce((sum, r) => sum + r.points, 0));
  const riskLevel = scoreToRiskLevel(score);
  const isRisky = score >= 20;
  const shouldPause = mode === 'ask_all' ? true : isRisky;

  const recommendation =
    score >= 45
      ? 'cancel_delete'
      : shouldPause
        ? 'confirm_carefully'
        : 'allow';

  return {
    filename,
    sourceUrl: urlAudit.normalizedUrl || sourceUrl,
    mimeType,
    shouldPause,
    score,
    riskLevel,
    recommendation,
    rules,
  };
}

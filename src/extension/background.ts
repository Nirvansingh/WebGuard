import { auditCookiesAndConsent } from '../engine/cookieAdvisor';
import { auditDownload } from '../engine/downloadAuditor';
import { auditStaticHtml } from '../engine/htmlStaticAuditor';
import type {
  CookieAuditResult,
  CookieEntry,
  DownloadAuditResult,
  DownloadGuardMode,
  HtmlAuditResult,
  UrlAuditResult,
} from '../engine/types';
import { analyzeUrl } from '../engine/urlRiskEngine';

interface PendingNavRecord {
  scanId: string;
  urlAudit: UrlAuditResult;
  createdAt: number;
}

interface PendingDownloadRecord {
  downloadId: number;
  audit: DownloadAuditResult;
}

interface TabInspectionRecord {
  urlAudit: UrlAuditResult;
  htmlAudit: HtmlAuditResult | null;
  cookieAudit: CookieAuditResult | null;
  fetchNote: string;
  updatedAt: number;
}

const MODE_KEY = 'maaai_download_mode';
const ALLOW_ONCE_PREFIX = 'maaai_allow_once_';
const PENDING_NAV_PREFIX = 'maaai_pending_nav_';
const PENDING_DL_PREFIX = 'maaai_pending_dl_';
const TAB_REPORT_PREFIX = 'maaai_tab_report_';

async function getDownloadMode(): Promise<DownloadGuardMode> {
  const res = await chrome.storage.local.get(MODE_KEY);
  return res[MODE_KEY] === 'ask_all' ? 'ask_all' : 'risky_only';
}

async function inspectUrlSafelyInBackground(rawUrl: string, tabId?: number): Promise<TabInspectionRecord> {
  const urlAudit = analyzeUrl(rawUrl);
  let htmlAudit: HtmlAuditResult | null = null;
  let fetchNote = '';

  if (urlAudit.ssrfBlocked) {
    fetchNote = urlAudit.ssrfReason ?? 'Local or private network target skipped.';
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(urlAudit.normalizedUrl, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'follow',
        signal: controller.signal,
      });
      const text = (await response.text()).slice(0, 50000);
      htmlAudit = auditStaticHtml(text, urlAudit.hostname);
      fetchNote = `Checked ${text.length} bytes statically without running scripts or sending cookies.`;
    } catch {
      fetchNote = 'Could not fetch page body in background (offline or blocked).';
    } finally {
      clearTimeout(timer);
    }
  }

  let cookieEntries: CookieEntry[] = [];
  if (!urlAudit.ssrfBlocked && urlAudit.normalizedUrl.startsWith('http')) {
    try {
      const rawCookies = await chrome.cookies.getAll({ url: urlAudit.normalizedUrl });
      cookieEntries = rawCookies.map((c) => ({
        name: c.name,
        domain: c.domain,
        httpOnly: c.httpOnly,
        secure: c.secure,
        sameSite:
          c.sameSite === 'strict' ? 'Strict' : c.sameSite === 'lax' ? 'Lax' : 'None',
        category: 'unknown',
      }));
    } catch {
      cookieEntries = [];
    }
  }

  const bannerSignals = htmlAudit?.bannerSignals ?? {
    hasAcceptAll: false,
    hasRejectAll: false,
    precheckedMarketing: false,
    darkPatternDetected: false,
  };

  const cookieAudit = auditCookiesAndConsent(
    cookieEntries,
    bannerSignals,
    htmlAudit?.trackerScripts.length ?? 0,
    urlAudit,
  );

  const record: TabInspectionRecord = {
    urlAudit,
    htmlAudit,
    cookieAudit,
    fetchNote,
    updatedAt: Date.now(),
  };

  if (typeof tabId === 'number' && tabId >= 0) {
    await chrome.storage.session.set({ [`${TAB_REPORT_PREFIX}${tabId}`]: record });
    const hasRisk = urlAudit.score >= 20 || cookieAudit.recommendation === 'reject_non_essential';
    await chrome.action.setBadgeText({ tabId, text: hasRisk ? '!' : '' });
    if (hasRisk) {
      await chrome.action.setBadgeBackgroundColor({
        tabId,
        color: urlAudit.score >= 45 ? '#DC2626' : '#D97706',
      });
    }
  }

  return record;
}

// 1. Pre-visit navigation interception
chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return;
  if (!details.url.startsWith('http://') && !details.url.startsWith('https://')) return;

  const audit = analyzeUrl(details.url);
  if (audit.verdict !== 'do_not_visit') {
    void inspectUrlSafelyInBackground(details.url, details.tabId);
    return;
  }

  const allowKey = `${ALLOW_ONCE_PREFIX}${audit.normalizedUrl}`;
  const allowed = await chrome.storage.session.get(allowKey);
  if (allowed[allowKey]) {
    await chrome.storage.session.remove(allowKey);
    return;
  }

  const scanId = `nav_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const pending: PendingNavRecord = { scanId, urlAudit: audit, createdAt: Date.now() };
  await chrome.storage.session.set({ [`${PENDING_NAV_PREFIX}${scanId}`]: pending });

  const warningUrl = chrome.runtime.getURL(`warning.html?scanId=${encodeURIComponent(scanId)}`);
  await chrome.tabs.update(details.tabId, { url: warningUrl });
});

// 2. Download interception
chrome.downloads.onCreated.addListener(async (item) => {
  const mode = await getDownloadMode();
  const filename = item.filename || item.url.split('/').pop() || 'download';
  const audit = auditDownload(filename, item.finalUrl || item.url, item.mime || '', mode);

  if (!audit.shouldPause) return;

  try {
    await chrome.downloads.pause(item.id);
  } catch {
    // Download may already have finished before pause arrived
  }

  const record: PendingDownloadRecord = { downloadId: item.id, audit };
  await chrome.storage.session.set({ [`${PENDING_DL_PREFIX}${item.id}`]: record });

  const guardUrl = chrome.runtime.getURL(`download-guard.html?downloadId=${item.id}`);
  await chrome.windows.create({
    url: guardUrl,
    type: 'popup',
    width: 460,
    height: 520,
  });
});

// 3. Message handler for popup, content script, warning gate, and download guard
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handle = async () => {
    switch (message?.type) {
      case 'CHECK_HOVER_URL': {
        return analyzeUrl(String(message.url ?? ''));
      }
      case 'GET_TAB_STATUS': {
        const tabId = typeof message.tabId === 'number' ? message.tabId : sender.tab?.id;
        if (typeof tabId !== 'number') return null;
        const stored = await chrome.storage.session.get(`${TAB_REPORT_PREFIX}${tabId}`);
        if (stored[`${TAB_REPORT_PREFIX}${tabId}`]) {
          return stored[`${TAB_REPORT_PREFIX}${tabId}`];
        }
        if (typeof message.url === 'string' && message.url.startsWith('http')) {
          return inspectUrlSafelyInBackground(message.url, tabId);
        }
        return null;
      }
      case 'INSPECT_URL_BG': {
        const targetTabId = typeof message.tabId === 'number' ? message.tabId : undefined;
        return inspectUrlSafelyInBackground(String(message.url ?? ''), targetTabId);
      }
      case 'ALLOW_ONCE_AND_NAVIGATE': {
        const scanId = String(message.scanId ?? '');
        const stored = await chrome.storage.session.get(`${PENDING_NAV_PREFIX}${scanId}`);
        const rec = stored[`${PENDING_NAV_PREFIX}${scanId}`] as PendingNavRecord | undefined;
        if (!rec || rec.urlAudit.ssrfBlocked) return { ok: false };
        const target = rec.urlAudit.normalizedUrl;
        if (!target.startsWith('http://') && !target.startsWith('https://')) return { ok: false };
        await chrome.storage.session.set({ [`${ALLOW_ONCE_PREFIX}${target}`]: true });
        await chrome.storage.session.remove(`${PENDING_NAV_PREFIX}${scanId}`);
        if (sender.tab?.id !== undefined) {
          await chrome.tabs.update(sender.tab.id, { url: target });
        }
        return { ok: true };
      }
      case 'GET_PENDING_NAV': {
        const scanId = String(message.scanId ?? '');
        const stored = await chrome.storage.session.get(`${PENDING_NAV_PREFIX}${scanId}`);
        return stored[`${PENDING_NAV_PREFIX}${scanId}`] ?? null;
      }
      case 'GET_PENDING_DOWNLOAD': {
        const id = Number(message.downloadId);
        const stored = await chrome.storage.session.get(`${PENDING_DL_PREFIX}${id}`);
        return stored[`${PENDING_DL_PREFIX}${id}`] ?? null;
      }
      case 'RESOLVE_DOWNLOAD': {
        const id = Number(message.downloadId);
        const decision = message.decision === 'resume' ? 'resume' : 'cancel';
        if (decision === 'resume') {
          await chrome.downloads.resume(id);
        } else {
          await chrome.downloads.cancel(id);
          await chrome.downloads.erase({ id });
        }
        await chrome.storage.session.remove(`${PENDING_DL_PREFIX}${id}`);
        return { ok: true };
      }
      case 'SET_DOWNLOAD_MODE': {
        const mode: DownloadGuardMode = message.mode === 'ask_all' ? 'ask_all' : 'risky_only';
        await chrome.storage.local.set({ [MODE_KEY]: mode });
        return { mode };
      }
      case 'GET_DOWNLOAD_MODE': {
        return { mode: await getDownloadMode() };
      }
      default:
        return null;
    }
  };

  void handle().then(sendResponse);
  return true;
});

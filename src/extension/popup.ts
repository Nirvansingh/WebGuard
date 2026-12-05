import type { CookieAuditResult, DownloadGuardMode, UrlAuditResult } from '../engine/types';

interface TabStatusResponse {
  urlAudit: UrlAuditResult;
  cookieAudit: CookieAuditResult | null;
  fetchNote: string;
}

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

async function initPopup(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const statusBadge = document.getElementById('status-badge');
  const reasonsEl = document.getElementById('reasons-list');
  const modeToggle = document.getElementById('mode-toggle') as HTMLInputElement | null;
  const apiInput = document.getElementById('api-base-input') as HTMLInputElement | null;
  const apiSaveBtn = document.getElementById('api-save-btn') as HTMLButtonElement | null;

  const apiRes = (await chrome.runtime.sendMessage({ type: 'GET_API_BASE_URL' })) as {
    url?: string;
  } | null;
  if (apiInput && apiRes?.url) {
    apiInput.value = apiRes.url;
  }
  if (apiSaveBtn && apiInput) {
    apiSaveBtn.addEventListener('click', async () => {
      const saved = (await chrome.runtime.sendMessage({
        type: 'SET_API_BASE_URL',
        url: apiInput.value,
      })) as { ok?: boolean; url?: string } | null;
      if (saved?.url) apiInput.value = saved.url;
      apiSaveBtn.textContent = saved?.ok ? 'Saved' : 'Invalid URL';
      window.setTimeout(() => {
        apiSaveBtn.textContent = 'Save';
      }, 1200);
    });
  }

  const modeRes = (await chrome.runtime.sendMessage({ type: 'GET_DOWNLOAD_MODE' })) as {
    mode: DownloadGuardMode;
  } | null;
  if (modeToggle && modeRes) {
    modeToggle.checked = modeRes.mode === 'ask_all';
    modeToggle.addEventListener('change', async () => {
      await chrome.runtime.sendMessage({
        type: 'SET_DOWNLOAD_MODE',
        mode: modeToggle.checked ? 'ask_all' : 'risky_only',
      });
    });
  }

  if (!tab?.id || !tab.url || !tab.url.startsWith('http')) {
    setText('site-url', tab?.url ?? 'Browser page');
    setText('verdict-text', 'Open any website to inspect links and cookies.');
    return;
  }

  setText('site-url', tab.url);

  const report = (await chrome.runtime.sendMessage({
    type: 'GET_TAB_STATUS',
    tabId: tab.id,
    url: tab.url,
  })) as TabStatusResponse | null;

  if (!report) {
    setText('verdict-text', 'No telemetry available for this tab yet.');
    return;
  }

  const { urlAudit, cookieAudit, fetchNote } = report;
  if (statusBadge) {
    statusBadge.textContent =
      urlAudit.score >= 45 ? 'Unsafe' : urlAudit.score >= 20 ? 'Caution' : 'Safe';
    statusBadge.className = `pill ${
      urlAudit.score >= 45 ? 'pill-danger' : urlAudit.score >= 20 ? 'pill-warn' : 'pill-safe'
    }`;
  }

  setText(
    'verdict-text',
    urlAudit.score >= 45
      ? 'Avoid entering passwords or downloading files here.'
      : cookieAudit?.headline ?? 'Looks clean.',
  );
  setText('cookie-note', cookieAudit?.summary ?? fetchNote);

  if (reasonsEl) {
    reasonsEl.textContent = '';
    for (const rule of urlAudit.rules.slice(0, 4)) {
      const li = document.createElement('li');
      li.textContent = `${rule.title} (+${rule.points})`;
      reasonsEl.appendChild(li);
    }
  }
}

void initPopup();

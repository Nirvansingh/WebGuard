import type { DownloadAuditResult } from '../engine/types';

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

async function initDownloadGuard(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const downloadId = Number(params.get('downloadId'));

  const record = (await chrome.runtime.sendMessage({
    type: 'GET_PENDING_DOWNLOAD',
    downloadId,
  })) as { downloadId: number; audit: DownloadAuditResult } | null;

  if (!record) {
    setText('dl-filename', 'Download request expired.');
    return;
  }

  const { audit } = record;
  setText('dl-filename', audit.filename);
  setText('dl-source', audit.sourceUrl);
  setText('dl-mime', `${audit.mimeType} (Risk ${audit.score}/100)`);

  const list = document.getElementById('dl-reasons');
  if (list) {
    list.textContent = '';
    for (const rule of audit.rules) {
      const li = document.createElement('li');
      li.textContent = `${rule.title}: ${rule.detail}`;
      list.appendChild(li);
    }
  }

  document.getElementById('cancel-dl-btn')?.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'RESOLVE_DOWNLOAD', downloadId, decision: 'cancel' });
    window.close();
  });

  document.getElementById('resume-dl-btn')?.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'RESOLVE_DOWNLOAD', downloadId, decision: 'resume' });
    window.close();
  });
}

void initDownloadGuard();

import type { UrlAuditResult } from '../engine/types';

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

async function initWarning(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const scanId = params.get('scanId') ?? '';

  const pending = (await chrome.runtime.sendMessage({
    type: 'GET_PENDING_NAV',
    scanId,
  })) as { urlAudit: UrlAuditResult } | null;

  if (!pending) {
    setText('blocked-url', 'Blocked navigation details expired.');
    return;
  }

  setText('blocked-url', pending.urlAudit.normalizedUrl);
  const list = document.getElementById('warning-reasons');
  if (list) {
    list.textContent = '';
    for (const rule of pending.urlAudit.rules) {
      const li = document.createElement('li');
      li.textContent = `${rule.title}: ${rule.detail}`;
      list.appendChild(li);
    }
  }

  document.getElementById('go-back-btn')?.addEventListener('click', () => {
    window.history.length > 1 ? window.history.back() : window.close();
  });

  const proceedBtn = document.getElementById('proceed-btn') as HTMLButtonElement | null;
  if (proceedBtn) {
    if (pending.urlAudit.ssrfBlocked) {
      proceedBtn.style.display = 'none';
    } else {
      proceedBtn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'ALLOW_ONCE_AND_NAVIGATE', scanId });
      });
    }
  }
}

void initWarning();

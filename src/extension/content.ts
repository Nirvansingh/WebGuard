// Isolated content script: renders pre-visit link warnings inside a closed Shadow DOM
// so host page scripts cannot spoof or inspect MaaAI UI.

let shadowHost: HTMLDivElement | null = null;
let shadowRootRef: ShadowRoot | null = null;
let hoverTimer: number | null = null;

function ensureTooltip(): ShadowRoot {
  if (shadowRootRef) return shadowRootRef;
  shadowHost = document.createElement('div');
  shadowHost.style.position = 'fixed';
  shadowHost.style.bottom = '18px';
  shadowHost.style.left = '50%';
  shadowHost.style.transform = 'translateX(-50%)';
  shadowHost.style.zIndex = '2147483647';
  shadowHost.style.pointerEvents = 'none';

  const root = shadowHost.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .pill {
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
      line-height: 1.4;
      background: #18181b;
      color: #fafaf9;
      padding: 8px 14px;
      border-radius: 999px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.28);
      display: none;
      align-items: center;
      gap: 8px;
      max-width: 460px;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .dot-risk { background: #dc2626; }
    .dot-caution { background: #d97706; }
    .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `;
  const pill = document.createElement('div');
  pill.className = 'pill';
  const dot = document.createElement('span');
  dot.className = 'dot';
  const text = document.createElement('span');
  text.className = 'text';
  pill.append(dot, text);
  root.append(style, pill);
  document.documentElement.appendChild(shadowHost);
  shadowRootRef = root;
  return root;
}

function showHoverWarning(text: string, isHighRisk: boolean): void {
  const root = ensureTooltip();
  const pill = root.querySelector('.pill') as HTMLDivElement | null;
  const dot = root.querySelector('.dot') as HTMLSpanElement | null;
  const label = root.querySelector('.text') as HTMLSpanElement | null;
  if (!pill || !dot || !label) return;
  dot.className = `dot ${isHighRisk ? 'dot-risk' : 'dot-caution'}`;
  label.textContent = text;
  pill.style.display = 'inline-flex';
}

function hideHoverWarning(): void {
  if (!shadowRootRef) return;
  const pill = shadowRootRef.querySelector('.pill') as HTMLDivElement | null;
  if (pill) pill.style.display = 'none';
}

document.addEventListener('mouseover', (event) => {
  const target = event.target as HTMLElement | null;
  const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
  if (!anchor?.href) return;

  if (hoverTimer !== null) window.clearTimeout(hoverTimer);
  hoverTimer = window.setTimeout(() => {
    chrome.runtime.sendMessage(
      { type: 'CHECK_HOVER_URL', url: anchor.href },
      (audit?: { score: number; rules?: Array<{ title: string }> }) => {
        if (!audit || audit.score < 20) {
          hideHoverWarning();
          return;
        }
        const reason = audit.rules?.[0]?.title ?? 'Suspicious link';
        showHoverWarning(`MaaAI: ${reason} (${audit.score}/100)`, audit.score >= 45);
      },
    );
  }, 120);
});

document.addEventListener('mouseout', (event) => {
  const target = event.target as HTMLElement | null;
  if (target?.closest('a[href]')) {
    if (hoverTimer !== null) window.clearTimeout(hoverTimer);
    hideHoverWarning();
  }
});

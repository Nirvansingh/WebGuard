// Isolated content script: injects the draggable Wispr-style MaaAI bubble across Chrome tabs
// inside a closed Shadow DOM so host pages cannot tamper with or spoof MaaAI UI.

let shadowHost: HTMLDivElement | null = null;
let shadowRootRef: ShadowRoot | null = null;
let hoverTimer: number | null = null;
let isOpen = false;
let isLoading = false;
let currentHasRisk = false;

function buildBubbleUi(): ShadowRoot {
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
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    .dock { display: flex; flex-direction: column; align-items: center; gap: 8px; width: min(390px, calc(100vw - 24px)); }
    .hover-pill, .popover, .bubble { pointer-events: auto; }
    .hover-pill {
      background: #18181b; color: #fafaf9; font-size: 12px; padding: 6px 12px;
      border-radius: 999px; box-shadow: 0 8px 20px rgba(0,0,0,0.28);
      display: none; align-items: center; gap: 7px; max-width: 100%;
    }
    .hover-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .popover {
      width: 100%; background: #ffffff; color: #18181b; border: 1px solid #e4e4e0;
      border-radius: 14px; padding: 12px; box-shadow: 0 18px 42px rgba(0,0,0,0.22);
      display: none; flex-direction: column; gap: 8px;
    }
    .pop-head { display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 700; }
    .close-btn { background: none; border: none; font-size: 18px; cursor: pointer; color: #52525b; padding: 0 4px; }
    .ans-box { background: #f4f4f2; border: 1px solid #e4e4e0; border-radius: 10px; padding: 9px 11px; font-size: 13px; line-height: 1.45; }
    .note { margin-top: 4px; font-size: 11px; color: #52525b; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .chip { background: #ffffff; border: 1px solid #d4d4d8; border-radius: 999px; padding: 4px 9px; font-size: 11px; cursor: pointer; color: #18181b; }
    .ask-row { display: flex; gap: 6px; }
    .ask-input { flex: 1; border: 1px solid #d4d4d8; border-radius: 8px; padding: 6px 9px; font-size: 12px; }
    .ask-btn { background: #18181b; color: #ffffff; border: none; border-radius: 8px; padding: 6px 11px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .bubble {
      display: inline-flex; align-items: center; gap: 8px; padding: 8px 15px;
      border-radius: 999px; background: #18181b; color: #faf9f6; border: 1px solid #27272a;
      box-shadow: 0 10px 26px rgba(0,0,0,0.26); cursor: grab; font-size: 13px; font-weight: 600;
      user-select: none;
    }
    .bubble-risk { border-color: #dc2626; }
    .dot-safe { width: 9px; height: 9px; border-radius: 999px; background: #22c55e; flex-shrink: 0; }
    .sign-red {
      width: 18px; height: 18px; border-radius: 999px; background: #dc2626; color: #fff;
      font-size: 11px; font-weight: 900; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
    }
  `;

  const dock = document.createElement('div');
  dock.className = 'dock';

  const hoverPill = document.createElement('div');
  hoverPill.className = 'hover-pill';
  const hoverDot = document.createElement('span');
  hoverDot.className = 'sign-red';
  hoverDot.textContent = '!';
  const hoverText = document.createElement('span');
  hoverText.className = 'hover-text';
  hoverPill.append(hoverDot, hoverText);

  const popover = document.createElement('div');
  popover.className = 'popover';

  const head = document.createElement('div');
  head.className = 'pop-head';
  const titleSpan = document.createElement('span');
  titleSpan.textContent = 'MaaAI Tab Screenshot Guard';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'close-btn';
  closeBtn.textContent = '×';
  head.append(titleSpan, closeBtn);

  const ansBox = document.createElement('div');
  ansBox.className = 'ans-box';
  const ansText = document.createElement('div');
  ansText.className = 'ans-text';
  ansText.textContent = 'Click to screenshot this tab and check if it is safe.';
  const ansNote = document.createElement('div');
  ansNote.className = 'note';
  ansBox.append(ansText, ansNote);

  const chips = document.createElement('div');
  chips.className = 'chips';
  for (const prompt of ['Is this safe?', 'What cookies should I accept?', 'Should I download this?']) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = prompt;
    chip.addEventListener('click', () => runScreenshotCheck(prompt));
    chips.appendChild(chip);
  }

  const askRow = document.createElement('form');
  askRow.className = 'ask-row';
  const askInput = document.createElement('input');
  askInput.type = 'text';
  askInput.className = 'ask-input';
  askInput.placeholder = 'Ask about this screen...';
  askInput.maxLength = 300;
  const askBtn = document.createElement('button');
  askBtn.type = 'submit';
  askBtn.className = 'ask-btn';
  askBtn.textContent = 'Snap & Ask';
  askRow.append(askInput, askBtn);

  popover.append(head, ansBox, chips, askRow);

  const bubble = document.createElement('button');
  bubble.type = 'button';
  bubble.className = 'bubble';
  const statusIcon = document.createElement('span');
  statusIcon.className = 'dot-safe';
  const label = document.createElement('span');
  label.textContent = 'MaaAI';
  bubble.append(statusIcon, label);

  dock.append(hoverPill, popover, bubble);
  root.append(style, dock);
  document.documentElement.appendChild(shadowHost);
  shadowRootRef = root;

  const setOpen = (next: boolean) => {
    isOpen = next;
    popover.style.display = next ? 'flex' : 'none';
  };

  closeBtn.addEventListener('click', () => setOpen(false));

  askRow.addEventListener('submit', (e) => {
    e.preventDefault();
    runScreenshotCheck(askInput.value.trim() || 'Is this safe?');
  });

  // Drag anywhere across screen; click (without dragging) captures screenshot & advises
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let originLeft = 0;
  let originTop = 0;

  bubble.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !shadowHost) return;
    dragging = true;
    moved = false;
    const rect = shadowHost.getBoundingClientRect();
    shadowHost.style.left = `${rect.left}px`;
    shadowHost.style.top = `${rect.top}px`;
    shadowHost.style.bottom = 'auto';
    shadowHost.style.transform = 'none';
    originLeft = rect.left;
    originTop = rect.top;
    startX = e.clientX;
    startY = e.clientY;
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging || !shadowHost) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    const maxLeft = Math.max(0, window.innerWidth - shadowHost.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - 60);
    shadowHost.style.left = `${Math.max(0, Math.min(maxLeft, originLeft + dx))}px`;
    shadowHost.style.top = `${Math.max(0, Math.min(maxTop, originTop + dy))}px`;
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    if (!moved) {
      const next = !isOpen;
      setOpen(next);
      if (next) runScreenshotCheck(askInput.value.trim() || 'Is this safe?');
    }
  });

  function updateRiskVisual(hasRisk: boolean) {
    currentHasRisk = hasRisk;
    bubble.className = `bubble ${hasRisk ? 'bubble-risk' : ''}`;
    statusIcon.className = hasRisk ? 'sign-red' : 'dot-safe';
    statusIcon.textContent = hasRisk ? '!' : '';
  }

  function runScreenshotCheck(question: string) {
    if (isLoading) return;
    isLoading = true;
    ansText.textContent = 'Taking tab screenshot and checking...';
    ansNote.textContent = '';

    // Briefly hide bubble/popover so the tab screenshot is unobstructed
    if (shadowHost) shadowHost.style.opacity = '0';
    window.setTimeout(() => {
      chrome.runtime.sendMessage(
        { type: 'CAPTURE_AND_ADVISE', url: window.location.href, question },
        (res?: { answer?: string; note?: string; hasRisk?: boolean }) => {
          if (shadowHost) shadowHost.style.opacity = '1';
          isLoading = false;
          if (!res?.answer) {
            ansText.textContent = 'Unable to inspect this tab right now.';
            return;
          }
          ansText.textContent = res.answer;
          ansNote.textContent = res.note ?? '';
          if (typeof res.hasRisk === 'boolean') updateRiskVisual(res.hasRisk);
        },
      );
    }, 60);
  }

  // Initial passive tab status check to set quiet green dot or Red Sign
  chrome.runtime.sendMessage({ type: 'GET_TAB_STATUS', url: window.location.href }, (report?: { urlAudit?: { score: number }; cookieAudit?: { recommendation: string } }) => {
    if (!report) return;
    const hasRisk =
      (report.urlAudit?.score ?? 0) >= 20 ||
      report.cookieAudit?.recommendation === 'reject_non_essential' ||
      report.cookieAudit?.recommendation === 'avoid_site';
    updateRiskVisual(hasRisk);
  });

  return root;
}

function showHoverWarning(text: string): void {
  const root = buildBubbleUi();
  const hoverPill = root.querySelector('.hover-pill') as HTMLDivElement | null;
  const hoverText = root.querySelector('.hover-text') as HTMLSpanElement | null;
  if (!hoverPill || !hoverText) return;
  hoverText.textContent = text;
  hoverPill.style.display = 'inline-flex';
}

function hideHoverWarning(): void {
  if (!shadowRootRef) return;
  const hoverPill = shadowRootRef.querySelector('.hover-pill') as HTMLDivElement | null;
  if (hoverPill) hoverPill.style.display = 'none';
}

// Inject quiet bubble once DOM is ready
buildBubbleUi();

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
        showHoverWarning(`MaaAI: ${reason} (${audit.score}/100)`);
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

void currentHasRisk;

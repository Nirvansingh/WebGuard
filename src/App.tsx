import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserViewport } from './components/BrowserViewport';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExtensionPanel } from './components/ExtensionPanel';
import { WisprFloatingPill } from './components/WisprFloatingPill';
import { SANDBOX_SITES, findSandboxSiteByUrl, type SandboxDownloadItem, type SandboxSite } from './data/sandboxSites';
import { runBackgroundAgent } from './engine/agentPipeline';
import { auditDownload } from './engine/downloadAuditor';
import type {
  AgentInspectionReport,
  DownloadAuditResult,
  DownloadGuardMode,
  ScanHistoryItem,
  UrlAuditResult,
} from './engine/types';
import { analyzeUrl } from './engine/urlRiskEngine';
import {
  clearScanHistory,
  loadDownloadMode,
  loadScanHistory,
  saveDownloadMode,
  saveScanHistory,
} from './utils/storage';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DEFAULT_SITE = SANDBOX_SITES[0]!;

function MaaAiShowcaseApp() {
  const [addressInput, setAddressInput] = useState<string>(DEFAULT_SITE.url);
  const [activeSite, setActiveSite] = useState<SandboxSite | null>(DEFAULT_SITE);
  const [activeUrlAudit, setActiveUrlAudit] = useState<UrlAuditResult>(() =>
    analyzeUrl(DEFAULT_SITE.url),
  );
  const [blockedWarningAudit, setBlockedWarningAudit] = useState<UrlAuditResult | null>(null);
  const [report, setReport] = useState<AgentInspectionReport | null>(null);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);

  const [downloadMode, setDownloadMode] = useState<DownloadGuardMode>(() => loadDownloadMode());
  const [pendingDownload, setPendingDownload] = useState<DownloadAuditResult | null>(null);
  const [downloadStatusMsg, setDownloadStatusMsg] = useState<string>('');

  const [geminiKey, setGeminiKey] = useState<string>('');
  const [history, setHistory] = useState<ScanHistoryItem[]>(() => loadScanHistory());

  const [showJudgeTools, setShowJudgeTools] = useState<boolean>(false);
  const [showExtGuide, setShowExtGuide] = useState<boolean>(false);
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installNote, setInstallNote] = useState<string>('');

  const abortRef = useRef<AbortController | null>(null);

  const appendHistory = useCallback((newReport: AgentInspectionReport) => {
    const topReason =
      newReport.urlAudit.rules[0]?.title ??
      newReport.htmlAudit?.rules[0]?.title ??
      newReport.cookieAudit?.headline ??
      'Clean check';
    const entry: ScanHistoryItem = {
      id: newReport.id,
      timestamp: newReport.timestamp,
      url: newReport.urlAudit.normalizedUrl || '(invalid URL)',
      hostname: newReport.urlAudit.hostname || 'unknown',
      combinedScore: newReport.combinedScore,
      combinedRisk: newReport.combinedRisk,
      verdict: newReport.verdict,
      topReason,
    };
    setHistory((prev) => saveScanHistory([entry, ...prev.filter((i) => i.url !== entry.url)]));
  }, []);

  const inspectInBackground = useCallback(
    async (targetUrl: string, customHtml?: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsInspecting(true);
      try {
        const res = await runBackgroundAgent({
          targetUrl,
          customHtml,
          geminiApiKey: geminiKey,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setReport(res);
          appendHistory(res);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsInspecting(false);
        }
      }
    },
    [appendHistory, geminiKey],
  );

  useEffect(() => {
    void inspectInBackground(DEFAULT_SITE.url);
    return () => abortRef.current?.abort();
  }, [inspectInBackground]);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleInstallDesktopApp = async () => {
    if (installPromptEvent) {
      await installPromptEvent.prompt();
      const choice = await installPromptEvent.userChoice;
      setInstallNote(
        choice.outcome === 'accepted'
          ? 'MaaAI Desktop App installed — launch it from your desktop or taskbar.'
          : 'Install dismissed — you can also click the Install icon in Chrome’s address bar anytime.',
      );
      setInstallPromptEvent(null);
      return;
    }
    setShowExtGuide(true);
    setInstallNote(
      'In Chrome or Edge, click the Install icon in the right side of the address bar (or Menu -> Cast, save, and share -> Install MaaAI) to run MaaAI as a standalone desktop window app.',
    );
  };

  const handleNavigateUrl = (rawUrl: string) => {
    const audit = analyzeUrl(rawUrl);
    setAddressInput(audit.normalizedUrl || rawUrl);
    setActiveUrlAudit(audit);
    setDownloadStatusMsg('');

    if (audit.verdict === 'do_not_visit') {
      setBlockedWarningAudit(audit);
      void inspectInBackground(rawUrl);
      return;
    }

    setBlockedWarningAudit(null);
    setActiveSite(findSandboxSiteByUrl(rawUrl) ?? null);
    void inspectInBackground(rawUrl);
  };

  const handleProceedAnyway = () => {
    if (!blockedWarningAudit || blockedWarningAudit.ssrfBlocked) return;
    const target = blockedWarningAudit.normalizedUrl;
    setBlockedWarningAudit(null);
    setActiveSite(findSandboxSiteByUrl(target) ?? null);
  };

  const handleGoBackSafe = () => {
    setBlockedWarningAudit(null);
    setAddressInput(DEFAULT_SITE.url);
    setActiveSite(DEFAULT_SITE);
    setActiveUrlAudit(analyzeUrl(DEFAULT_SITE.url));
    void inspectInBackground(DEFAULT_SITE.url);
  };

  const handleTriggerDownload = (dl: SandboxDownloadItem) => {
    const audit = auditDownload(dl.filename, dl.sourceUrl, dl.mimeType, downloadMode);
    if (audit.shouldPause) {
      setPendingDownload(audit);
      setDownloadStatusMsg('');
    } else {
      setDownloadStatusMsg(`Allowed safely: ${audit.filename}`);
    }
  };

  const handleTestCustomDownload = (filename: string, sourceUrl: string, mimeType: string) => {
    const audit = auditDownload(filename, sourceUrl, mimeType, downloadMode);
    if (audit.shouldPause) {
      setPendingDownload(audit);
      setDownloadStatusMsg('');
    } else {
      setDownloadStatusMsg(`Allowed (${downloadMode === 'risky_only' ? 'low risk' : 'safe'}): ${audit.filename}`);
    }
  };

  const handleToggleDownloadMode = (mode: DownloadGuardMode) => {
    setDownloadMode(mode);
    saveDownloadMode(mode);
  };

  const handleClearHistory = () => {
    clearScanHistory();
    setHistory([]);
  };

  return (
    <div className="site-shell">
      <nav className="top-nav">
        <div className="brand-mark">
          <span className="brand-dot" aria-hidden="true" />
          <span>MaaAI</span>
          <span className="brand-tag">Chrome Extension</span>
        </div>
        <div className="nav-links">
          <a href="#how-it-works">How it works</a>
          <a href="#try-demo">Try the demo</a>
          <button
            type="button"
            className="nav-action-btn"
            onClick={() => setShowExtGuide((prev) => !prev)}
          >
            {showExtGuide ? 'Hide Extension Setup' : 'Get the Extension'}
          </button>
        </div>
      </nav>

      <header className="hero-section">
        <div className="hero-grid">
          <div>
            <p className="hero-eyebrow">Quiet safety for Chrome &amp; Windows</p>
            <h1 className="hero-title">Know before a bad link opens.</h1>
            <p className="hero-copy">
              Most scams work because a page looks urgent and loads too fast. MaaAI checks links
              before they open, spots noisy cookie traps, pauses sketchy downloads, and lets you
              snap any screen to ask what to do.
            </p>
            <div className="hero-cta-row">
              <a href="/maaai-chrome-extension.zip" download="maaai-chrome-extension.zip" className="btn btn-primary">
                Download Chrome Extension (.zip)
              </a>
              <a href="/maaai-desktop-bubble.zip" download="maaai-desktop-bubble.zip" className="btn btn-secondary">
                Download Desktop Bubble (.zip)
              </a>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleInstallDesktopApp()}
              >
                {installPromptEvent ? 'Install Web App' : 'Setup Guide'}
              </button>
            </div>
          </div>

          {/* Visual Hero Card */}
          <div className="hero-visual-card" aria-hidden="true">
            <div className="hv-bar">
              <span className="hv-pill-danger">Do Not Visit</span>
              <span className="mono-text break-anywhere">https://xn--bi-kyc-verify-ohl.top/login</span>
            </div>
            <div className="hv-alert-box">
              <div className="hv-alert-head">
                <span className="wispr-red-sign">!</span>
                <span>Fake lookalike letter caught</span>
              </div>
              <p>
                Uses Cyrillic &ldquo;ѕ&rdquo; disguised as &ldquo;s&rdquo; to impersonate SBI on a
                disposable .top domain. Blocked before loading.
              </p>
            </div>
            <div className="hv-bubble-preview">
              <span className="wispr-red-sign">!</span>
              <span>MaaAI · Click to snap &amp; check screen</span>
            </div>
            <div className="hv-caption">
              Quiet in the corner when safe — speaks up only when something looks wrong.
            </div>
          </div>
        </div>

        {(showExtGuide || installNote) && (
          <div className="ext-guide-card">
            {installNote && (
              <p style={{ marginTop: 0, marginBottom: showExtGuide ? 14 : 0 }}>
                <strong>Standalone Web App (PWA):</strong> {installNote}
              </p>
            )}
            {showExtGuide && (
              <div className="ext-guide-grid">
                <div>
                  <strong>1. Chrome Extension (inside Chrome across all tabs)</strong>
                  <ol>
                    <li>
                      Click{' '}
                      <a href="/maaai-chrome-extension.zip" download="maaai-chrome-extension.zip">
                        <strong>Download Chrome Extension (.zip)</strong>
                      </a>{' '}
                      and unzip it.
                    </li>
                    <li>
                      Open <code>chrome://extensions</code> → turn on <strong>Developer mode</strong> → <strong>Load unpacked</strong> → pick <code>maaai-extension</code>.
                    </li>
                    <li>
                      Click the floating <code>MaaAI</code> pill on any website to screenshot &amp; check that tab instantly.
                    </li>
                  </ol>
                </div>
                <div>
                  <strong>2. Windows Desktop Bubble (follows everywhere on OS)</strong>
                  <ol>
                    <li>
                      Click{' '}
                      <a href="/maaai-desktop-bubble.zip" download="maaai-desktop-bubble.zip">
                        <strong>Download Desktop Bubble (.zip)</strong>
                      </a>{' '}
                      and unzip it.
                    </li>
                    <li>
                      Double-click <code>Launch-MaaAI-Bubble.cmd</code> — a draggable <code>MaaAI</code> pill stays on top of every Windows app and snaps your screen on click.
                    </li>
                  </ol>
                </div>
              </div>
            )}
          </div>
        )}
      </header>

      <section id="how-it-works" className="story-grid" aria-label="How MaaAI helps">
        <article className="story-card">
          <div className="story-icon-wrap" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          </div>
          <h2>Before a page loads</h2>
          <p>
            Hovering or clicking a link checks for lookalike letters, disguised redirects, and
            script links—stopping fake banking or KYC pages before they render.
          </p>
        </article>
        <article className="story-card">
          <div className="story-icon-wrap" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <circle cx="9" cy="10" r="1" fill="currentColor" />
              <circle cx="15" cy="13" r="1" fill="currentColor" />
              <circle cx="10" cy="16" r="1" fill="currentColor" />
            </svg>
          </div>
          <h2>While you read</h2>
          <p>
            In the background, the extension peeks at page forms and cookie banners without running
            scripts—and tells you plainly if you should reject tracking cookies.
          </p>
        </article>
        <article className="story-card">
          <div className="story-icon-wrap" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </div>
          <h2>Before a file saves</h2>
          <p>
            If a site tries to drop an <code>.apk</code>, <code>.exe</code>, or disguised file like{' '}
            <code>bill.pdf.exe</code>, Chrome pauses it and asks you first.
          </p>
        </article>
      </section>

      <section id="try-demo" className="demo-section">
        <div className="demo-intro">
          <div>
            <h2>See how it feels in Chrome</h2>
            <p>
              Pick a scenario below or type any link. Notice the quiet <strong>MaaAI</strong> pill
              at the bottom—it stays out of your way until something looks wrong.
            </p>
          </div>
          {downloadStatusMsg && (
            <div className="toast-banner" role="status">
              {downloadStatusMsg}
            </div>
          )}
        </div>

        <BrowserViewport
          addressInput={addressInput}
          onAddressInputChange={setAddressInput}
          onNavigateUrl={handleNavigateUrl}
          onInspectUrlInBg={(url) => {
            const audit = analyzeUrl(url);
            setActiveUrlAudit(audit);
            void inspectInBackground(url);
          }}
          activeSite={activeSite}
          activeUrlAudit={activeUrlAudit}
          blockedWarningAudit={blockedWarningAudit}
          onProceedAnyway={handleProceedAnyway}
          onGoBackSafe={handleGoBackSafe}
          onTriggerDownload={handleTriggerDownload}
          report={report}
          isInspecting={isInspecting}
        />
      </section>

      <section className="judge-drawer">
        <button
          type="button"
          className="judge-toggle-btn"
          onClick={() => setShowJudgeTools((prev) => !prev)}
          aria-expanded={showJudgeTools}
        >
          <span>
            {showJudgeTools
              ? 'Hide technical inspector & judge tester'
              : 'For judges & developers: open live red-team tester & full audit trace'}
          </span>
          <span>{showJudgeTools ? '−' : '+'}</span>
        </button>

        {showJudgeTools && (
          <div className="judge-panel-wrap">
            <ExtensionPanel
              report={report}
              isInspecting={isInspecting}
              downloadMode={downloadMode}
              onToggleDownloadMode={handleToggleDownloadMode}
              geminiKey={geminiKey}
              onGeminiKeyChange={setGeminiKey}
              onRunCustomInspection={(url, html) => {
                const audit = analyzeUrl(url);
                setAddressInput(audit.normalizedUrl || url);
                setActiveUrlAudit(audit);
                setBlockedWarningAudit(audit.verdict === 'do_not_visit' ? audit : null);
                setActiveSite(findSandboxSiteByUrl(url) ?? null);
                void inspectInBackground(url, html);
              }}
              onTestCustomDownload={handleTestCustomDownload}
              history={history}
              onSelectHistoryUrl={handleNavigateUrl}
              onClearHistory={handleClearHistory}
            />
          </div>
        )}
      </section>

      <WisprFloatingPill
        screenState={{
          addressInput,
          activeUrlAudit,
          blockedWarningAudit,
          pendingDownload,
          report,
          activeSite,
        }}
        geminiApiKey={geminiKey}
      />

      {pendingDownload && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="dl-guard-title">
          <div className="modal-card">
            <div className="modal-head">
              <h2 id="dl-guard-title">Pause before downloading?</h2>
              <span
                className={`badge ${
                  pendingDownload.riskLevel === 'critical'
                    ? 'badge-critical'
                    : pendingDownload.riskLevel === 'high'
                      ? 'badge-high'
                      : pendingDownload.riskLevel === 'caution'
                        ? 'badge-caution'
                        : 'badge-safe'
                }`}
              >
                Risk {pendingDownload.score}/100
              </span>
            </div>

            <p className="modal-desc">
              {pendingDownload.recommendation === 'cancel_delete'
                ? 'This looks like an executable or disguised file. Cancelling keeps your device safe.'
                : 'MaaAI paused this file so you can double-check before saving it.'}
            </p>

            <div className="dl-meta">
              <div>
                <strong>File:</strong>{' '}
                <span className="mono-text break-anywhere">{pendingDownload.filename}</span>
              </div>
              <div>
                <strong>Type:</strong> <span className="mono-text">{pendingDownload.mimeType}</span>
              </div>
              <div>
                <strong>From:</strong>{' '}
                <span className="mono-text break-anywhere">{pendingDownload.sourceUrl}</span>
              </div>
            </div>

            {pendingDownload.rules.length > 0 && (
              <div className="warning-rules">
                <h3>Why it was paused</h3>
                <ul>
                  {pendingDownload.rules.map((rule) => (
                    <li key={rule.id}>
                      <strong>{rule.title}:</strong> {rule.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-safe"
                onClick={() => {
                  const name = pendingDownload.filename;
                  setPendingDownload(null);
                  setDownloadStatusMsg(`Cancelled and removed: ${name}`);
                }}
              >
                Cancel & Delete (Safe)
              </button>
              <button
                type="button"
                className="btn btn-danger-ghost"
                onClick={() => {
                  const name = pendingDownload.filename;
                  setPendingDownload(null);
                  setDownloadStatusMsg(`Allowed manually: ${name}`);
                }}
              >
                Keep & Download Anyway
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MaaAiShowcaseApp />
    </ErrorBoundary>
  );
}

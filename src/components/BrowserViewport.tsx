import { useState } from 'react';
import { SANDBOX_SITES, type SandboxDownloadItem, type SandboxSite } from '../data/sandboxSites';
import type { AgentInspectionReport, RiskLevel, UrlAuditResult } from '../engine/types';
import { analyzeUrl } from '../engine/urlRiskEngine';

interface BrowserViewportProps {
  addressInput: string;
  onAddressInputChange: (val: string) => void;
  onNavigateUrl: (url: string) => void;
  onInspectUrlInBg: (url: string) => void;
  activeSite: SandboxSite | null;
  activeUrlAudit: UrlAuditResult;
  blockedWarningAudit: UrlAuditResult | null;
  onProceedAnyway: () => void;
  onGoBackSafe: () => void;
  onTriggerDownload: (dl: SandboxDownloadItem) => void;
  report: AgentInspectionReport | null;
  isInspecting: boolean;
}

function badgeClass(risk: RiskLevel): string {
  switch (risk) {
    case 'critical':
      return 'badge badge-critical';
    case 'high':
      return 'badge badge-high';
    case 'caution':
      return 'badge badge-caution';
    default:
      return 'badge badge-safe';
  }
}

function verdictLabel(audit: UrlAuditResult): string {
  if (audit.verdict === 'do_not_visit') return 'Do Not Visit';
  if (audit.verdict === 'caution_inspect') return 'Caution';
  return 'Safe';
}

export function BrowserViewport({
  addressInput,
  onAddressInputChange,
  onNavigateUrl,
  onInspectUrlInBg,
  activeSite,
  activeUrlAudit,
  blockedWarningAudit,
  onProceedAnyway,
  onGoBackSafe,
  onTriggerDownload,
  report,
  isInspecting,
}: BrowserViewportProps) {
  const [hoveredLink, setHoveredLink] = useState<{ label: string; audit: UrlAuditResult } | null>(null);
  const [cookieActionNote, setCookieActionNote] = useState<string>('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onNavigateUrl(addressInput);
  };

  const handleLinkHover = (label: string, url: string) => {
    setHoveredLink({ label, audit: analyzeUrl(url) });
  };

  return (
    <section className="browser-shell" aria-label="Interactive Chrome Preview">
      <div className="browser-topbar">
        <div className="window-dots" aria-hidden="true">
          <span className="dot dot-red" />
          <span className="dot dot-amber" />
          <span className="dot dot-green" />
        </div>
        <div className="browser-tab">
          {blockedWarningAudit
            ? 'Blocked by MaaAI'
            : activeSite
              ? activeSite.title
              : activeUrlAudit.hostname || 'Link check'}
        </div>
      </div>

      <form className="omnibox-row" onSubmit={handleSubmit}>
        <div className="omnibox-pill-wrap">
          <span className={badgeClass(activeUrlAudit.riskLevel)}>
            {verdictLabel(activeUrlAudit)}
          </span>
          <input
            type="text"
            className="omnibox-input"
            value={addressInput}
            onChange={(e) => onAddressInputChange(e.target.value)}
            placeholder="Try typing any URL (like https://sbi-kyc.top or javascript:alert(1))..."
            aria-label="Address bar URL"
            maxLength={2200}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={isInspecting}>
          Visit
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={isInspecting}
          onClick={() => onInspectUrlInBg(addressInput)}
        >
          {isInspecting ? 'Checking...' : 'Check link'}
        </button>
      </form>

      <div className="preset-bar" aria-label="Sample scenarios">
        <span className="preset-label">Try a scenario:</span>
        {SANDBOX_SITES.map((site) => {
          const isActive = activeSite?.id === site.id && !blockedWarningAudit;
          return (
            <button
              key={site.id}
              type="button"
              className={`preset-chip ${isActive ? 'preset-chip-active' : ''}`}
              onClick={() => {
                setCookieActionNote('');
                onNavigateUrl(site.url);
              }}
            >
              {site.badgeLabel}
            </button>
          );
        })}
      </div>

      <div className="browser-content">
        <div
          className={`hover-shield-bar ${hoveredLink ? 'hover-shield-active' : 'hover-shield-idle'}`}
          role="status"
        >
          {hoveredLink ? (
            <>
              <div>
                <strong>Link check:</strong>{' '}
                <span className={badgeClass(hoveredLink.audit.riskLevel)}>
                  {verdictLabel(hoveredLink.audit)} ({hoveredLink.audit.score}/100)
                </span>{' '}
                <span className="break-anywhere mono-text">{hoveredLink.audit.normalizedUrl}</span>
              </div>
              <div className="hover-reason">
                {hoveredLink.audit.rules[0]?.title ?? 'Looks clean'}
              </div>
            </>
          ) : (
            <div className="hover-reason">
              Hover over any link below to check where it actually goes before clicking.
            </div>
          )}
        </div>

        {blockedWarningAudit ? (
          <div className="warning-interstitial" role="alert">
            <div className="warning-icon" aria-hidden="true">
              !
            </div>
            <h2>Hold on — this link looks unsafe</h2>
            <p className="warning-sub">
              MaaAI stopped this page from opening so you don&apos;t accidentally enter details or
              download something harmful.
            </p>
            <div className="inert-url-box break-anywhere mono-text">
              {blockedWarningAudit.normalizedUrl}
            </div>

            <div className="warning-rules">
              <h3>What looked wrong:</h3>
              <ul>
                {blockedWarningAudit.rules.map((rule) => (
                  <li key={rule.id}>
                    <strong>{rule.title}:</strong> {rule.detail}
                  </li>
                ))}
              </ul>
            </div>

            <div className="warning-actions">
              <button type="button" className="btn btn-safe" onClick={onGoBackSafe}>
                Go Back to Safety
              </button>
              {!blockedWarningAudit.ssrfBlocked && (
                <button type="button" className="btn btn-danger-ghost" onClick={onProceedAnyway}>
                  Preview Anyway (Simulated)
                </button>
              )}
            </div>
          </div>
        ) : activeSite ? (
          <div className="sandbox-page">
            <div className="sandbox-header">
              <h2>{activeSite.title}</h2>
              <p className="sandbox-summary">{activeSite.summary}</p>
            </div>

            {report?.cookieAudit && (
              <div className="cookie-banner-sim">
                <div className="cookie-banner-head">
                  <strong>Cookie notice on this page</strong>
                  <span
                    className={`badge ${
                      report.cookieAudit.recommendation === 'safe_minimal' ||
                      report.cookieAudit.recommendation === 'essential_only'
                        ? 'badge-safe'
                        : report.cookieAudit.recommendation === 'reject_non_essential'
                          ? 'badge-caution'
                          : 'badge-critical'
                    }`}
                  >
                    MaaAI: {report.cookieAudit.headline}
                  </span>
                </div>
                <p className="cookie-advice-copy">{report.cookieAudit.summary}</p>
                <div className="cookie-sim-buttons">
                  <button
                    type="button"
                    className="btn btn-safe-sm"
                    onClick={() =>
                      setCookieActionNote('Kept essential cookies only and skipped ad trackers.')
                    }
                  >
                    Reject Non-Essential
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary-sm"
                    onClick={() =>
                      setCookieActionNote(
                        report.cookieAudit?.recommendation === 'safe_minimal'
                          ? 'Accepted essential cookies.'
                          : 'Accepted all cookies (including ad/analytics trackers).',
                      )
                    }
                  >
                    Accept All
                  </button>
                </div>
                {cookieActionNote && <div className="cookie-action-note">{cookieActionNote}</div>}
              </div>
            )}

            <div className="sandbox-columns">
              <div className="sandbox-section">
                <h3>Links on this page</h3>
                <div className="link-list">
                  {activeSite.links.map((link) => {
                    const preview = analyzeUrl(link.url);
                    return (
                      <button
                        key={link.url}
                        type="button"
                        className="sim-link-card"
                        onMouseEnter={() => handleLinkHover(link.label, link.url)}
                        onFocus={() => handleLinkHover(link.label, link.url)}
                        onMouseLeave={() => setHoveredLink(null)}
                        onClick={() => {
                          setCookieActionNote('');
                          onNavigateUrl(link.url);
                        }}
                      >
                        <div className="sim-link-top">
                          <span className="sim-link-title">{link.label}</span>
                          <span className={badgeClass(preview.riskLevel)}>
                            {verdictLabel(preview)}
                          </span>
                        </div>
                        <span className="sim-link-url mono-text break-anywhere">{link.url}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="sandbox-section">
                <h3>Files to download</h3>
                <div className="download-list">
                  {activeSite.downloads.map((dl) => (
                    <button
                      key={dl.filename}
                      type="button"
                      className="sim-download-btn"
                      onClick={() => onTriggerDownload(dl)}
                    >
                      <span>
                        <strong>{dl.label}</strong> ({dl.sizeLabel})
                      </span>
                      <span className="mono-text muted-note">{dl.filename}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="custom-url-view">
            <h2>Custom link checked</h2>
            <p className="sandbox-summary">
              This preview runs real URL and spoofing checks right here in your browser. To check
              live third-party pages in the background without CORS limits, load the Chrome
              extension from <code>dist/extension</code>.
            </p>
            <div className="inert-url-box break-anywhere mono-text">
              {activeUrlAudit.normalizedUrl || '(empty)'}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

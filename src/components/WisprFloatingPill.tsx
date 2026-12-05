import { useEffect, useRef, useState } from 'react';
import {
  askWisprScreenAdvisor,
  evaluateVisibleScreenRisk,
  type ScreenAnswer,
  type VisibleScreenState,
} from '../engine/screenAdvisor';

interface WisprFloatingPillProps {
  screenState: VisibleScreenState;
  geminiApiKey: string;
}

const QUICK_PROMPTS = [
  'Is this safe?',
  'What cookies should I accept?',
  'Should I download this?',
];

export function WisprFloatingPill({ screenState, geminiApiKey }: WisprFloatingPillProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [question, setQuestion] = useState('Is this safe?');
  const [answer, setAnswer] = useState<ScreenAnswer | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [snapshotDataUrl, setSnapshotDataUrl] = useState<string>('');
  const [snapshotBase64, setSnapshotBase64] = useState<string>('');
  const [screenShareError, setScreenShareError] = useState<string>('');

  const abortRef = useRef<AbortController | null>(null);
  const signalSummary = evaluateVisibleScreenRisk(screenState);

  // Recompute direct answer smoothly if popup is open and visible state changes
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const run = async () => {
      const res = await askWisprScreenAdvisor(question, screenState, {
        geminiApiKey,
        screenshotBase64Jpeg: snapshotBase64 || undefined,
      });
      if (!cancelled) setAnswer(res);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    screenState.activeUrlAudit.normalizedUrl,
    screenState.blockedWarningAudit?.normalizedUrl,
    screenState.pendingDownload?.filename,
    screenState.report?.id,
  ]);

  const handleAsk = async (promptText: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setQuestion(promptText);
    setIsAsking(true);
    try {
      const res = await askWisprScreenAdvisor(promptText, screenState, {
        geminiApiKey,
        screenshotBase64Jpeg: snapshotBase64 || undefined,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setAnswer(res);
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsAsking(false);
      }
    }
  };

  const handleCaptureRealScreen = async () => {
    setScreenShareError('');
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setScreenShareError('Screen capture API is unavailable in this browser context.');
      return;
    }

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();

      const width = Math.min(960, video.videoWidth || 640);
      const height = Math.round((width / (video.videoWidth || 640)) * (video.videoHeight || 360));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        const base64 = dataUrl.split(',')[1] ?? '';
        setSnapshotDataUrl(dataUrl);
        setSnapshotBase64(base64);
        await handleAsk(question);
      }
    } catch {
      setScreenShareError('Screen capture was cancelled or denied — using live prototype screen state instead.');
    } finally {
      if (stream) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
      }
    }
  };

  return (
    <div className="wispr-dock" aria-live="polite">
      {/* Compact Popup Card (Only shown when clicked/opened) */}
      {isOpen && (
        <div className="wispr-popover" role="dialog" aria-label="MaaAI Screen Advisor">
          <div className="wispr-pop-head">
            <div className="wispr-pop-title">
              <span
                className={`wispr-status-indicator ${
                  signalSummary.hasRisk ? 'wispr-red-sign' : 'wispr-safe-dot'
                }`}
                aria-hidden="true"
              >
                {signalSummary.hasRisk ? '!' : ''}
              </span>
              <strong>MaaAI Screen Bodyguard</strong>
            </div>
            <button
              type="button"
              className="wispr-close-btn"
              aria-label="Close MaaAI popup"
              onClick={() => setIsOpen(false)}
            >
              ×
            </button>
          </div>

          {/* 1-2 sentence direct grounded answer */}
          <div className="wispr-answer-box">
            {isAsking ? (
              <p className="muted-note">Inspecting visible screen state...</p>
            ) : (
              <p className="wispr-answer-text">
                {answer?.answer ?? 'Click a quick question or ask anything about what is on your screen.'}
              </p>
            )}
            {answer?.note && <div className="wispr-meta-note">{answer.note}</div>}
          </div>

          {/* Quick 1-click questions */}
          <div className="wispr-chips">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                className="wispr-chip"
                onClick={() => void handleAsk(qp)}
              >
                {qp}
              </button>
            ))}
          </div>

          {/* Question Input */}
          <form
            className="wispr-ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleAsk(question);
            }}
          >
            <input
              type="text"
              className="text-input"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask MaaAI about this screen..."
              maxLength={300}
              aria-label="Ask MaaAI about the visible screen"
            />
            <button type="submit" className="btn btn-primary" disabled={isAsking}>
              Ask
            </button>
          </form>

          {/* Optional Real Screen Snapshot */}
          <div className="wispr-screen-row">
            <button
              type="button"
              className="btn btn-secondary-sm"
              onClick={() => void handleCaptureRealScreen()}
            >
              {snapshotDataUrl ? 'Refresh Real Screen Snapshot' : 'Share Real Screen (Optional)'}
            </button>
            {snapshotDataUrl && (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setSnapshotDataUrl('');
                  setSnapshotBase64('');
                }}
              >
                Clear Snapshot
              </button>
            )}
          </div>
          {screenShareError && <div className="wispr-meta-note">{screenShareError}</div>}
          {snapshotDataUrl && (
            <img
              src={snapshotDataUrl}
              alt="Captured local screen snapshot preview"
              className="wispr-snapshot-preview"
            />
          )}
        </div>
      )}

      {/* Minimal Idle Bottom-Center Floating Pill */}
      <button
        type="button"
        className={`wispr-pill ${signalSummary.hasRisk ? 'wispr-pill-risk' : 'wispr-pill-safe'}`}
        onClick={() => {
          const next = !isOpen;
          setIsOpen(next);
          if (next) {
            void handleAsk(question);
          }
        }}
        aria-expanded={isOpen}
        aria-label={
          signalSummary.hasRisk
            ? 'MaaAI warning sign: risk detected on screen. Click to ask.'
            : 'MaaAI safe indicator. Click to ask.'
        }
      >
        {signalSummary.hasRisk ? (
          <span className="wispr-red-sign" aria-hidden="true">
            !
          </span>
        ) : (
          <span className="wispr-safe-dot" aria-hidden="true" />
        )}
        <span className="wispr-pill-label">MaaAI</span>
      </button>
    </div>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { send } from "@browser/messages";
import type { AppState } from "@shared/index";

const ID = "weekly-report";

/** True until the weekly report has been introduced in this browser (updates only). */
export const weeklyReportUnseen = (state: AppState | undefined) =>
  state !== undefined && !(state.announcementsSeen ?? []).includes(ID);

/**
 * The one-time pop-up introducing weekly reports, after an update. Either button, Escape or a
 * click outside counts as seen; the choice is saved for this browser.
 */
export function WeeklyReportIntro({
  compact = false,
  onOpen,
  onDone,
}: {
  /** The toolbar popup: a smaller card. */
  compact?: boolean;
  onOpen: () => void;
  onDone: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => primary.current?.focus(), []);
  const close = (open: boolean) => {
    if (leaving) return;
    setLeaving(true);
    void send({ type: "ANNOUNCEMENT_SEEN", id: ID });
    if (open) onOpen();
    setTimeout(onDone, 140);
  };
  return (
    <div
      className={`whats-new-backdrop ${leaving ? "leaving" : ""}`}
      onMouseDown={(e) => e.target === e.currentTarget && close(false)}
      onKeyDown={(e) => e.key === "Escape" && close(false)}
    >
      <section
        className={`whats-new ${compact ? "compact" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        aria-describedby="whats-new-text"
      >
        <div className="whats-new-art" aria-hidden="true">
          {[0.35, 0.6, 0.45, 0.85, 0.55, 1, 0.7].map((h, i) => (
            <span key={i} style={{ height: `${h * 100}%`, animationDelay: `${i * 45}ms` }} />
          ))}
        </div>
        <span className="whats-new-tag">New</span>
        <h2 id="whats-new-title">Your week, in perspective</h2>
        <p id="whats-new-text">Hey, we’re introducing weekly summaries of your screen time.</p>
        <p className="whats-new-fine">Built from the time ScreenFry already counts. It never leaves this browser.</p>
        <div className="whats-new-actions">
          <button ref={primary} type="button" className="button" onClick={() => close(true)}>
            See my week
          </button>
          <button type="button" className="whats-new-later" onClick={() => close(false)}>
            Later
          </button>
        </div>
      </section>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { send, setSettingsCredential } from "@browser/messages";
import { detectBrowser } from "@browser/platform";
import { STATE_KEY } from "@browser/storage";
import { extensionPageUrl } from "@browser/urls";
import { migrateState } from "@core/defaults";
import { launchSites } from "@core/sites";
import { siteFor } from "@feeds/index";
import type { AppState, FeedSite } from "@shared/index";
import { EarnClock, useEarnLive } from "../ui/EarnClock";
import { earnRemaining } from "@policy/index";
import { SiteControls } from "../ui/SiteControls";
import { FryChip } from "../ui/FryTime";
import { healStaleBackground } from "../ui/healBackground";
import { SettingsGate } from "../ui/SettingsGate";
import { SitePicker } from "../ui/SitePicker";
import { siteStatus } from "../ui/siteStatus";
import { WeeklyReportIntro, weeklyReportUnseen } from "../ui/WhatsNew";
import { weeklyReport } from "@core/report";
import { hoursMinutes } from "../ui/format";
import "../styles/global.css";
import "../styles/dashboard.css";
import "../styles/popup.css";
const SAFARI_ACCESS_NOTICE_DISMISSED = "safariSiteAccessNoticeDismissed";
// While this popup is open, earn goals pause (and strict ones start over), as with any
// other app in front: the background watches this connection.
try {
  chrome.runtime.connect({ name: "popup" });
} catch {
  /* extension reloading */
}
/** Earn goals still counting today, with their clocks (paused while the popup is open). */
function PopupEarn({ state }: { state: AppState }) {
  const now = Date.now();
  const goals = (state.earnGoals ?? []).filter((g) => g.enabled && earnRemaining(state, g, now) > 0);
  return goals.length ? <PopupEarnGoals state={state} goals={goals} /> : null;
}
function PopupEarnGoals({ state, goals }: { state: AppState; goals: NonNullable<AppState["earnGoals"]> }) {
  const live = useEarnLive();
  return (
    <section className="popup-earn" aria-label="Earn goals">
      {goals.map((g) => (
        <div key={g.id} className="popup-earn-goal">
          <span className="popup-earn-label">{g.label}</span>
          <EarnClock state={state} goal={g} live={live} pausedNote="Paused while ScreenFry is open" />
        </div>
      ))}
    </section>
  );
}
/** Last week's total, in the week's first days, so the report gets noticed. */
function PopupWeek({ state, onOpen }: { state: AppState; onOpen: () => void }) {
  const now = new Date();
  // Monday to Wednesday: last week's report is the news.
  if (![1, 2, 3].includes(now.getDay())) return null;
  const last = weeklyReport(state, now.getTime(), 1);
  if (last.totalMs < 60_000) return null;
  return (
    <button type="button" className="popup-week" onClick={onOpen}>
      <span>
        <strong>Last week: {hoursMinutes(last.totalMs)}</strong>
        {last.perspective && <small>{last.perspective.text}</small>}
      </span>
      <span aria-hidden="true">↗</span>
    </button>
  );
}
function Popup() {
  const [state, setState] = useState<AppState>(),
    [site, setSite] = useState<FeedSite>(launchSites[0].id),
    [error, setError] = useState(""),
    [unlocked, setUnlocked] = useState(false),
    [siteAccess, setSiteAccess] = useState(true),
    [accessNoticeDismissed, setAccessNoticeDismissed] = useState(false),
    [introDone, setIntroDone] = useState(false);
  const isSafari = detectBrowser() === "safari";
  useEffect(() => {
    // Opening controls must not wake a full background sweep through every tab.
    // Enforcement and usage checkpoints run independently; edits still go through send().
    let mounted = true;
    void chrome.storage.local
      .get([STATE_KEY, SAFARI_ACCESS_NOTICE_DISMISSED])
      .then((saved) => {
        if (mounted) {
          setAccessNoticeDismissed(
            saved[SAFARI_ACCESS_NOTICE_DISMISSED] === true,
          );
          setState(
            (current) =>
              current ?? migrateState(saved[STATE_KEY], detectBrowser()),
          );
        }
      })
      .catch(() => {
        if (mounted)
          setError("Saved controls couldn't load. Close and reopen ScreenFry.");
      });
    let activeTabId: number | undefined;
    let activeUrl: string | undefined;
    const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (
        id === activeTabId &&
        (change.status === "loading" ||
          (change.url && change.url !== activeUrl))
      )
        window.close();
    };
    const activated = (info: chrome.tabs.OnActivatedInfo) => {
      if (activeTabId !== undefined && info.tabId !== activeTabId)
        window.close();
    };
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onActivated.addListener(activated);
    // Safari can leave the popup floating after you switch to another app; close it then.
    // Focus moving inside the popup never blurs the window, so this only fires on leaving.
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const left = () => {
      // A native menu (the daily-limit dropdown) can take focus from the popup while open.
      if (document.activeElement instanceof HTMLSelectElement) return;
      blurTimer = setTimeout(() => {
        if (!document.hasFocus()) window.close();
      }, 150);
    };
    const returned = () => clearTimeout(blurTimer);
    if (isSafari) {
      window.addEventListener("blur", left);
      window.addEventListener("focus", returned);
    }
    // The tabs permission allows URL metadata without requesting website access.
    // Safari's broad host-permission answer must not gate current-site selection.
    void chrome.permissions
      ?.contains({ origins: ["<all_urls>"] })
      .then((granted) => {
        if (mounted) setSiteAccess(granted !== false);
      })
      .catch(() => undefined);
    void (async () => {
      try {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (!mounted) return;
        activeTabId = tab?.id;
        activeUrl = tab?.url;
        try {
          let current = new URL(tab?.url ?? "");
          if (current.href.startsWith(chrome.runtime.getURL("blocked.html"))) {
            const original =
              current.searchParams.get("source") === "network"
                ? current.search.slice(current.search.indexOf("&url=") + 5)
                : current.searchParams.get("url");
            if (original) current = new URL(original);
          }
          const found = siteFor(current.hostname);
          if (found) setSite(found.site);
        } catch {
          /* not a website */
        }
      } catch {
        /* Optional site detection must never prevent opening the controls. */
      }
    })();
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area === "local" && changes[STATE_KEY]?.newValue)
        setState(migrateState(changes[STATE_KEY].newValue, detectBrowser()));
    };
    chrome.storage.onChanged.addListener(listener);
    return () => {
      mounted = false;
      chrome.storage.onChanged.removeListener(listener);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onActivated.removeListener(activated);
      window.removeEventListener("blur", left);
      window.removeEventListener("focus", returned);
      clearTimeout(blurTimer);
    };
  }, []);
  // One policy check per website per settings change, not one per render.
  const statusLabels = useMemo(
    () =>
      state &&
      (Object.fromEntries(
        launchSites.map((s) => {
          const status = siteStatus(state, s.id);
          return [
            s.id,
            {
              label: status.label,
              // Fry Time left shows right after a website's name, here and on the current one.
              fry: status.fryTime && <FryChip fry={status.fryTime} site={s.name} />,
            },
          ];
        }),
      ) as Record<FeedSite, { label: string; fry: React.ReactNode }>),
    [state],
  );
  const open = (page: string) =>
    chrome.tabs.create({
      url: extensionPageUrl("dashboard.html", { site }, page),
    });
  return (
    <main className="popup">
      <header className="popup-head">
        <strong className="popup-title">
          <img src="icons/icon-64.png" alt="" />
          ScreenFry
        </strong>
        <button
          className="button ghost"
          onClick={() => void open("settings")}
          aria-label="Open settings"
        >
          Settings ↗
        </button>
      </header>
      {!siteAccess && !(isSafari && accessNoticeDismissed) && (
        <div className="notice warn popup-access" role="status">
          <strong>
            {isSafari
              ? "Safari hasn’t confirmed access to all websites."
              : "ScreenFry may not have access to some websites."}
          </strong>
          {isSafari ? (
            <span>
              In Safari, open Settings → Extensions → ScreenFry, then set{" "}
              <em>Edit Websites → Other Websites</em> to <em>Allow</em>. If
              prompted, check <em>Remember for other websites</em> and choose{" "}
              <em>Always Allow</em>. Already done? You can dismiss this
              reminder; Safari may still report access as unconfirmed.
            </span>
          ) : (
            <span>
              Right-click the ScreenFry icon →{" "}
              <em>This can read and change site data</em> →{" "}
              <em>On all sites</em>.
            </span>
          )}
          {isSafari && (
            <button
              className="button popup-open-safari"
              onClick={async () => {
                const r = await send({ type: "OPEN_SAFARI_SETTINGS" });
                if (r.ok) window.close();
                else
                  setError(
                    "Safari didn’t open its settings. Open Safari → Settings → Extensions → ScreenFry.",
                  );
              }}
            >
              Open ScreenFry in Safari Settings
            </button>
          )}
          {isSafari && (
            <button
              className="button secondary"
              onClick={() => {
                setAccessNoticeDismissed(true);
                void chrome.storage.local
                  .set({ [SAFARI_ACCESS_NOTICE_DISMISSED]: true })
                  .catch(() => {
                    setError(
                      "The reminder is hidden for now, but its dismissal couldn’t be saved.",
                    );
                  });
              }}
            >
              Dismiss reminder
            </button>
          )}
        </div>
      )}
      <nav className="popup-nav" aria-label="Sections">
        <button className="selected" onClick={() => void open("websites")}>
          Websites ↗
        </button>
        <button onClick={() => void open("windows")}>Windows ↗</button>
        <button onClick={() => void open("earn")}>Earn ↗</button>
        <button onClick={() => void open("report")}>Report ↗</button>
      </nav>
      {state && <PopupWeek state={state} onOpen={() => void open("report")} />}
      {weeklyReportUnseen(state) && !introDone && (
        <WeeklyReportIntro
          compact
          onOpen={() => void open("report")}
          onDone={() => setIntroDone(true)}
        />
      )}
      {state && <PopupEarn state={state} />}
      <SitePicker
        value={site}
        onChange={(next) => {
          setSite(next);
          setError("");
        }}
        status={statusLabels ? (id) => statusLabels[id].label : undefined}
        badge={statusLabels ? (id) => statusLabels[id].fry : undefined}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {state ? (
        <SettingsGate
          state={state}
          unlocked={unlocked}
          onUnlock={() => setUnlocked(true)}
        >
          <SiteControls
            key={site}
            state={state}
            site={site}
            onState={setState}
            onError={setError}
          />
        </SettingsGate>
      ) : (
        <p className="muted">Loading…</p>
      )}
      {state?.settingsPassword && unlocked && (
        <button
          className="button secondary block"
          onClick={() => {
            setSettingsCredential();
            setUnlocked(false);
          }}
        >
          Lock settings
        </button>
      )}
    </main>
  );
}
// An older background still running after an update? Reload ScreenFry (this popup closes;
// the next one opens on the fresh background).
void healStaleBackground();
createRoot(document.getElementById("root")!).render(<Popup />);

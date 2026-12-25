import React, { useState } from "react";
import { weeklyReport, type WeeklyReport } from "@core/report";
import type { AppState } from "@shared/index";
import { hoursMinutes } from "../ui/format";

const dayName = (key: string, style: "short" | "long" = "short") =>
  new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { weekday: style });
const shortDate = (key: string) =>
  new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function weekTitle(report: WeeklyReport, weeksAgo: number) {
  return weeksAgo === 0 ? "This week" : weeksAgo === 1 ? "Last week" : `${shortDate(report.days[0])} – ${shortDate(report.days[6])}`;
}

/** "↑ 2h 10m on last week", "↓ 35m", "Same as last week". Less is good here. */
function Change({ now, before }: { now: number; before: number }) {
  if (!before) return null;
  const diff = now - before;
  if (Math.abs(diff) < 60_000) return <span className="report-change">Same as the week before</span>;
  return (
    <span className={`report-change ${diff > 0 ? "up" : "down"}`}>
      {diff > 0 ? "↑" : "↓"} {hoursMinutes(Math.abs(diff))} {diff > 0 ? "more" : "less"} than the week before
    </span>
  );
}

/** What a day's bar is made of, shown on hover or keyboard focus. Most time first. */
function DayBreakdown({ report, day }: { report: WeeklyReport; day: number }) {
  const key = report.days[day];
  const sites = report.sites
    .filter((s) => s.dailyMs[day] > 0)
    .sort((a, b) => b.dailyMs[day] - a.dailyMs[day]);
  return (
    <div className="report-tip" role="tooltip" id={`report-tip-${key}`}>
      <strong>{dayName(key, "long")}</strong>
      {sites.map((s) => (
        <div key={s.id} className="report-tip-row">
          <i style={{ background: s.color ?? "var(--muted)" }} />
          <span>{s.label}</span>
          <b>{hoursMinutes(s.dailyMs[day])}</b>
        </div>
      ))}
      {!sites.length && <span className="muted">No time counted</span>}
    </div>
  );
}

export function Report({ state }: { state: AppState }) {
  const [weeksAgo, setWeeksAgo] = useState(0);
  const report = weeklyReport(state, Date.now(), weeksAgo);
  const top = report.sites[0];
  const peak = Math.max(...report.dailyMs, 1);
  const today = report.current ? report.daysCounted - 1 : -1;
  return (
    <div className="report">
      <div className="report-week" role="group" aria-label="Week">
        <button
          className="report-step"
          aria-label="Previous week"
          disabled={!report.hasEarlierWeek}
          onClick={() => setWeeksAgo((n) => n + 1)}
        >
          ‹
        </button>
        <div>
          <strong>{weekTitle(report, weeksAgo)}</strong>
          <span className="muted">
            {shortDate(report.days[0])} – {shortDate(report.days[6])}
            {report.current && " · so far"}
          </span>
        </div>
        <button
          className="report-step"
          aria-label="Next week"
          disabled={weeksAgo === 0}
          onClick={() => setWeeksAgo((n) => n - 1)}
        >
          ›
        </button>
      </div>

      {report.totalMs < 60_000 ? (
        <section className="card report-hero report-empty">
          <span className="report-total">0m</span>
          <p className="muted">
            {report.current
              ? "Nothing measured this week yet. Enjoy it while it lasts."
              : "Nothing measured that week."}
          </p>
        </section>
      ) : (
        <>
          <section className="card report-hero">
            <span className="eyebrow">Time on your websites</span>
            <span className="report-total">{hoursMinutes(report.totalMs)}</span>
            <p className="report-sub">
              {hoursMinutes(report.averageMs)} a day on average
              {top && report.sites.length > 1 && <> · most on {top.label}</>}
              {" · "}
              {Math.max(1, Math.round(report.wakingShare * 100))}% of your waking hours
            </p>
            <Change now={report.totalMs} before={report.previousTotalMs} />
            {report.perspective && <p className="report-perspective">{report.perspective.text}</p>}
            <div className="report-chart" role="group" aria-label="Time each day">
              {report.days.map((key, i) => (
                <div
                  key={key}
                  className={`report-day ${i === today ? "is-today" : ""} ${today >= 0 && i > today ? "is-future" : ""}`}
                  tabIndex={today >= 0 && i > today ? undefined : 0}
                  aria-describedby={today >= 0 && i > today ? undefined : `report-tip-${key}`}
                >
                  {!(today >= 0 && i > today) && <DayBreakdown report={report} day={i} />}
                  <span className="report-day-value">{report.dailyMs[i] >= 60_000 ? hoursMinutes(report.dailyMs[i]) : ""}</span>
                  <span className="report-bar">
                    {report.sites.map((s) =>
                      s.dailyMs[i] > 0 ? (
                        <span
                          key={s.id}
                          style={{
                            height: `${(s.dailyMs[i] / peak) * 100}%`,
                            background: s.color ?? "var(--muted)",
                          }}
                        />
                      ) : null,
                    )}
                  </span>
                  <span className="report-day-name">{dayName(key)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="report-sites" aria-label="Websites">
            {report.sites.map((s) => (
              <article key={s.id} className="card report-site">
                <span className="site-avatar small-avatar" style={{ background: s.color ?? "var(--muted)" }}>
                  {s.symbol ?? s.label[0]}
                </span>
                <div className="report-site-body">
                  <div className="report-site-head">
                    <h3>{s.label}</h3>
                    <strong>{hoursMinutes(s.totalMs)}</strong>
                  </div>
                  <span className="report-meter" aria-hidden="true">
                    <span style={{ width: `${(s.totalMs / report.totalMs) * 100}%`, background: s.color }} />
                  </span>
                  <p className="muted small">
                    {hoursMinutes(s.averageMs)} a day · most on {dayName(report.days[s.busiestDay], "long")} (
                    {hoursMinutes(s.dailyMs[s.busiestDay])})
                    {s.daysPerYear >= 1 && (
                      <> · at this pace, {Math.round(s.daysPerYear)} full {Math.round(s.daysPerYear) === 1 ? "day" : "days"} a year</>
                    )}
                  </p>
                  <Change now={s.totalMs} before={s.previousMs} />
                  {s.perspective && <p className="report-site-perspective">{s.perspective.text}</p>}
                </div>
              </article>
            ))}
          </section>
        </>
      )}
      <p className="muted small report-foot">
        Counted only on websites ScreenFry looks after, while they’re in front or playing. It stays in this
        browser: Safari and Chrome each count their own.
      </p>
    </div>
  );
}

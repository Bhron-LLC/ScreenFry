import React from "react";
import { detectBrowser } from "@browser/platform";
declare const __ASSISTANT_ORIGIN__: string;

/** Version, how time is counted, and where ScreenFry keeps its data. */
export function About() {
  const browser = detectBrowser() === "safari" ? "Safari" : "Chrome";
  const other = browser === "Safari" ? "Chrome" : "Safari";
  return (
    <div className="settings-content">
      <section className="card settings-block about-block">
        <div className="about-head">
          <img src="icons/icon-128.png" alt="" />
          <div>
            <h2>ScreenFry</h2>
            <p className="muted">
              Version {chrome.runtime.getManifest().version} for {browser} ·
              Less feed. More day.
            </p>
          </div>
        </div>
        <p className="muted">
          ScreenFry hides feeds, Shorts, Reels and distracting buttons on
          YouTube, Instagram, X, Reddit, TikTok, Facebook, LinkedIn, Substack
          and Quora, while search, links, profiles and messages keep working.
          Give each website a daily limit, choose when websites are open
          (Windows, with Fry Time for a little guilt-free scrolling), earn time
          on a website that's good for you (Earn), and keep or share setups
          (Share).
        </p>
      </section>
      <section className="card settings-block">
        <h2>On this browser</h2>
        <p className="muted">
          Time counts on the focused tab and while audio or video plays in the
          background. An inactive, non-playing tab does not count. Each website
          is counted once, even with multiple tabs playing.
        </p>
        <p className="muted">
          Usage stays in {browser}. {browser} and {other} have
          separate allowances. There are no accounts or analytics.
          {__ASSISTANT_ORIGIN__ && " When you connect an assistant, ScreenFry’s server handles your requested changes and delivery status. Local controls still work offline."}
        </p>
      </section>
      <section className="card settings-block">
        <h2>More</h2>
        <p className="muted">
          ScreenFry is made by{" "}
          <a href="https://bhron.org" target="_blank" rel="noreferrer">
            Samir
          </a>{" "}
          and{" "}
          <a href="https://unjamlabs.com" target="_blank" rel="noreferrer">
            Yasser
          </a>
          .{" "}
          More at{" "}
          <a href="https://bhron.org/screenfry" target="_blank" rel="noreferrer">
            bhron.org/screenfry
          </a>{" "}
          (
          <a href="https://github.com/Bhron-LLC/ScreenFry" target="_blank" rel="noreferrer">
            source code
          </a>
          ).
        </p>
      </section>
    </div>
  );
}

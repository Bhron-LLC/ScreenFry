import React, { useCallback, useEffect, useRef, useState } from "react";
import { send, type AssistantRequest, type AssistantStatus } from "@browser/messages";
import { detectBrowser } from "@browser/platform";
import { formatCountdown } from "../ui/format";

declare const __ASSISTANT_ORIGIN__: string;

export function Assistants({ protectedSettings }: { protectedSettings: boolean }) {
  const browser = detectBrowser() === "safari" ? "Safari" : "Chrome";
  const other = browser === "Safari" ? "Chrome" : "Safari";
  const [status, setStatus] = useState<AssistantStatus>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const active = useRef(false);
  const perform = useCallback(
    async (request: AssistantRequest) => {
      if (active.current) return;
      active.current = true;
      setBusy(true);
      const passive = request.action === "status" || request.action === "wait";
      if (!passive) {
        setNote("");
        setError("");
      }
      const response = await send<AssistantStatus>({ ...request, password: passive ? "" : undefined });
      active.current = false;
      setBusy(false);
      if (!response.ok) return setError(response.error);
      const result = response.data;
      setStatus((previous) => ({
        ...result,
        code: result.code ?? (result.expiresAt === previous?.expiresAt ? previous?.code : undefined),
      }));
      if (request.action === "check" && !result.offline) {
        if (result.conflict)
          setError(
            "A local change or conflicting schedule prevented an edit. Review your settings before trying again.",
          );
        else if (result.applied) setNote("Applied the latest changes in " + browser + ".");
        else if (!result.permission && !result.password)
          setNote(
            result.grants.length
              ? "No pending changes."
              : "Waiting for approval on the connection page.",
          );
      }
      if (request.action === "disconnect" && !result.offline)
        setNote("Disconnected in " + browser + ". Your current website settings haven’t changed.");
    },
    [browser],
  );

  useEffect(() => {
    void perform({ type: "ASSISTANT", action: "status" });
  }, [perform]);
  useEffect(() => {
    if (!status?.expiresAt && !status?.grants.length) return;
    // While a code is in use, check for consent promptly. After pairing,
    // the background alarm owns polling. This page then reads local status only.
    const action = status.expiresAt ? "wait" : "status";
    const poll = () => void perform({ type: "ASSISTANT", action });
    const timer = setInterval(poll, action === "wait" ? 5000 : 15_000);
    window.addEventListener("focus", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [status?.expiresAt, status?.grants.length, perform]);
  useEffect(() => {
    if (!status?.expiresAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status?.expiresAt]);

  const linked = Boolean(status?.grants.length);
  const remaining = (status?.expiresAt ?? 0) - now;
  return (
    <section className="card settings-block" id="assistants">
      <h2>
        AI assistants{" "}
        <span className={linked ? "pill good" : "pill subtle"}>
          {linked ? "Connected" : "Optional"}
        </span>
      </h2>
      <p className="muted">
        Let an assistant set, change or remove daily limits and scheduled blocks in {browser}.
        ScreenFry’s server handles the websites and changes you request and the delivery status. Your
        usage, browsing history and password stay on this device.{" "}
        {protectedSettings
          ? "Unlock settings here and choose Check now to apply pending changes."
          : "Changes apply automatically while connected."}
      </p>
      {status?.grants.map((grant) => (
        <div className="setting-row" key={grant.id}>
          <strong dir="auto">{grant.assistant}</strong>
          <button
            className="button ghost danger"
            disabled={busy}
            onClick={() => void perform({ type: "ASSISTANT", action: "revoke", grantId: grant.id })}
          >
            Remove access
          </button>
        </div>
      ))}
      <details open={!linked || remaining > 0}>
        <summary>Connect an assistant</summary>
        <ol className="muted">
          <li>
            Add ScreenFry in your assistant. If it asks for a server address, use{" "}
            <code>{__ASSISTANT_ORIGIN__}/mcp</code>
          </li>
          <li>
            ScreenFry’s connection page opens at{" "}
            <strong>{new URL(__ASSISTANT_ORIGIN__).hostname}</strong>, with a box for each browser.
          </li>
          <li>
            Get your {browser} code here and enter it in the <strong>{browser} code</strong> box. To
            connect {other} too, open ScreenFry in {other} and get its own code there.
          </li>
        </ol>
        <p className="muted">Enter codes only on that page, never in chat.</p>
        {remaining > 0 && status?.code && (
          <div className="setting-row">
            <div>
              <strong>{browser} code</strong>
              <p className="muted">
                For the {browser} code box. Expires in {formatCountdown(remaining)}
              </p>
            </div>
            <code className="assistant-code">{status.code}</code>
          </div>
        )}
        <button
          className={linked ? "button secondary" : "button"}
          disabled={!status || busy || Boolean(remaining > 0 && status.code)}
          onClick={() => void perform({ type: "ASSISTANT", action: "pair" })}
        >
          Get {browser} code
        </button>
      </details>
      {status && (linked || status.expiresAt) && (
        <div className="row wrap assistant-actions">
          <button
            className={status.password ? "button" : "button secondary"}
            disabled={busy}
            onClick={() => void perform({ type: "ASSISTANT", action: "check" })}
          >
            Check now
          </button>
          <button
            className="button ghost danger"
            disabled={busy}
            onClick={() => void perform({ type: "ASSISTANT", action: "disconnect" })}
          >
            {linked ? "Disconnect " + browser : "Cancel pairing"}
          </button>
        </div>
      )}
      <div role="status">
        {status?.permission && (
          <p className="error">
            Allow ScreenFry access to the requested websites in {browser}, then choose Check now.
          </p>
        )}
        {status?.password && (
          <p>
            Changes are waiting for your settings password. Choose Check now to apply the latest
            requests.
          </p>
        )}
        {status?.offline && (
          <p className="error">
            {linked || remaining > 0
              ? "Can’t reach ScreenFry. Your local controls still work. We’ll try again."
              : "Disconnected locally. Remove ScreenFry in your assistant’s settings to finish disconnecting."}
          </p>
        )}
        {error && <p className="error">{error}</p>}
        {note && <p>{note}</p>}
      </div>
    </section>
  );
}

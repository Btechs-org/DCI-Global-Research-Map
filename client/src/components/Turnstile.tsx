/**
 * Cloudflare Turnstile, the challenge in front of the public submit form. Not
 * an npm dependency on purpose: the widget is a script tag and three callbacks.
 * The token proves nothing on its own; it is checked against Cloudflare
 * server-side in POST /api/submissions.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, any>) => string;
      remove: (id: string) => void;
      reset: (id?: string) => void;
    };
  }
}

/** One loader for the page, no matter how many widgets ask for it. */
let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      // Cleared so a later mount can retry — a blocked request now does not
      // mean the network is blocked forever.
      scriptPromise = null;
      reject(new Error("Turnstile script failed to load"));
    };
    document.head.appendChild(s);
  });

  return scriptPromise;
}

export interface TurnstileHandle {
  /** Clears the held token and asks Cloudflare for a fresh challenge. */
  reset: () => void;
}

interface TurnstileProps {
  siteKey: string;
  /** Called with a token when solved, and with null when it stops being spendable. */
  onToken: (token: string | null) => void;
  /** Called when the script itself cannot load — blocked, offline, or filtered. */
  onUnavailable?: () => void;
  className?: string;
}

export const Turnstile = forwardRef<TurnstileHandle, TurnstileProps>(
  function Turnstile({ siteKey, onToken, onUnavailable, className }, ref) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const widgetId = useRef<string | null>(null);

    // Callbacks live in refs so that a parent re-render never tears the
    // widget down and rebuilds it — that would throw away a solved token.
    const onTokenRef = useRef(onToken);
    onTokenRef.current = onToken;
    const onUnavailableRef = useRef(onUnavailable);
    onUnavailableRef.current = onUnavailable;

    useEffect(() => {
      let cancelled = false;

      loadScript()
        .then(() => {
          if (cancelled || !hostRef.current || !window.turnstile) return;
          widgetId.current = window.turnstile.render(hostRef.current, {
            sitekey: siteKey,
            theme: "auto",
            action: "submit-entry",
            callback: (token: string) => onTokenRef.current(token),
            // A token lasts 300 seconds and is single-use. Both of these mean
            // it can no longer be spent, so both clear it.
            "expired-callback": () => onTokenRef.current(null),
            "error-callback": () => onTokenRef.current(null),
          });
        })
        .catch(() => {
          if (!cancelled) onUnavailableRef.current?.();
        });

      return () => {
        cancelled = true;
        if (widgetId.current && window.turnstile) {
          try {
            window.turnstile.remove(widgetId.current);
          } catch {
            /* already torn down */
          }
        }
        widgetId.current = null;
      };
    }, [siteKey]);

    useImperativeHandle(
      ref,
      () => ({
        reset() {
          onTokenRef.current(null);
          if (widgetId.current && window.turnstile) {
            try {
              window.turnstile.reset(widgetId.current);
            } catch {
              /* not rendered yet */
            }
          }
        },
      }),
      [],
    );

    return <div ref={hostRef} className={className} />;
  },
);

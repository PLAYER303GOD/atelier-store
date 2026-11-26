"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";

import { Button, buttonStyles } from "@/components/ui/button";
import { cancelStockAlert, requestStockAlert, type StockAlertResult } from "@/lib/stock-alert-actions";

type Status = "loading" | "signed-out" | "idle" | "subscribed";

/**
 * Takes the place of "Add to bag" while a piece is sold out: signed-in customers ask for one email
 * when it's back; signed-out visitors are sent to sign in and brought straight back here. The page
 * is cached and shared, so the visitor's own state is fetched (GET /api/stock-alerts); until it
 * arrives a neutral "Sold out" button holds the space, so nothing jumps.
 */
export function RestockAlert({ slug, name }: { slug: string; name: string }) {
  const [status, setStatus] = useState<Status>("loading");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/stock-alerts?product=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((data: { signedIn: boolean; subscribed: boolean }) => {
        if (live) setStatus(!data.signedIn ? "signed-out" : data.subscribed ? "subscribed" : "idle");
      })
      .catch(() => live && setStatus("idle")); // the action itself re-checks the session
    return () => {
      live = false;
    };
  }, [slug]);

  const run = (action: () => Promise<StockAlertResult>, onDone: string) => {
    if (pending) return;
    setMessage(null);
    startTransition(async () => {
      let result: StockAlertResult;
      try {
        result = await action();
      } catch {
        result = { ok: false, error: "We couldn't reach the server. Please try again." };
      }
      if (result.ok) {
        setStatus(result.subscribed ? "subscribed" : "idle");
        setMessage({ tone: "ok", text: onDone });
      } else {
        if (result.signedOut) setStatus("signed-out");
        setMessage({ tone: "error", text: result.error });
      }
    });
  };

  const signInHref = `/sign-in?${new URLSearchParams({ next: `/products/${slug}` })}`;

  return (
    <div className="mt-8">
      {status === "loading" && (
        <Button fullWidth disabled>
          Sold out
        </Button>
      )}

      {status === "signed-out" && (
        <Link href={signInHref} className={buttonStyles({ fullWidth: true })}>
          Sign in to be notified
        </Link>
      )}

      {status === "idle" && (
        <Button
          fullWidth
          aria-disabled={pending || undefined}
          onClick={() => run(() => requestStockAlert(slug), `We'll email you when ${name} is back.`)}
        >
          {pending && (
            <span aria-hidden="true" className="size-4 animate-spin rounded-full border border-current border-t-transparent" />
          )}
          {pending ? "Saving…" : "Notify me when it's back"}
        </Button>
      )}

      {status === "subscribed" && (
        <div className="flex min-h-12 items-center justify-between gap-4 border border-line px-5 py-3">
          <p className="text-body-sm">You&rsquo;ll get one email when it&rsquo;s back.</p>
          <button
            type="button"
            aria-disabled={pending || undefined}
            onClick={() => run(() => cancelStockAlert(slug), "Alert cancelled. We won't email you about it.")}
            className="shrink-0 text-label font-medium uppercase underline underline-offset-4 hover:decoration-transparent aria-disabled:pointer-events-none aria-disabled:text-subtle"
          >
            {pending ? "Cancelling…" : "Cancel"}
            <span className="sr-only"> the back-in-stock email for {name}</span>
          </button>
        </div>
      )}

      {/* Context under the control; outcomes announced politely, errors as alerts. */}
      <div aria-live="polite" className="mt-3 min-h-5 text-body-sm">
        {message ? (
          <p
            role={message.tone === "error" ? "alert" : undefined}
            // After signing up, the box above already says it: announce without repeating it on screen.
            className={message.tone === "error" ? "text-error" : status === "subscribed" ? "sr-only" : "text-muted"}
          >
            {message.text}
          </p>
        ) : status === "signed-out" ? (
          <p className="text-muted">Sign in and we&rsquo;ll email you when it&rsquo;s back.</p>
        ) : status === "idle" ? (
          <p className="text-muted">We&rsquo;ll send you one email when it&rsquo;s back, nothing more.</p>
        ) : null}
      </div>
    </div>
  );
}

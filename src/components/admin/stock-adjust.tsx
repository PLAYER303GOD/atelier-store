"use client";

import { createContext, type FormEvent, type ReactNode, use, useEffect, useId, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { adjustProductStock, type StockAdjustResult } from "@/lib/admin-product-actions";
import { parseStockDelta, STOCK_DELTA_ERROR, type StockView, stockInView } from "@/lib/admin-validation";

/** Runs the action; a request that fails outright (network, server) becomes an error result. */
async function applyDelta(slug: string, delta: number): Promise<StockAdjustResult> {
  try {
    return await adjustProductStock(slug, delta);
  } catch {
    // It may or may not have been applied, so never retry automatically.
    return { ok: false, error: "We couldn't reach the server. Check the figures, then try again." };
  }
}

const StockFeedbackContext = createContext<((text: string) => void) | null>(null);

/**
 * Wraps the stock table. An adjustment can move a row out of a filtered view (+5 on "Out of
 * stock"); its field and button are then gone, so focus moves to this notice instead of falling
 * to <body>, and the change is announced.
 */
export function StockFeedback({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (notice) ref.current?.focus();
  }, [notice]);

  return (
    <StockFeedbackContext value={setNotice}>
      <div
        ref={ref}
        tabIndex={-1}
        role="status"
        className="outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        {notice && (
          <p key={notice} className="mb-6 animate-[vt-fade_0.35s_var(--ease-standard)_both] border-l-2 border-ink bg-surface px-4 py-3 text-body-sm">
            {notice}
          </p>
        )}
      </div>
      {children}
    </StockFeedbackContext>
  );
}

/**
 * Compact "Adjust by" for a table row (/admin/stock): a short field and Apply, with the result
 * or error underneath. Same action and rules as StockAdjust.
 */
export function StockAdjustInline({ slug, name, view }: { slug: string; name: string; view: StockView }) {
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<StockAdjustResult | null>(null);
  const leftView = use(StockFeedbackContext);
  const messageId = useId();

  const delta = parseStockDelta(value);
  const error = (touched && delta === null ? STOCK_DELTA_ERROR : undefined) ?? (result && !result.ok ? result.error : undefined);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setTouched(true);
    if (delta === null) return;
    setResult(null);
    startTransition(async () => {
      const outcome = await applyDelta(slug, delta);
      if (outcome.ok && !stockInView(outcome.stock, view)) {
        leftView?.(`${name} now has ${outcome.stock} available, so it has left this list.`);
      }
      setResult(outcome);
      if (outcome.ok) {
        setValue("");
        setTouched(false);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate aria-busy={pending}>
      <div className="flex items-center gap-3">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          readOnly={pending}
          onChange={(event) => {
            setValue(event.target.value);
            setResult(null);
          }}
          onBlur={() => value && setTouched(true)}
          aria-label={`Adjust stock of ${name} by`}
          aria-invalid={error ? true : undefined}
          aria-describedby={messageId}
          placeholder="+5 / -1"
          className={`h-10 w-20 border-b bg-transparent text-body-sm tabular-nums outline-none transition-colors duration-200 placeholder:text-subtle focus-visible:border-ink ${error ? "border-error" : "border-line hover:border-muted"}`}
        />
        <button
          type="submit"
          aria-disabled={pending || undefined}
          className="text-label font-medium uppercase underline underline-offset-4 hover:decoration-transparent aria-disabled:pointer-events-none aria-disabled:text-subtle"
        >
          {pending ? "Applying…" : "Apply"}
          <span className="sr-only"> to {name}</span>
        </button>
      </div>
      <p id={messageId} aria-live="polite" className={`mt-1 max-w-48 text-caption ${error ? "text-error" : "text-success"} empty:hidden`}>
        {error ?? (result?.ok && `✓ Now ${result.stock}`)}
      </p>
    </form>
  );
}

/**
 * Stock for one product: available now and held by open checkouts, plus an "Adjust by" field
 * (+5 for a delivery, -1 for a damaged piece). The server applies it atomically and never lets
 * stock go below 0; the page re-renders with the new figures.
 */
export function StockAdjust({ slug, stock, held }: { slug: string; stock: number; held: number }) {
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<StockAdjustResult | null>(null);

  const delta = parseStockDelta(value);
  const error = touched && delta === null ? STOCK_DELTA_ERROR : undefined;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setTouched(true);
    if (delta === null) return;
    setResult(null);
    startTransition(async () => {
      const outcome = await applyDelta(slug, delta);
      setResult(outcome);
      if (outcome.ok) {
        setValue("");
        setTouched(false);
      }
    });
  }

  return (
    <div>
      <dl className="grid grid-cols-2 gap-px border border-line bg-line sm:max-w-md">
        <div className="bg-paper p-5">
          <dt className="text-label font-medium text-muted uppercase">Available</dt>
          <dd className="mt-2 text-display-sm tabular-nums">{stock}</dd>
        </div>
        <div className="bg-paper p-5">
          <dt className="text-label font-medium text-muted uppercase">Held in checkouts</dt>
          <dd className="mt-2 text-display-sm tabular-nums">{held}</dd>
        </div>
      </dl>
      <p className="mt-3 max-w-xl text-body-sm text-muted">
        Held units are reserved by customers who are paying now; they come back automatically if the checkout isn&rsquo;t
        completed.
      </p>

      <form onSubmit={onSubmit} noValidate aria-busy={pending} className="mt-6 flex max-w-md flex-wrap items-start gap-4">
        <TextField
          label="Adjust by"
          name="delta"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          readOnly={pending}
          onChange={(event) => {
            setValue(event.target.value);
            setResult(null);
          }}
          onBlur={() => value && setTouched(true)}
          error={error ?? (result && !result.ok ? result.error : undefined)}
          hint="+5 for a delivery, -1 for a damaged piece."
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="secondary" className="mt-7" aria-disabled={pending || undefined}>
          {pending && (
            <span aria-hidden="true" className="size-4 animate-spin rounded-full border border-current border-t-transparent" />
          )}
          {pending ? "Applying…" : "Apply"}
        </Button>
      </form>
      <p aria-live="polite" className="mt-3 text-body-sm text-success">
        {result?.ok && <span className="inline-block animate-rise [animation-duration:0.35s]">✓ Stock is now {result.stock}.</span>}
      </p>
    </div>
  );
}

"use server";

// "Email me when it's back" sign-ups. Server Actions are public POST endpoints, so each one reads
// the session fresh (signed-in customers only), validates the slug, and acts only for the caller.

import { findProductForCart, SLUG_PATTERN } from "@/lib/cart-store";
import { getSignedInUser } from "@/lib/session";
import { addStockAlert, removeStockAlert } from "@/lib/stock-alerts";

export type StockAlertResult =
  | { ok: true; subscribed: boolean }
  | { ok: false; error: string; signedOut?: boolean; backInStock?: boolean };

const GENERIC = "We couldn't save that. Please try again.";

/** Signs the signed-in customer up for one email when this sold-out piece is back. */
export async function requestStockAlert(slug: string): Promise<StockAlertResult> {
  if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) return { ok: false, error: "That isn't a valid request." };
  try {
    const user = await getSignedInUser();
    if (!user) return { ok: false, error: "Sign in to be notified.", signedOut: true };
    const product = await findProductForCart(slug); // active products only, live stock
    if (!product) return { ok: false, error: "This piece is no longer available." };
    if (product.available > 0) return { ok: false, error: "Good news: it's back in stock. You can add it to your bag now.", backInStock: true };
    await addStockAlert(product.id, user.id);
    return { ok: true, subscribed: true };
  } catch (error) {
    console.error("requestStockAlert failed", error);
    return { ok: false, error: GENERIC };
  }
}

/** Cancels the caller's sign-up for this piece (if any). */
export async function cancelStockAlert(slug: string): Promise<StockAlertResult> {
  if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) return { ok: false, error: "That isn't a valid request." };
  try {
    const user = await getSignedInUser();
    if (!user) return { ok: false, error: "Sign in to manage your alerts.", signedOut: true };
    const product = await findProductForCart(slug);
    if (product) await removeStockAlert(product.id, user.id);
    return { ok: true, subscribed: false };
  } catch (error) {
    console.error("cancelStockAlert failed", error);
    return { ok: false, error: GENERIC };
  }
}

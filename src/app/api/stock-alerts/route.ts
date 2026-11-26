import { findProductForCart, SLUG_PATTERN } from "@/lib/cart-store";
import { getSignedInUser } from "@/lib/session";
import { hasOpenStockAlert } from "@/lib/stock-alerts";

/**
 * GET /api/stock-alerts?product=<slug> → { signedIn, subscribed } for the current visitor. The
 * product page is cached and shared, so its "Notify me" control reads the visitor's own state here.
 * Never cached: it depends on the session.
 */
export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get("product") ?? "";
  if (!SLUG_PATTERN.test(slug)) return Response.json({ error: "Invalid product" }, { status: 400 });

  const headers = { "Cache-Control": "private, no-store" };
  const user = await getSignedInUser();
  if (!user) return Response.json({ signedIn: false, subscribed: false }, { headers });

  const product = await findProductForCart(slug);
  const subscribed = product ? await hasOpenStockAlert(product.id, user.id) : false;
  return Response.json({ signedIn: true, subscribed }, { headers });
}

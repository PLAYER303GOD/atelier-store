// "Email me when it's back" (stock_alerts). Plain DB functions, no Next.js APIs, so the stock
// writers (admin adjustments in Server Actions, releaseOrder from the webhook, checkout and the
// sweep script) can all call notifyBackInStock when a product comes back.
//
// Only signed-in customers sign up; the email is the account's, read at send time. Until an
// email provider is configured (src/lib/email.ts) nobody is emailed: requests stay open and are
// sent on a later restock once a provider exists.

import { and, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { products, stockAlerts, stocks, users } from "@/db/schema";
import { getEmailSender } from "@/lib/email";

/** Signs the customer up (again): a past notification is cleared so they hear about the next restock. */
export async function addStockAlert(productId: number, userId: string): Promise<void> {
  await db
    .insert(stockAlerts)
    .values({ productId, userId })
    .onConflictDoUpdate({
      target: [stockAlerts.productId, stockAlerts.userId],
      set: { notifiedAt: null, createdAt: sql`now()` },
    });
}

export async function removeStockAlert(productId: number, userId: string): Promise<void> {
  await db.delete(stockAlerts).where(and(eq(stockAlerts.productId, productId), eq(stockAlerts.userId, userId)));
}

/** Whether this customer is waiting (not yet notified) for this product. */
export async function hasOpenStockAlert(productId: number, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: stockAlerts.id })
    .from(stockAlerts)
    .where(and(eq(stockAlerts.productId, productId), eq(stockAlerts.userId, userId), isNull(stockAlerts.notifiedAt)))
    .limit(1);
  return row !== undefined;
}

/**
 * A product just came back in stock (from 0 to some). Emails everyone waiting, once, and marks
 * them notified. Never throws: a failed notification must not undo or fail the stock change that
 * triggered it. Returns how many were waiting.
 */
export async function notifyBackInStock(productId: number): Promise<number> {
  try {
    // Only an active product that really has stock now; a hidden one can't be bought.
    const [product] = await db
      .select({ slug: products.slug, name: products.name, stock: sql<number>`coalesce(${stocks.quantity}, 0)`.mapWith(Number) })
      .from(products)
      .leftJoin(stocks, eq(stocks.productId, products.id))
      .where(and(eq(products.id, productId), eq(products.status, "active")))
      .limit(1);
    if (!product || product.stock <= 0) return 0;

    const waiting = await db
      .select({ alertId: stockAlerts.id, email: users.email, name: users.name })
      .from(stockAlerts)
      .innerJoin(users, eq(users.id, stockAlerts.userId))
      .where(and(eq(stockAlerts.productId, productId), isNull(stockAlerts.notifiedAt)));
    if (waiting.length === 0) return 0;

    const sender = getEmailSender();
    if (!sender) {
      console.info(
        `Back in stock: ${product.slug} has ${waiting.length} customer(s) waiting. No email service is configured, so nobody was emailed; their requests stay open.`,
      );
      return waiting.length;
    }

    const base = (process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
    for (const customer of waiting) {
      try {
        await sender.send({
          to: customer.email,
          subject: `${product.name} is back`,
          text: `Hello ${customer.name.split(" ")[0] || customer.name},\n\n${product.name} is back in stock: ${base}/products/${product.slug}\n\nYou asked us to let you know. Pieces are made in small runs, so it may not be available for long.\n\nAtelier`,
        });
        // Marked one by one, after each send, so a failure part-way leaves the rest waiting.
        await db.update(stockAlerts).set({ notifiedAt: sql`now()` }).where(eq(stockAlerts.id, customer.alertId));
      } catch (error) {
        console.error(`Back-in-stock email for ${product.slug} failed`, error);
      }
    }
    return waiting.length;
  } catch (error) {
    console.error("notifyBackInStock failed", error);
    return 0;
  }
}

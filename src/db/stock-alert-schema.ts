import { index, integer, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

import { users } from "./auth-schema";
import { products } from "./catalog-schema";

/**
 * "Email me when it's back": a signed-in customer waiting for a sold-out product. One row per
 * customer and product. `notified_at` is set once they've been emailed; signing up again clears
 * it. The email address is the account's, read at send time, so none is stored here. Both sides
 * own the row: deleting the product or the account removes it.
 */
export const stockAlerts = pgTable(
  "stock_alerts",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
  },
  (t) => [
    unique("stock_alerts_product_user_unique").on(t.productId, t.userId),
    index("stock_alerts_user_id_idx").on(t.userId),
  ],
);

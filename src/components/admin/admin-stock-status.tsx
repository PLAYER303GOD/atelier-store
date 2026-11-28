import { LOW_STOCK_THRESHOLD } from "@/lib/catalog";
import { cn } from "@/lib/cn";

const STATES = {
  out: { label: "Out of stock", dot: "bg-error", text: "text-error" },
  low: { label: "Low", dot: "bg-warning", text: "text-warning" },
  in: { label: "In stock", dot: "bg-success", text: "text-ink" },
} as const;

/**
 * The admin's wording for stock (customers see StockStatus: "Sold out", "Only N left"). Same
 * threshold as the store. Dot + label: colour is never the only signal.
 */
export function AdminStockStatus({ stock, className }: { stock: number; className?: string }) {
  const state = STATES[stock <= 0 ? "out" : stock <= LOW_STOCK_THRESHOLD ? "low" : "in"];
  return (
    <p className={cn("flex items-center gap-2 text-body-sm whitespace-nowrap", state.text, className)}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", state.dot)} />
      {state.label}
    </p>
  );
}

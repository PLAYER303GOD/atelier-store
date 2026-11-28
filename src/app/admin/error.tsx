"use client";

import { useEffect } from "react";

import { AdminHeader } from "@/components/admin/admin-page";
import { Button } from "@/components/ui/button";

/**
 * Any admin page that fails to load (a database read, a lost connection). Sits inside the admin
 * layout, so the admin navigation stays. requireAdmin's redirect / 404 aren't errors and never
 * land here.
 */
export default function AdminError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest = error instanceof Error && "digest" in error ? String(error.digest) : undefined;

  return (
    <div role="alert">
      <AdminHeader
        title="This page didn't load"
        intro="Nothing was changed by loading it. Try again; if it keeps failing, check the server logs."
      />
      <Button type="button" variant="secondary" onClick={() => retry()}>
        Try again
      </Button>
      {digest && <p className="mt-6 text-caption text-muted">Reference: {digest}</p>}
    </div>
  );
}

import { Brand } from "@/components/hq/brand";
import { NavLinks } from "@/components/hq/nav-links";
import { StopAllControl } from "@/components/hq/stop-all";
import { requireOwner } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { getSystemState } from "@/lib/runtime/control";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const state = await getSystemState(db());
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <Brand />
          <NavLinks className="ml-4 hidden min-w-0 overflow-x-auto whitespace-nowrap md:flex" />
          <div className="ml-auto">
            <StopAllControl paused={state.paused} />
          </div>
        </div>
        {state.paused && (
          <div className="border-t border-destructive/20 bg-destructive/10 px-4 py-2 text-center text-sm text-destructive" data-testid="paused-banner">
            STOP ALL is active{state.pausedBy ? ` (by ${state.pausedBy} via ${state.pausedVia})` : ""}. No agent runs until you resume.
          </div>
        )}
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-6 pb-28 md:pb-12">{children}</main>
      <NavLinks mobile className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-background/95 backdrop-blur md:hidden" />
    </div>
  );
}

"use client";

import {
  BookOpen,
  CheckCheck,
  Contact,
  FileText,
  FolderKanban,
  Gauge,
  Globe,
  Inbox,
  LayoutTemplate,
  ListTodo,
  Menu,
  MessageSquare,
  ScrollText,
  Settings,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/", label: "Command", icon: Gauge },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/approvals", label: "Approvals", icon: CheckCheck },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/crm", label: "CRM", icon: Contact },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/tasks", label: "Tasks", icon: ListTodo },
  { href: "/kpis", label: "KPIs", icon: TrendingUp },
  { href: "/leads", label: "Leads", icon: Users },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/seo", label: "SEO", icon: Globe },
  { href: "/website", label: "Website", icon: LayoutTemplate },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
  { href: "/logs", label: "Logs", icon: ScrollText },
  { href: "/budget", label: "Budget", icon: Wallet },
  { href: "/settings", label: "Settings", icon: Settings },
];
// Shown in the bar; everything else is under More.
const DESKTOP_MAIN = 8;
const MOBILE_MAIN = ["/", "/chat", "/approvals", "/tasks"];

export function NavLinks({ className, mobile = false }: { className?: string; mobile?: boolean }) {
  const path = usePathname();
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === path; // navigating closes the menu
  const ref = useRef<HTMLDivElement>(null);
  const active = (href: string) => (href === "/" ? path === "/" || path.startsWith("/agents") || path.startsWith("/runs") : path.startsWith(href));
  const main = mobile ? LINKS.filter((l) => MOBILE_MAIN.includes(l.href)) : LINKS.slice(0, DESKTOP_MAIN);
  const more = LINKS.filter((l) => !main.includes(l));

  // Close on a click or Escape outside the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpenAt(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenAt(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = mobile ? "flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]" : "rounded-full px-3 py-1.5 text-sm transition-colors hover:bg-muted";
  const on = (href: string) => (active(href) ? (mobile ? "text-[var(--purple)]" : "bg-muted font-medium") : "text-muted-foreground");
  const moreActive = more.some((l) => active(l.href));

  return (
    <nav className={className} aria-label="Main">
      {main.map(({ href, label, icon: Icon }) => (
        <Link key={href} href={href} className={cn(item, on(href))} aria-current={active(href) ? "page" : undefined}>
          {mobile && <Icon className="size-5" />}
          {label}
        </Link>
      ))}
      <div ref={ref} className={cn("relative", mobile && "flex flex-1")}>
        <button
          type="button"
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={() => setOpenAt(open ? null : path)}
          className={cn(item, mobile && "w-full", moreActive || open ? (mobile ? "text-[var(--purple)]" : "bg-muted font-medium") : "text-muted-foreground")}
          data-testid={mobile ? "nav-more-mobile" : "nav-more"}
        >
          {mobile && <Menu className="size-5" />}
          More
        </button>
        {open && (
          <div
            role="menu"
            className={cn(
              "absolute z-40 grid min-w-44 gap-0.5 rounded-2xl border bg-popover p-1.5 shadow-lg",
              mobile ? "right-2 bottom-full mb-2 w-56" : "top-full right-0 mt-2",
            )}
          >
            {more.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                role="menuitem"
                className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-muted", active(href) ? "bg-muted font-medium" : "text-foreground")}
              >
                <Icon className="size-4 text-muted-foreground" />
                {label}
              </Link>
            ))}
          </div>
        )}
      </div>
    </nav>
  );
}

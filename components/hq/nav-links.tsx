"use client";

import { BookOpen, CheckCheck, Contact, FolderKanban, Globe, LayoutTemplate, FileText, Gauge, Inbox, ListTodo, MessageSquare, ScrollText, Settings, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/", label: "Command", icon: Gauge },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/approvals", label: "Approvals", icon: CheckCheck },
  { href: "/inbox", label: "Inbox", icon: Inbox, desktopOnly: true },
  { href: "/leads", label: "Leads", icon: Users, desktopOnly: true },
  { href: "/crm", label: "CRM", icon: Contact, desktopOnly: true },
  { href: "/projects", label: "Projects", icon: FolderKanban, desktopOnly: true },
  { href: "/tasks", label: "Tasks", icon: ListTodo, desktopOnly: true },
  { href: "/reports", label: "Reports", icon: FileText, desktopOnly: true },
  { href: "/seo", label: "SEO", icon: Globe, desktopOnly: true },
  { href: "/website", label: "Website", icon: LayoutTemplate, desktopOnly: true },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen, desktopOnly: true },
  { href: "/logs", label: "Logs", icon: ScrollText },
  { href: "/budget", label: "Budget", icon: Wallet, desktopOnly: true },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function NavLinks({ className, mobile = false }: { className?: string; mobile?: boolean }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" || path.startsWith("/agents") : path.startsWith(href));
  return (
    <nav className={className} aria-label="Main">
      {LINKS.filter((l) => !(mobile && "desktopOnly" in l)).map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          className={cn(
            mobile
              ? "flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]"
              : "rounded-full px-3 py-1.5 text-sm transition-colors hover:bg-muted",
            active(href) ? (mobile ? "text-[var(--purple)]" : "bg-muted font-medium") : "text-muted-foreground",
          )}
        >
          {mobile && <Icon className="size-5" />}
          {label}
        </Link>
      ))}
    </nav>
  );
}

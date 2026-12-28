"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { MenuDetails } from "@/components/menu-details";
import { cn } from "@/lib/utils";

export type NavItem = {
  href: string;
  label: string;
  match: "exact" | "exact-or-buildings" | "prefix";
  /** Rendered on the server (the icon set never ships to the browser). */
  icon: ReactNode;
  activeIcon: ReactNode;
};

const PRIMARY = 4;

/**
 * Workspace navigation (GEN-013 revision, Polaris-style frame). Only items the role can use are
 * passed in (no dead links). ONE landmark and ONE order on every size:
 *  - laptop (lg+): a light sidebar under the top bar; every area listed, the current one on a
 *    white raised row with a duotone icon;
 *  - phone: a bottom tab bar (icon over a word), four areas plus "More" opening as a sheet;
 *  - a role with a single destination gets no bar on phones (the page title names it).
 * "More" is a native <details>: it works without JavaScript and resets after navigating.
 */
export function WorkspaceNav({
  items,
  label,
  moreLabel,
  moreIcon,
}: {
  items: NavItem[];
  label: string;
  moreLabel: string;
  moreIcon: ReactNode;
}) {
  const pathname = usePathname();
  const isActive = (item: NavItem) =>
    item.match === "prefix"
      ? pathname.startsWith(item.href)
      : item.match === "exact"
        ? pathname === item.href
        : pathname === item.href ||
          pathname.startsWith(`${item.href}/b/`) ||
          pathname.startsWith(`${item.href}/buildings`);

  const single = items.length <= 1;
  const rest = single ? [] : items.slice(PRIMARY);

  return (
    <nav
      aria-label={label}
      className={cn(
        single
          ? "hidden"
          : "fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]",
        "lg:fixed lg:top-14 lg:bottom-0 lg:left-0 lg:z-30 lg:block lg:w-60 lg:overflow-y-auto",
        "lg:border-t-0 lg:border-r lg:border-line lg:bg-sidebar lg:px-3 lg:py-4 lg:pb-4",
      )}
    >
      <ul className="mx-auto flex max-w-xl items-stretch lg:max-w-none lg:flex-col lg:gap-0.5">
        {items.map((item, i) => {
          const active = isActive(item);
          return (
            <li
              key={item.href}
              className={cn("flex flex-1 lg:flex-none", !single && i >= PRIMARY && "max-lg:hidden")}
            >
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  // phone: icon over a word; the whole cell is the target
                  "flex min-h-16 w-full flex-col items-center justify-center gap-0.5 px-1 text-[11px] leading-4 outline-none",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  active ? "font-semibold text-primary" : "font-medium text-muted-foreground",
                  // laptop: a sidebar row
                  "lg:min-h-9 lg:flex-row lg:justify-start lg:gap-2.5 lg:rounded-lg lg:px-2.5 lg:text-[13px] lg:leading-5 lg:text-foreground",
                  "transition-colors duration-150 ease-out",
                  active
                    ? "lg:bg-sidebar-active lg:font-semibold lg:shadow-nav-active"
                    : "lg:hover:bg-sidebar-hover",
                )}
              >
                <span
                  className={cn(
                    "[&_svg]:size-6 lg:[&_svg]:size-5",
                    active ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  {active ? item.activeIcon : item.icon}
                </span>
                <span className="text-center lg:text-left">{item.label}</span>
              </Link>
            </li>
          );
        })}
        {rest.length > 0 ? (
          <li className="relative flex flex-1 lg:hidden">
            <MenuDetails key={pathname} className="group flex w-full">
              <summary
                className={cn(
                  "flex min-h-16 w-full cursor-pointer flex-col items-center justify-center gap-0.5 px-1 text-[11px] leading-4 outline-none",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  rest.some(isActive)
                    ? "font-semibold text-primary"
                    : "font-medium text-muted-foreground",
                )}
              >
                <span className="[&_svg]:size-6">{moreIcon}</span>
                <span>{moreLabel}</span>
              </summary>
              <div className="absolute right-2 bottom-full mb-2 w-72 rounded-xl bg-surface p-1.5 text-foreground shadow-float">
                <ul>
                  {rest.map((item) => {
                    const active = isActive(item);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex min-h-12 items-center gap-3 rounded-lg px-3 text-[15px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                            active ? "bg-tonal font-semibold text-tonal-foreground" : "font-medium",
                          )}
                        >
                          <span className="text-muted-foreground [&_svg]:size-5">
                            {active ? item.activeIcon : item.icon}
                          </span>
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </MenuDetails>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

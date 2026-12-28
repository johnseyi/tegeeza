import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { controlClass } from "@/components/ui/form";
import { Avatar, PageHeader } from "@/components/ui/layout";
import { CategoryIcon, EmptyArt } from "@/components/ui/visuals";
import { InboxFilterForm } from "@/features/operations/inbox-filters";
import {
  inboxFilterOptions,
  type InboxFilters,
  inboxPhotoCounts,
  type InboxRow,
  listInbox,
  PAGE_SIZE,
  parseInboxFilters,
  PRIORITIES,
  TICKET_STATUSES,
} from "@/features/operations/queries";
import {
  formatWhen,
  PriorityBadge,
  shortAge,
  TicketStatusBadge,
  ViewTabs,
} from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.requests.title };

const control = controlClass;
const linkClass =
  "inline-flex min-h-6 items-center font-medium text-link underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring rounded-sm";
/** The row's reference link; its ::after covers the whole row so the row is one click target. */
// inline-block + leading-6: the reference itself is a 24 px target (WCAG 2.5.8), on top of the
// whole-row click area its ::after provides.
const rowLink =
  "inline-block leading-6 rounded-sm font-medium text-foreground outline-none after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:underline focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";

function href(base: string, filters: InboxFilters, patch: Partial<InboxFilters>) {
  const next = { ...filters, ...patch };
  const qs = new URLSearchParams();
  if (next.status !== "open") qs.set("status", next.status);
  if (next.category) qs.set("category", next.category);
  if (next.building) qs.set("building", next.building);
  if (next.priority) qs.set("priority", next.priority);
  if (next.assignee) qs.set("assignee", next.assignee);
  if (next.q) qs.set("q", next.q);
  if (next.sort) qs.set("sort", next.sort);
  if (next.page > 1) qs.set("page", String(next.page));
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

/** Age since the report, with the full date (building time zone) kept in the title. */
function Age({ r, tz }: { r: InboxRow; tz: string }) {
  const full = formatWhen(r.createdAt, tz);
  return (
    <time dateTime={r.createdAt} title={m.requests.reportedAt(full)}>
      {shortAge(r.createdAt)}
    </time>
  );
}

function Photos({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Icon name="image" className="size-4" />
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{m.requests.photos(count)}</span>
    </span>
  );
}

function Assignee({ name }: { name: string | null }) {
  return name ? (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={name} size="sm" />
      <span className="break-words">{name}</span>
    </span>
  ) : (
    <span className="text-muted-foreground">{m.requests.unassigned}</span>
  );
}

/** Building · floor · space, with a pin; wraps, never truncated. */
function Place({ r }: { r: InboxRow }) {
  return (
    <p className="mt-0.5 flex items-start gap-1 text-[13px] break-words text-muted-foreground">
      <Icon name="pin" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">
        {r.buildingName} · {r.location}
      </span>
    </p>
  );
}

const labelClass = "text-[13px] font-medium";
const chipClass =
  "inline-flex min-h-8 items-center gap-1.5 rounded-full bg-tonal py-1 pr-2 pl-3 text-[13px] font-medium text-tonal-foreground outline-none transition-colors duration-150 ease-out hover:bg-tonal-hover focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10";

/**
 * Requests inbox (GEN-008 §6), a Polaris index page: one card with view tabs, the filter row
 * and the resource list. Organisation admins see every building; building managers see their
 * assigned buildings (RLS). Filters are applied in the database and one page of PAGE_SIZE rows
 * is fetched; nothing is filtered client-side.
 */
export default async function RequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "reports.view")) return <AccessDenied />;
  const filters = parseInboxFilters(await searchParams);
  const base = `/o/${workspace.organization.slug}/requests`;
  const [{ rows, hasNext, offset }, options] = await Promise.all([
    listInbox(workspace, filters),
    inboxFilterOptions(workspace),
  ]);
  const photos = await inboxPhotoCounts(
    workspace,
    rows.map((r) => r.id),
  );
  const keyByLabel = new Map(options.categories.map((c) => [c.label, c.key]));
  const categoryKey = (r: InboxRow) => r.categoryKey ?? keyByLabel.get(r.categoryLabel) ?? null;
  const tz = workspace.organization.timezone;
  const grouping = can(workspace.role, "requests.manage");
  const filtered =
    filters.status !== "open" ||
    filters.category ||
    filters.building ||
    filters.priority ||
    filters.assignee ||
    filters.q;
  const sortValue = filters.sort ?? "activity";

  // Active filters as removable chips: each link drops one filter and returns to page 1.
  type OptionalKey = "category" | "building" | "priority" | "assignee" | "q";
  const without = (key: OptionalKey | "status") => {
    const next: InboxFilters = { ...filters, page: 1 };
    if (key === "status") next.status = "open";
    else delete next[key];
    return href(base, next, {});
  };
  const named = <T,>(list: T[], find: (item: T) => boolean, label: (item: T) => string) => {
    const item = list.find(find);
    return item ? label(item) : m.requests.filterUnknown;
  };
  const chips: { key: string; text: string; href: string }[] = [];
  if (filters.q)
    chips.push({
      key: "q",
      text: m.requests.filterValue(m.requests.search, filters.q),
      href: without("q"),
    });
  if (filters.status !== "open")
    chips.push({
      key: "status",
      text: m.requests.filterValue(
        m.requests.status,
        filters.status === "all"
          ? m.requests.statusAll
          : (m.statuses[filters.status] ?? filters.status),
      ),
      href: without("status"),
    });
  if (filters.priority)
    chips.push({
      key: "priority",
      text: m.requests.filterValue(
        m.requests.priority,
        m.priorities[filters.priority] ?? filters.priority,
      ),
      href: without("priority"),
    });
  if (filters.category) {
    const key = filters.category;
    chips.push({
      key: "category",
      text: m.requests.filterValue(
        m.requests.category,
        named(
          options.categories,
          (c) => c.key === key,
          (c) => c.label,
        ),
      ),
      href: without("category"),
    });
  }
  if (filters.building) {
    const id = filters.building;
    chips.push({
      key: "building",
      text: m.requests.filterValue(
        m.requests.building,
        named(
          options.buildings,
          (b) => b.id === id,
          (b) => b.name,
        ),
      ),
      href: without("building"),
    });
  }
  if (filters.assignee) {
    const id = filters.assignee;
    chips.push({
      key: "assignee",
      text: m.requests.filterValue(
        m.requests.assignee,
        id === "none"
          ? m.requests.assigneeNone
          : named(
              options.personnel,
              (p) => p.id === id,
              (p) => p.display_name,
            ),
      ),
      href: without("assignee"),
    });
  }
  const clearHref = href(base, { status: "open", page: 1, q: undefined, sort: filters.sort }, {});
  const moreInUse = [filters.priority, filters.category, filters.building, filters.assignee].filter(
    Boolean,
  ).length;
  const formValues: Record<string, string> = {
    q: filters.q ?? "",
    status: filters.status,
    sort: sortValue,
    priority: filters.priority ?? "",
    category: filters.category ?? "",
    building: filters.building ?? "",
    assignee: filters.assignee ?? "",
  };

  // Views map onto existing filters only (status, priority, assignee); others are kept.
  const view = (
    status: InboxFilters["status"],
    extra: Pick<InboxFilters, "priority" | "assignee"> = {},
  ) => {
    const next: InboxFilters = { ...filters, status, page: 1 };
    delete next.priority;
    delete next.assignee;
    return href(base, { ...next, ...extra }, {});
  };
  const plain = !filters.priority && !filters.assignee;
  const tabs = [
    {
      href: view("open"),
      label: m.requests.viewOpen,
      current: filters.status === "open" && plain,
    },
    {
      href: view("open", { priority: "urgent" }),
      label: m.requests.viewUrgent,
      current: filters.status === "open" && filters.priority === "urgent" && !filters.assignee,
    },
    {
      href: view("open", { assignee: "none" }),
      label: m.requests.viewUnassigned,
      current: filters.status === "open" && filters.assignee === "none" && !filters.priority,
    },
    {
      href: view("all"),
      label: m.requests.viewAll,
      current: filters.status === "all" && plain,
    },
  ];

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.requests.title} description={m.requests.intro} />

      <div className="rounded-xl bg-surface shadow-card">
        <ViewTabs label={m.requests.views} tabs={tabs} />

        <InboxFilterForm
          action={base}
          label={m.requests.filters}
          values={formValues}
          className="border-b border-line px-4 py-3 sm:px-5"
        >
          {/* One row on laptops; search on its own line and the rest wrapping on phones. */}
          <div className="flex flex-wrap items-end gap-x-2 gap-y-3">
            <div className="flex min-w-0 basis-full flex-col gap-1.5 md:basis-0 md:flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <label htmlFor="f-q" className={labelClass}>
                  {m.requests.search}
                </label>
                <span id="f-q-hint" className="text-[13px] text-muted-foreground">
                  {m.requests.searchHint}
                </span>
              </div>
              {/* Polaris text field with a prefix: the border is on the wrapper. */}
              <div className="flex min-h-9 items-center gap-2 rounded-md border border-field-border bg-field px-3 transition-[box-shadow,border-color] duration-150 ease-out focus-within:border-ring focus-within:ring-2 focus-within:ring-ring pointer-coarse:min-h-11">
                <Icon name="search" className="size-4 shrink-0 text-muted-foreground" />
                <input
                  id="f-q"
                  name="q"
                  type="search"
                  defaultValue={filters.q ?? ""}
                  maxLength={100}
                  aria-describedby="f-q-hint"
                  placeholder={m.requests.searchPlaceholder}
                  className="min-w-0 flex-1 appearance-none bg-transparent py-1.5 text-sm text-surface-foreground outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 md:w-40 md:flex-none">
              <label htmlFor="f-status" className={labelClass}>
                {m.requests.status}
              </label>
              <select id="f-status" name="status" defaultValue={filters.status} className={control}>
                <option value="open">{m.requests.statusOpen}</option>
                <option value="all">{m.requests.statusAll}</option>
                {TICKET_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {m.statuses[s]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 md:w-48 md:flex-none">
              <label htmlFor="f-sort" className={labelClass}>
                {m.requests.sort}
              </label>
              <select id="f-sort" name="sort" defaultValue={sortValue} className={control}>
                <option value="activity">{m.requests.sortActivity}</option>
                <option value="newest">{m.requests.sortNewest}</option>
                <option value="priority">{m.requests.sortPriority}</option>
              </select>
            </div>
            <details className="group basis-full md:relative md:basis-auto">
              <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-md bg-secondary px-3 text-sm font-semibold text-secondary-foreground shadow-button outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
                <Icon name="filter" className="size-4" />
                {m.requests.moreFilters}
                {moreInUse > 0 ? (
                  <span className="rounded-full bg-tonal px-1.5 text-xs leading-5 text-tonal-foreground">
                    <span aria-hidden="true">{moreInUse}</span>
                    <span className="sr-only">{m.requests.moreFiltersCount(moreInUse)}</span>
                  </span>
                ) : null}
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="size-4 transition-transform duration-150 ease-out group-open:rotate-180"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </summary>
              {/* Phones: in the flow under the row. Laptops: a panel under the button. */}
              <div className="mt-2 grid gap-3 rounded-lg bg-muted p-3 sm:grid-cols-2 md:absolute md:right-0 md:z-20 md:w-[34rem] md:bg-surface md:p-4 md:shadow-float">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="f-priority" className={labelClass}>
                    {m.requests.priority}
                  </label>
                  <select
                    id="f-priority"
                    name="priority"
                    defaultValue={filters.priority ?? ""}
                    className={control}
                  >
                    <option value="">{m.requests.priorityAll}</option>
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {m.priorities[p]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="f-category" className={labelClass}>
                    {m.requests.category}
                  </label>
                  <select
                    id="f-category"
                    name="category"
                    defaultValue={filters.category ?? ""}
                    className={control}
                  >
                    <option value="">{m.requests.categoryAll}</option>
                    {options.categories.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                {options.buildings.length > 1 ? (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="f-building" className={labelClass}>
                      {m.requests.building}
                    </label>
                    <select
                      id="f-building"
                      name="building"
                      defaultValue={filters.building ?? ""}
                      className={control}
                    >
                      <option value="">{m.requests.buildingAll}</option>
                      {options.buildings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="f-assignee" className={labelClass}>
                    {m.requests.assignee}
                  </label>
                  <select
                    id="f-assignee"
                    name="assignee"
                    defaultValue={filters.assignee ?? ""}
                    className={control}
                  >
                    <option value="">{m.requests.assigneeAll}</option>
                    <option value="none">{m.requests.assigneeNone}</option>
                    {options.personnel.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.display_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </details>
            {/* Selects apply on change when JavaScript runs; this stays for search and no-JS. */}
            <Button type="submit" variant="secondary">
              {m.requests.apply}
            </Button>
          </div>
        </InboxFilterForm>

        {chips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 sm:px-5">
            <h2 id="active-filters" className="text-[13px] font-medium text-muted-foreground">
              {m.requests.activeFilters}
            </h2>
            <ul aria-labelledby="active-filters" className="flex flex-wrap items-center gap-2">
              {chips.map((c) => (
                <li key={c.key}>
                  <Link href={c.href} className={chipClass}>
                    <span className="sr-only">{m.requests.removeFilter}: </span>
                    {c.text}
                    <Icon name="close" className="size-3.5" />
                  </Link>
                </li>
              ))}
            </ul>
            <Link href={clearHref} className={`${linkClass} text-[13px]`}>
              {m.requests.clearAll}
            </Link>
          </div>
        ) : null}

        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            {filtered ? (
              <>
                <EmptyArt icon="search" />
                <p className="text-[15px] font-semibold">{m.requests.none}</p>
                <p className="max-w-[56ch] break-words">
                  {m.requests.noneFilters(chips.map((c) => c.text).join(", "))}
                </p>
                <p className="max-w-[56ch] text-[13px] text-muted-foreground">
                  {m.requests.noneHelp}
                </p>
                <Button asChild variant="secondary" className="mt-2">
                  <Link href={clearHref}>{m.requests.clear}</Link>
                </Button>
              </>
            ) : filters.page > 1 ? (
              <>
                <EmptyArt icon="search" />
                <p className="text-[15px] font-semibold">{m.requests.none}</p>
                <p className="max-w-[56ch] text-muted-foreground">{m.requests.nonePage}</p>
                <Button asChild variant="secondary" className="mt-2">
                  <Link href={href(base, filters, { page: 1 })}>{m.requests.firstPage}</Link>
                </Button>
              </>
            ) : (
              <>
                <EmptyArt icon="requests" />
                <p className="text-[15px] font-semibold">{m.requests.noneYet}</p>
                <p className="max-w-[56ch] text-muted-foreground">{m.requests.noneYetHelp}</p>
              </>
            )}
          </div>
        ) : (
          <section aria-labelledby="results">
            <h2 id="results" className="sr-only" aria-live="polite">
              {m.requests.results(offset + 1, offset + rows.length)}
            </h2>
            {grouping ? (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 sm:px-5">
                {/* Checkboxes below belong to this form via their `form` attribute (GET, no state change). */}
                <form
                  id="group-incident"
                  method="get"
                  action={`/o/${workspace.organization.slug}/incidents/new`}
                  className="flex flex-wrap items-center gap-3"
                >
                  <p className="text-[13px] text-muted-foreground">{m.incidents.selectHint}</p>
                  <Button type="submit" variant="secondary" size="sm">
                    {m.incidents.groupSelected}
                  </Button>
                </form>
              </div>
            ) : null}

            {/* Wide screens: a resource table; the whole row opens the request. */}
            <table className="hidden w-full text-left md:table">
              <caption className="sr-only">{m.requests.title}</caption>
              <thead className="border-y border-line bg-muted text-[13px] text-muted-foreground">
                <tr>
                  {grouping ? (
                    <th scope="col" className="w-12 py-2 pl-5 font-medium">
                      <span className="sr-only">{m.incidents.groupSelected}</span>
                    </th>
                  ) : null}
                  <th scope="col" className="px-3 py-2 font-medium first:pl-5">
                    {m.requests.request}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {m.requests.priority}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {m.requests.status}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {m.requests.assignee}
                  </th>
                  <th scope="col" className="py-2 pr-5 pl-3 text-right font-medium">
                    {m.requests.age}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className="relative align-top transition-colors duration-150 ease-out hover:bg-muted"
                  >
                    {grouping ? (
                      <td className="relative z-10 w-12 py-3 pl-5">
                        <input
                          type="checkbox"
                          name="ticket"
                          value={r.id}
                          form="group-incident"
                          aria-label={m.incidents.selectReport(r.reference)}
                          className="mt-1 size-6"
                        />
                      </td>
                    ) : null}
                    <th scope="row" className="px-3 py-3 font-normal first:pl-5">
                      <div className="flex min-w-0 items-start gap-3">
                        <CategoryIcon category={categoryKey(r)} />
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-baseline gap-x-2">
                            <span className="text-[15px] font-semibold">{r.categoryLabel}</span>
                            <Link href={`${base}/${r.id}`} className={`${rowLink} text-[13px]`}>
                              {r.reference}
                            </Link>
                          </p>
                          <Place r={r} />
                          <p className="mt-1 line-clamp-2 max-w-2xl break-words">{r.description}</p>
                        </div>
                      </div>
                    </th>
                    <td className="px-3 py-3">
                      <PriorityBadge priority={r.priority} />
                    </td>
                    <td className="px-3 py-3">
                      <TicketStatusBadge status={r.status} />
                    </td>
                    <td className="px-3 py-3 text-[13px]">
                      <Assignee name={r.assigneeName} />
                    </td>
                    <td className="py-3 pr-5 pl-3 text-right text-[13px] whitespace-nowrap">
                      <Age r={r} tz={tz} />
                      <div className="mt-1 flex justify-end">
                        <Photos count={photos[r.id] ?? 0} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Narrow screens: the same rows, stacked; still one click target each. */}
            <ul className="divide-y divide-line border-t border-line md:hidden">
              {rows.map((r) => (
                <li
                  key={r.id}
                  className="relative flex gap-3 px-4 py-3 transition-colors duration-150 ease-out hover:bg-muted"
                >
                  {grouping ? (
                    <input
                      type="checkbox"
                      name="ticket"
                      value={r.id}
                      form="group-incident"
                      aria-label={m.incidents.selectReport(r.reference)}
                      className="relative z-10 mt-2 size-6 shrink-0"
                    />
                  ) : null}
                  <CategoryIcon category={categoryKey(r)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0">
                        <span className="text-[15px] font-semibold">{r.categoryLabel}</span>{" "}
                        <Link href={`${base}/${r.id}`} className={`${rowLink} text-[13px]`}>
                          {r.reference}
                        </Link>
                      </p>
                      <span className="shrink-0 text-[13px] text-muted-foreground">
                        <Age r={r} tz={tz} />
                      </span>
                    </div>
                    <Place r={r} />
                    <p className="mt-1 line-clamp-2 break-words">{r.description}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                      <PriorityBadge priority={r.priority} />
                      <TicketStatusBadge status={r.status} />
                      <Assignee name={r.assigneeName} />
                      <Photos count={photos[r.id] ?? 0} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <nav
              aria-label="Pagination"
              className="flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-line bg-muted px-4 py-2.5 text-[13px] sm:px-5"
            >
              {filters.page > 1 ? (
                <Link
                  href={href(base, filters, { page: filters.page - 1 })}
                  className={linkClass}
                  rel="prev"
                >
                  ← {m.requests.previous}
                </Link>
              ) : (
                <span />
              )}
              <span aria-hidden="true" className="text-muted-foreground">
                {m.requests.results(offset + 1, offset + rows.length)}
              </span>
              {hasNext && rows.length === PAGE_SIZE ? (
                <Link
                  href={href(base, filters, { page: filters.page + 1 })}
                  className={linkClass}
                  rel="next"
                >
                  {m.requests.next} →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          </section>
        )}
      </div>
    </div>
  );
}

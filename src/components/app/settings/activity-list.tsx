"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import type { ActivityItem } from "@/lib/billing/activity-copy";
import { formatDateTime, monthLabel } from "@/lib/billing/format";
import { btnSecondary } from "@/components/app/settings/ui";

const COLLAPSED = 5;

function Change({ item }: { item: ActivityItem }) {
  if (item.display === "set") {
    return (
      <span className="font-display text-base font-bold tabular-nums">
        <span aria-hidden="true">→ </span>
        <span className="sr-only">balance set to </span>
        {item.balanceAfter.toLocaleString("en-US")}
      </span>
    );
  }
  const amount = Math.abs(item.delta).toLocaleString("en-US");
  return item.delta > 0 ? (
    <span className="font-display text-base font-bold tabular-nums">+{amount}</span>
  ) : (
    <span className="font-display text-base font-bold tabular-nums text-muted-foreground">
      <span aria-hidden="true">−</span>
      <span className="sr-only">minus </span>
      {amount}
    </span>
  );
}

function Row({ item }: { item: ActivityItem }) {
  const { prefix, book, suffix } = item.title;
  return (
    <li className="flex items-start justify-between gap-4 px-5 py-3.5 sm:px-6">
      <div className="min-w-0">
        <p className="line-clamp-1 text-sm font-medium">
          {prefix}
          {book ? (
            item.bookId ? (
              <Link
                href={`/books/${item.bookId}`}
                className="underline decoration-border underline-offset-4 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                “{book}”
              </Link>
            ) : (
              <>“{book}”</>
            )
          ) : null}
          {suffix}
        </p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          {item.detail} ·{" "}
          <time dateTime={item.at} title={formatDateTime(item.at) ?? undefined}>
            {item.relative}
          </time>
        </p>
      </div>
      <div className="shrink-0 text-right">
        <Change item={item} />
        <p className="hidden text-xs text-muted-foreground tabular-nums sm:block">
          {item.balanceAfter.toLocaleString("en-US")} left
        </p>
      </div>
    </li>
  );
}

/** The credit history: the latest five, or everything grouped by month. */
export function ActivityList({ items, limit }: { items: ActivityItem[]; limit: number }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, COLLAPSED);

  return (
    <>
      <ol className="divide-y divide-border" aria-label="Credit activity">
        {expanded
          ? shown.map((item, index) => {
              const month = monthLabel(item.at);
              const header = index === 0 || monthLabel(shown[index - 1].at) !== month;
              return (
                <Fragment key={item.id}>
                  {header ? (
                    <li className="bg-surface px-5 py-2 text-[13px] font-semibold text-muted-foreground sm:px-6">{month}</li>
                  ) : null}
                  <Row item={item} />
                </Fragment>
              );
            })
          : shown.map((item) => <Row key={item.id} item={item} />)}
      </ol>
      {items.length > COLLAPSED ? (
        <div className="flex flex-col gap-3 border-t border-border bg-surface px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="text-[13px] text-muted-foreground">
            {expanded && items.length >= limit ? `Showing your last ${limit} events.` : null}
          </p>
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            aria-expanded={expanded}
            className={`${btnSecondary} w-full sm:w-auto`}
          >
            {expanded ? "Show less" : "Show all activity"}
          </button>
        </div>
      ) : null}
    </>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRightIcon } from "./icons";

export interface Breadcrumb {
  label: string;
  /** Missing for the current page (the last crumb) */
  href?: string;
}

/**
 * Page title in the design's heading style, with an optional one-line
 * description, breadcrumb trail above it and buttons on the right.
 */
export function PageHeader({
  title,
  description,
  breadcrumbs,
  actions,
}: {
  title: string;
  description?: string;
  breadcrumbs?: Breadcrumb[];
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
        <h1 className="font-heading text-ink desktop:text-[38px] m-0 text-[30px] leading-[1.15] font-semibold wrap-break-word">
          {title}
        </h1>
        {description && (
          <p className="text-sub m-0 text-[15px]">{description}</p>
        )}
      </div>
      {actions}
    </header>
  );
}

function Breadcrumbs({ items }: { items: Breadcrumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="text-sub m-0 flex list-none flex-wrap items-center gap-1.5 p-0 text-[13px]">
        {items.map((item, index) => (
          <li
            key={item.href ?? item.label}
            className="flex items-center gap-1.5"
          >
            {index > 0 && <ChevronRightIcon size={12} />}
            {item.href ? (
              // The invisible ::after makes the small link a 44px tap target
              <Link
                href={item.href}
                className="focus-ring hover:text-ink text-sub relative rounded no-underline after:absolute after:-inset-x-1 after:-inset-y-3.5 after:content-['']"
              >
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-ink">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

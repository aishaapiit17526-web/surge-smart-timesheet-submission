import Link from "next/link";

export interface TabLink {
  id: string;
  label: string;
  href: string;
  /** A small number after the label, e.g. how many are in that tab */
  count?: number | null;
}

/**
 * A row of tabs that are links (docs/design/f5-f6-connectors 1 and 3).
 * Each tab is its own address, so a refreshed or shared page opens on the
 * same tab. The open tab is marked with aria-current.
 */
export function TabLinks({
  label,
  tabs,
  current,
}: {
  /** What the tabs are for, read out by screen readers */
  label: string;
  tabs: readonly TabLink[];
  /** id of the open tab */
  current: string;
}) {
  return (
    <nav
      aria-label={label}
      // Wraps onto a second row on a narrow screen rather than scrolling
      className="bg-chip flex max-w-full flex-wrap gap-1 self-start rounded-[14px] p-1"
    >
      {tabs.map((tab) => {
        const selected = tab.id === current;
        return (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={selected ? "page" : undefined}
            className={`focus-ring desktop:px-[18px] inline-flex h-10 flex-none items-center gap-1.5 rounded-[10px] px-3.5 text-sm no-underline transition-colors motion-reduce:transition-none ${
              selected
                ? "bg-nav-active-bg text-nav-active-text shadow-nav-active font-medium"
                : "text-body hover:bg-nav-hover"
            }`}
          >
            {tab.label}
            {tab.count != null && (
              <span
                className={`text-xs tabular-nums ${selected ? "text-nav-active-text" : "text-sub"}`}
              >
                {tab.count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

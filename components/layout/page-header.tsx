/** Page title and a one-line description, in the design's heading style. */
export function PageHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header className="flex flex-col gap-2">
      <h1 className="font-heading text-ink desktop:text-[38px] m-0 text-[30px] leading-[1.15] font-semibold">
        {title}
      </h1>
      <p className="text-sub m-0 text-[15px]">{description}</p>
    </header>
  );
}

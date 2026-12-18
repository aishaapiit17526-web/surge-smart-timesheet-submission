import { getInitials } from "@/lib/initials";

/*
 * Round initials chips from docs/design/f3-f4-project-teams. Decorative: the
 * person's name is always written next to them.
 */

const SIZES = {
  28: "size-7",
  30: "size-[30px]",
  32: "size-8",
  34: "size-[34px]",
} as const;

export type AvatarSize = keyof typeof SIZES;

const CHIP =
  "bg-chip text-body flex flex-none items-center justify-center rounded-full text-xs font-medium";

export function Avatar({
  name,
  size = 34,
}: {
  name: string;
  size?: AvatarSize;
}) {
  return (
    <span aria-hidden="true" className={`${CHIP} ${SIZES[size]}`}>
      {getInitials(name)}
    </span>
  );
}

/**
 * Overlapping avatars, each with a ring in the page colour. Shows up to
 * `max`, then "+n" for the rest.
 */
export function AvatarStack({
  people,
  size = 30,
  max = 5,
}: {
  people: { id: string; name: string }[];
  size?: AvatarSize;
  max?: number;
}) {
  const shown = people.slice(0, max);
  const hidden = people.length - shown.length;

  return (
    <span aria-hidden="true" className="flex items-center">
      {shown.map((person, index) => (
        <span
          key={person.id}
          className={`border-avatar-ring flex rounded-full border-2 ${index > 0 ? "-ml-2" : ""}`}
        >
          <Avatar name={person.name} size={size} />
        </span>
      ))}
      {hidden > 0 && (
        <span className="border-avatar-ring -ml-2 flex rounded-full border-2">
          <span className={`${CHIP} ${SIZES[size]}`}>+{hidden}</span>
        </span>
      )}
    </span>
  );
}

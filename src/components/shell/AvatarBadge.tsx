"use client";

const COLOR_MAP: Record<string, string> = {
  violet: "bg-[rgba(123,91,255,0.14)] border-[rgba(123,91,255,0.28)] text-[#9c84ff]",
  blue: "bg-[rgba(122,162,247,0.14)] border-[rgba(122,162,247,0.28)] text-[#9bb9f9]",
  emerald: "bg-[rgba(63,179,127,0.14)] border-[rgba(63,179,127,0.28)] text-[#6fc69f]",
  amber: "bg-[rgba(227,179,65,0.14)] border-[rgba(227,179,65,0.28)] text-[#eac671]",
  rose: "bg-[rgba(229,85,155,0.14)] border-[rgba(229,85,155,0.28)] text-[#ec80b4]",
};

export function AvatarBadge({
  initials,
  color = "violet",
  size = "sm",
}: {
  initials: string;
  color?: string;
  size?: "sm" | "md";
}) {
  const palette = COLOR_MAP[color] ?? COLOR_MAP.violet;
  const dims = size === "md" ? "size-[26px] text-[10px]" : "size-[22px] text-[9px]";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-medium leading-none ${palette} ${dims}`}
    >
      {initials.slice(0, 2).toUpperCase()}
    </span>
  );
}

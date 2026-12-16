"use client";

export type BadgeTone = "neutral" | "violet" | "emerald" | "amber" | "crimson";

const TONE_MAP: Record<BadgeTone, string> = {
  neutral: "bg-[#232323] border-[#2e2e2e] text-[#dadada]",
  violet: "bg-[rgba(123,91,255,0.14)] border-[rgba(123,91,255,0.32)] text-[#b6a4ff]",
  emerald: "bg-[rgba(63,179,127,0.12)] border-[rgba(63,179,127,0.28)] text-[#6fc69f]",
  amber: "bg-[#2a2316] border-[#3a301c] text-[#e3b341]",
  crimson: "bg-[#2a1720] border-[#421f2f] text-[#f07178]",
};

export function StatusBadge({
  label,
  tone = "neutral",
  uppercase = false,
}: {
  label: string;
  tone?: BadgeTone;
  uppercase?: boolean;
}) {
  return (
    <span
      className={`inline-flex h-[18px] shrink-0 items-center rounded-[5px] border px-[6px] text-[10px] font-medium leading-none shadow-[0_0_2.3px_rgba(0,0,0,0.5)] ${
        TONE_MAP[tone]
      } ${uppercase ? "uppercase tracking-[0.02em]" : ""}`}
    >
      {label}
    </span>
  );
}

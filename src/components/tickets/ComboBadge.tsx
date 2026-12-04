import { cn } from "@/lib/utils";

/** Selo "COMBO" (checkout, vitrine, carteira e scanner). */
export function ComboBadge({ className }: { className?: string }) {
  return (
    <span
      data-testid="combo-badge"
      className={cn(
        "inline-flex shrink-0 items-center rounded-md bg-gradient-to-r from-primary to-accent px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-primary-foreground",
        className,
      )}
    >
      Combo
    </span>
  );
}

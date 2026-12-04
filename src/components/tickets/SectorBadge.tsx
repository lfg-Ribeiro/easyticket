import { Tag } from "lucide-react";
import { cn } from "@/lib/utils";
import { sectorBadgeLabel } from "@/lib/sectors";

/** Selo do setor do ingresso (Pista, VIP…). Não aparece no setor padrão "Geral". */
export function SectorBadge({ sector, size = "sm", className }: { sector?: string | null; size?: "sm" | "md"; className?: string }) {
  const label = sectorBadgeLabel(sector);
  if (!label) return null;
  return (
    <span
      data-testid="sector-badge"
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full bg-accent font-bold text-accent-foreground",
        size === "sm" ? "px-2 py-0.5 text-[10px]" : "px-3 py-1 text-xs",
        className,
      )}
    >
      <Tag className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}

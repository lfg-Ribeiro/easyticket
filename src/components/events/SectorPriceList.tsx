import { useId } from "react";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/lib/purchase";
import type { SectorOffer } from "@/lib/sectors";

interface SectorPriceListProps {
  sectors: SectorOffer[];
  showRemaining?: boolean;
  className?: string;
}

/** Vitrine dos setores na página do evento: lote atual, preço e "Esgotado" de cada setor. */
export function SectorPriceList({ sectors, showRemaining, className }: SectorPriceListProps) {
  const titleId = useId();
  if (sectors.length === 0) return null;
  return (
    <section className={cn("space-y-2", className)} aria-labelledby={titleId}>
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        Setores
      </h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {sectors.map((s) => (
          <li
            key={s.sector}
            data-testid={`sector-offer-${s.sector}`}
            className={cn(
              "flex items-center justify-between gap-3 rounded-xl border border-border p-3",
              s.soldOut ? "opacity-60" : "bg-primary/5",
            )}
          >
            <div className="min-w-0">
              <p className="font-semibold text-foreground break-words">{s.sector}</p>
              <p className="text-xs text-muted-foreground break-words">
                {s.soldOut
                  ? "Todos os lotes vendidos"
                  : `${s.batchName ?? "Lote"}${showRemaining ? ` · Restam ${s.available}` : ""}`}
              </p>
            </div>
            <span className={cn("shrink-0 text-sm font-bold", s.soldOut ? "text-muted-foreground" : "text-primary")}>
              {s.soldOut ? "Esgotado" : formatBRL(s.price)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

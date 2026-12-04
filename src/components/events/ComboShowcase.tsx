import { useId } from "react";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/lib/purchase";
import { comboIncludesLabel, type ComboOffer } from "@/lib/combos";
import { ComboBadge } from "@/components/tickets/ComboBadge";

interface ComboShowcaseProps {
  combos: ComboOffer[];
  showRemaining?: boolean;
  className?: string;
}

/** Vitrine dos combos promocionais na página do evento (a compra é feita no checkout). */
export function ComboShowcase({ combos, showRemaining, className }: ComboShowcaseProps) {
  const titleId = useId();
  if (combos.length === 0) return null;
  return (
    <section className={cn("space-y-2", className)} aria-labelledby={titleId}>
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        Combos promocionais
      </h2>
      <ul className="grid gap-2">
        {combos.map((c) => (
          <li
            key={c.id}
            data-testid={`combo-offer-${c.id}`}
            className={cn(
              "rounded-xl border-2 p-3",
              c.soldOut ? "border-border opacity-60" : "border-primary/40 bg-primary/5",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <ComboBadge />
                  <p className="font-semibold text-foreground break-words">{c.title}</p>
                </div>
                {c.description && <p className="text-xs text-muted-foreground break-words">{c.description}</p>}
                <p className="text-xs text-foreground/80 break-words">Inclui: {comboIncludesLabel(c)}</p>
                {showRemaining && !c.soldOut && (
                  <p className="text-xs text-muted-foreground">
                    Restam {c.available} unidade{c.available !== 1 ? "s" : ""}
                  </p>
                )}
              </div>
              <span className={cn("shrink-0 text-sm font-bold", c.soldOut ? "text-muted-foreground" : "text-primary")}>
                {c.soldOut ? "Esgotado" : formatBRL(c.price)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

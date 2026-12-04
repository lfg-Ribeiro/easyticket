import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/** Bloco destacado com as instruções de uso no parceiro (combo sem ingresso automático). */
export function PartnerInstructions({
  comboTitle,
  instructions,
  className,
}: {
  comboTitle?: string;
  instructions?: string | null;
  className?: string;
}) {
  if (!instructions) return null;
  return (
    <div
      data-testid="partner-instructions"
      className={cn("flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100", className)}
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 text-xs leading-relaxed">
        <p className="font-bold">{comboTitle ? `${comboTitle} — no parceiro` : "Uso no parceiro"}</p>
        <p className="break-words whitespace-pre-line">{instructions}</p>
      </div>
    </div>
  );
}

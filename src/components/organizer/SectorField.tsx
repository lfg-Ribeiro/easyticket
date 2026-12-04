import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { DEFAULT_SECTOR, SECTOR_NAME_MAX, SECTOR_SUGGESTIONS, normalizeSectorName } from "@/lib/sectors";

interface SectorFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

/**
 * "Setor / Categoria" do lote, com atalhos (Pista, VIP, Camarote, Backstage).
 * Vazio = "Geral" (evento sem setores, como antes).
 *
 * O texto digitado só é aplicado ao sair do campo (ou com Enter): os lotes são agrupados por
 * setor, e reagrupar a cada letra tiraria o foco do campo.
 */
export function SectorField({ id, value, onChange, className }: SectorFieldProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onChange(draft);
  };
  const current = normalizeSectorName(draft).toLowerCase();
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        Setor / Categoria
      </Label>
      <Input
        id={id}
        value={value}
        maxLength={SECTOR_NAME_MAX}
        placeholder={DEFAULT_SECTOR}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
        className="h-9"
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sugestões de setor">
        {SECTOR_SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setDraft(s);
              onChange(s);
            }}
            aria-pressed={current === s.toLowerCase()}
            className={cn(
              "rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
              current === s.toLowerCase()
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground",
            )}
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/lib/purchase";
import { maxForSector, type CartSummary, type SectorOffer, type SectorQuantities } from "@/lib/sectors";
import type { SectorCart } from "@/hooks/useSectorCart";

interface SectorTicketSelectorProps {
  cart: SectorCart;
  showRemaining?: boolean;
  /** "touch" = botões de 44px (drawer no celular); "compact" = painel do desktop. */
  size?: "touch" | "compact";
  /** Trava a escolha (ex.: PIX já gerado para este carrinho). */
  locked?: boolean;
}

const remainingLabel = (offer: SectorOffer, showRemaining?: boolean) =>
  showRemaining ? `Restam ${offer.available} ingresso${offer.available !== 1 ? "s" : ""}` : "Disponível";

function Stepper({
  label,
  value,
  canDecrease,
  canIncrease,
  onChange,
  size,
}: {
  label: string;
  value: number;
  canDecrease: boolean;
  canIncrease: boolean;
  onChange: (delta: number) => void;
  size: "touch" | "compact";
}) {
  const button = cn(
    "rounded-full border border-border flex items-center justify-center hover:bg-secondary disabled:opacity-50 transition-colors",
    size === "touch" ? "h-11 w-11 min-h-[44px] min-w-[44px]" : "h-9 w-9",
  );
  return (
    <div className={cn("flex items-center", size === "touch" ? "gap-4" : "gap-3")}>
      <button type="button" aria-label={`Diminuir ${label}`} onClick={() => onChange(-1)} disabled={!canDecrease} className={button}>
        <Minus className="h-4 w-4" />
      </button>
      <span className="text-lg font-bold min-w-[1.5rem] text-center" aria-live="polite">
        {value}
      </span>
      <button type="button" aria-label={`Aumentar ${label}`} onClick={() => onChange(1)} disabled={!canIncrease} className={button}>
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * Escolha de ingressos do checkout.
 * - Só o setor "Geral" (eventos antigos): lote ativo + "Quantidade", exatamente como antes.
 * - Vários setores: um card por setor (nome, lote atual, preço, disponibilidade/esgotado, − / +).
 */
export function SectorTicketSelector({ cart, showRemaining, size = "compact", locked = false }: SectorTicketSelectorProps) {
  const { offers, single, quantities, change } = cart;

  if (single) {
    const offer = offers[0];
    const qty = quantities[offer?.sector] ?? 0;
    return (
      <>
        {offer?.batchName && (
          <div className="p-3 rounded-xl bg-primary/10 border border-primary/20">
            <p className="text-sm font-semibold text-primary">
              {offer.batchName} — {offer.soldOut ? "Esgotado" : remainingLabel(offer, showRemaining)}
            </p>
          </div>
        )}
        <div className="flex items-center justify-between py-3 border-b border-border">
          <span className="font-medium text-foreground">Quantidade</span>
          <Stepper
            label="quantidade"
            value={qty}
            size={size}
            canDecrease={!locked && qty > 1}
            canIncrease={!locked && !!offer && qty < maxForSector(offer, quantities)}
            onChange={(delta) => offer && change(offer.sector, delta)}
          />
        </div>
      </>
    );
  }

  return (
    <fieldset className="space-y-2" data-testid="sector-selector">
      <legend className="font-semibold text-foreground mb-2">Ingressos</legend>
      {offers.map((offer) => {
        const qty = quantities[offer.sector] ?? 0;
        return (
          <div
            key={offer.sector}
            data-testid={`sector-${offer.sector}`}
            className={cn(
              "flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors",
              qty > 0 ? "border-primary bg-primary/5" : "border-border",
              offer.soldOut && "opacity-60",
            )}
          >
            <div className="min-w-0">
              <p className="font-semibold text-foreground break-words">{offer.sector}</p>
              <p className="text-xs text-muted-foreground break-words">
                {offer.soldOut ? "Esgotado" : `${offer.batchName ?? "Lote"} · ${remainingLabel(offer, showRemaining)}`}
              </p>
              {!offer.soldOut && <p className="text-sm font-bold text-primary mt-0.5">{formatBRL(offer.price)}</p>}
            </div>
            {offer.soldOut ? (
              <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">Esgotado</span>
            ) : (
              <Stepper
                label={offer.sector}
                value={qty}
                size={size}
                canDecrease={!locked && qty > 0}
                canIncrease={!locked && qty < maxForSector(offer, quantities)}
                onChange={(delta) => change(offer.sector, delta)}
              />
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

/** Resumo de valores: linha por setor (quando há setores), subtotal, taxa de serviço e total. */
export function CheckoutSummary({ cart, single, feeAbsorbed }: { cart: CartSummary; single: boolean; feeAbsorbed?: boolean }) {
  return (
    <div className="space-y-2 pt-3 border-t border-border" data-testid="checkout-summary">
      {!single &&
        cart.lines.map((line) => (
          <div key={line.sector} className="flex justify-between gap-3 text-sm">
            <span className="text-muted-foreground min-w-0 break-words">
              {line.quantity}x {line.sector}
              {line.batchName ? ` · ${line.batchName}` : ""}
            </span>
            <span className="shrink-0">{formatBRL(line.lineTotal)}</span>
          </div>
        ))}
      <div className="flex justify-between text-sm">
        <span className="text-muted-foreground">Subtotal ({cart.quantity}x)</span>
        <span>{formatBRL(cart.subtotal)}</span>
      </div>
      <div className="flex justify-between text-sm">
        <span className="text-muted-foreground">{feeAbsorbed ? "Taxa de serviço" : "Taxa de serviço (5%)"}</span>
        <span>{feeAbsorbed ? "Grátis" : formatBRL(cart.serviceFee)}</span>
      </div>
      <div className="flex justify-between pt-2 border-t border-border">
        <span className="font-semibold">Total</span>
        <span className="text-xl font-bold text-primary">{formatBRL(cart.total)}</span>
      </div>
    </div>
  );
}

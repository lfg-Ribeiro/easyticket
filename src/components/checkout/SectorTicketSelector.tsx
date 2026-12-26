import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/lib/purchase";
import { serviceFeeLabel } from "@/lib/financials";
import { maxForCombo, maxForSector, type CartSummary, type SectorOffer } from "@/lib/sectors";
import { comboIncludesLabel, comboLabel, type ComboOffer } from "@/lib/combos";
import { ComboBadge } from "@/components/tickets/ComboBadge";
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
      <button
        type="button"
        aria-label={`Diminuir ${label}`}
        onClick={() => onChange(-1)}
        disabled={!canDecrease}
        className={button}
      >
        <Minus className="h-4 w-4" />
      </button>
      <span className="text-lg font-bold min-w-[1.5rem] text-center" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        aria-label={`Aumentar ${label}`}
        onClick={() => onChange(1)}
        disabled={!canIncrease}
        className={button}
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * Escolha de ingressos do checkout.
 * - Só o setor "Geral" (eventos antigos): lote ativo + "Quantidade", exatamente como antes.
 * - Vários setores: um card por setor (nome, lote atual, preço, disponibilidade/esgotado, − / +).
 * - Combos promocionais (Etapa 7.2) em destaque no topo, com selo COMBO; podem ser comprados
 *   sozinhos ou junto com setores avulsos no mesmo carrinho.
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

  const { combos } = cart;
  // Evento só com combos (sem lotes cadastrados): não mostra um setor "Geral" vazio
  const visibleOffers = combos.length > 0 ? offers.filter((o) => o.batchId || !o.soldOut) : offers;

  return (
    <div className="space-y-4">
      {combos.length > 0 && (
        <fieldset className="space-y-2" data-testid="combo-selector">
          <legend className="font-semibold text-foreground mb-2">Combos promocionais</legend>
          {combos.map((combo) => (
            <ComboCard
              key={combo.id}
              combo={combo}
              qty={quantities[combo.key] ?? 0}
              size={size}
              showRemaining={showRemaining}
              canIncrease={!locked && (quantities[combo.key] ?? 0) < maxForCombo(combo, quantities)}
              canDecrease={!locked && (quantities[combo.key] ?? 0) > 0}
              onChange={(delta) => change(combo.key, delta)}
            />
          ))}
        </fieldset>
      )}
      {visibleOffers.length > 0 && (
        <fieldset className="space-y-2" data-testid="sector-selector">
          <legend className="font-semibold text-foreground mb-2">{combos.length > 0 ? "Ingressos avulsos" : "Ingressos"}</legend>
          {visibleOffers.map((offer) => {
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
                  <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
                    Esgotado
                  </span>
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
      )}
    </div>
  );
}

/** Card de combo no checkout: selo COMBO, o que inclui, preço, disponibilidade e − / +. */
function ComboCard({
  combo,
  qty,
  size,
  showRemaining,
  canIncrease,
  canDecrease,
  onChange,
}: {
  combo: ComboOffer;
  qty: number;
  size: "touch" | "compact";
  showRemaining?: boolean;
  canIncrease: boolean;
  canDecrease: boolean;
  onChange: (delta: number) => void;
}) {
  return (
    <div
      data-testid={`combo-${combo.id}`}
      className={cn(
        "rounded-xl border-2 p-3 transition-colors",
        qty > 0 ? "border-primary bg-primary/10" : "border-primary/40 bg-primary/5",
        combo.soldOut && "opacity-60",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ComboBadge />
            <p className="font-semibold text-foreground break-words">{combo.title}</p>
          </div>
          {combo.description && <p className="text-xs text-muted-foreground break-words">{combo.description}</p>}
          <p className="text-xs text-foreground/80 break-words">Inclui: {comboIncludesLabel(combo)}</p>
          {combo.partnerInstructions && (
            <p className="text-xs text-muted-foreground break-words line-clamp-2">No parceiro: {combo.partnerInstructions}</p>
          )}
          {!combo.soldOut && (
            <p className="text-sm font-bold text-primary">
              {formatBRL(combo.price)}
              {showRemaining && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  Restam {combo.available} unidade
                  {combo.available !== 1 ? "s" : ""}
                </span>
              )}
            </p>
          )}
        </div>
        {combo.soldOut ? (
          <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">Esgotado</span>
        ) : (
          <Stepper
            label={`combo ${combo.title}`}
            value={qty}
            size={size}
            canDecrease={canDecrease}
            canIncrease={canIncrease}
            onChange={onChange}
          />
        )}
      </div>
    </div>
  );
}

/** Resumo de valores: linha por setor (quando há setores), subtotal, taxa de serviço e total. */
export function CheckoutSummary({ cart, single, feeAbsorbed }: { cart: CartSummary; single: boolean; feeAbsorbed?: boolean }) {
  return (
    <div className="space-y-2 pt-3 border-t border-border" data-testid="checkout-summary">
      {!single &&
        cart.lines.map((line) => (
          <div key={line.kind === "combo" ? `combo-${line.comboId}` : line.sector} className="flex justify-between gap-3 text-sm">
            <span className="text-muted-foreground min-w-0 break-words">
              {line.kind === "combo" ? (
                <>
                  {line.quantity}x {comboLabel(line.comboTitle)}
                </>
              ) : (
                <>
                  {line.quantity}x {line.sector}
                  {line.batchName ? ` · ${line.batchName}` : ""}
                </>
              )}
            </span>
            <span className="shrink-0">{formatBRL(line.lineTotal)}</span>
          </div>
        ))}
      <div className="flex justify-between text-sm">
        <span className="text-muted-foreground">Subtotal ({cart.quantity}x)</span>
        <span>{formatBRL(cart.subtotal)}</span>
      </div>
      <div className="flex justify-between text-sm">
        <span className="text-muted-foreground">{serviceFeeLabel({ subtotal: cart.subtotal, feeAbsorbed })}</span>
        <span>{feeAbsorbed ? "Grátis" : formatBRL(cart.serviceFee)}</span>
      </div>
      <div className="flex justify-between pt-2 border-t border-border">
        <span className="font-semibold">Total</span>
        <span className="text-xl font-bold text-primary">{formatBRL(cart.total)}</span>
      </div>
    </div>
  );
}

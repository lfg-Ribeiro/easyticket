import { useCallback, useMemo, useState } from "react";
import type { Event } from "@/types/event";
import {
  changeSectorQuantity,
  computeCart,
  initialQuantities,
  isSingleGeneralSector,
  offersFromEvent,
  type SectorQuantities,
} from "@/lib/sectors";

/**
 * Carrinho do checkout: quantidade por setor (ex.: 2x Pista + 1x VIP), subtotal, taxa e total.
 * Com um único setor "Geral" a quantidade começa em 1 e não desce de 1 (comportamento antigo).
 */
export function useSectorCart(event: Event) {
  const offers = useMemo(() => offersFromEvent(event), [event]);
  const single = isSingleGeneralSector(offers);
  const [quantities, setQuantities] = useState<SectorQuantities>(() => initialQuantities(offers));

  const change = useCallback(
    (sector: string, delta: number) =>
      setQuantities((prev) => changeSectorQuantity(offers, prev, sector, delta, { min: single ? 1 : 0 })),
    [offers, single],
  );
  const reset = useCallback(() => setQuantities(initialQuantities(offers)), [offers]);
  const cart = useMemo(() => computeCart(offers, quantities, !!event.feeAbsorbed), [offers, quantities, event.feeAbsorbed]);

  return { offers, single, quantities, change, reset, cart };
}

export type SectorCart = ReturnType<typeof useSectorCart>;

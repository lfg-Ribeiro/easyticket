import { useCallback, useMemo, useState } from "react";
import type { Event } from "@/types/event";
import {
  changeComboQuantity,
  changeSectorQuantity,
  computeCart,
  initialQuantities,
  isSingleGeneralSector,
  offersFromEvent,
  type SectorQuantities,
} from "@/lib/sectors";
import { combosFromEvent, isComboKey } from "@/lib/combos";

/**
 * Carrinho do checkout: quantidade por setor (ex.: 2x Pista + 1x VIP) e por combo promocional,
 * subtotal, taxa e total. Com um único setor "Geral" e sem combos a quantidade começa em 1 e
 * não desce de 1 (comportamento antigo).
 */
export function useSectorCart(event: Event) {
  const offers = useMemo(() => offersFromEvent(event), [event]);
  const combos = useMemo(() => combosFromEvent(event), [event]);
  const single = isSingleGeneralSector(offers) && combos.length === 0;
  const [quantities, setQuantities] = useState<SectorQuantities>(() => initialQuantities(offers, combos));

  /** key = nome do setor ou "combo:<id>" */
  const change = useCallback(
    (key: string, delta: number) =>
      setQuantities((prev) =>
        isComboKey(key)
          ? changeComboQuantity(combos, prev, key, delta)
          : changeSectorQuantity(offers, prev, key, delta, { min: single ? 1 : 0 }),
      ),
    [offers, combos, single],
  );
  const reset = useCallback(() => setQuantities(initialQuantities(offers, combos)), [offers, combos]);
  const cart = useMemo(
    () => computeCart(offers, quantities, !!event.feeAbsorbed, combos),
    [offers, quantities, event.feeAbsorbed, combos],
  );

  return { offers, combos, single, quantities, change, reset, cart };
}

export type SectorCart = ReturnType<typeof useSectorCart>;

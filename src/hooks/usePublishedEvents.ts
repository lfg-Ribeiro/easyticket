import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Event } from "@/types/event";
import { groupSectorOffers, isSingleGeneralSector, startingPrice } from "@/lib/sectors";
import { EVENT_FALLBACK_COVER } from "@/lib/seo";

/**
 * Eventos publicados, não excluídos e de hoje em diante (vitrine da Home e de /eventos).
 * "A partir de": menor preço entre os lotes à venda de cada setor (Pista, VIP…); tudo esgotado:
 * o menor preço cadastrado.
 */
export function usePublishedEvents() {
  const [events, setEvents] = useState<Event[]>([]);
  const [categories, setCategories] = useState<string[]>(["Todos"]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const fetchEvents = async () => {
      setLoading(true);
      const { data } = await supabase
        .from("events")
        .select(
          `
          id,
          slug,
          title,
          description,
          event_date,
          event_time,
          location,
          venue,
          cover_image_url,
          category,
          fee_absorbed,
          show_remaining_tickets,
          ticket_batches (name, price, available_quantity, status, is_active, sort_order, sector_name)
        `,
        )
        .eq("published", true)
        .is("deleted_at", null)
        .gte("event_date", new Date().toISOString().split("T")[0])
        .order("event_date", { ascending: true });

      if (!active) return;
      if (data) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mapped: Event[] = data.map((e: any) => {
          const batches = e.ticket_batches || [];
          const sectors = groupSectorOffers(batches);
          const onSale = sectors.filter((s) => !s.soldOut);
          const activeBatch = isSingleGeneralSector(sectors) ? onSale[0] : undefined;
          const fromPrice = startingPrice(sectors);
          const activePrice =
            fromPrice ?? (batches.length > 0 ? Math.min(...batches.map((b: { price: number | string }) => Number(b.price))) : 0);
          const totalAvailable = onSale.reduce((sum, s) => sum + s.available, 0);

          return {
            id: e.id,
            slug: e.slug ?? null,
            title: e.title,
            description: e.description || "",
            date: e.event_date,
            time: e.event_time,
            location: e.location,
            venue: e.venue,
            image: e.cover_image_url || EVENT_FALLBACK_COVER,
            price: activePrice,
            category: e.category,
            availableTickets: totalAvailable,
            organizer: "",
            activeBatchName: activeBatch?.batchName,
            sectors,
            showRemainingTickets: !!e.show_remaining_tickets,
          };
        });
        setEvents(mapped);
        // Categorias montadas a partir dos eventos do banco
        setCategories(["Todos", ...Array.from(new Set(mapped.map((e) => e.category).filter(Boolean)))]);
      }
      setLoading(false);
    };

    fetchEvents();
    return () => {
      active = false;
    };
  }, []);

  return { events, categories, loading };
}

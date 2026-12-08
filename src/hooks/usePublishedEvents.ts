import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Event } from "@/types/event";
import { groupSectorOffers, isSingleGeneralSector, startingPrice } from "@/lib/sectors";
import { EVENT_FALLBACK_COVER } from "@/lib/seo";
import { queryKeys } from "@/lib/queryClient";

export interface PublishedEventsData {
  events: Event[];
  categories: string[];
}

const NO_EVENTS: Event[] = [];
const ALL_CATEGORIES = ["Todos"];

/**
 * Eventos publicados, não excluídos e de hoje em diante (vitrine da Home e de /eventos).
 * "A partir de": menor preço entre os lotes à venda de cada setor (Pista, VIP…); tudo esgotado:
 * o menor preço cadastrado.
 */
export async function fetchPublishedEvents(): Promise<PublishedEventsData> {
  const { data, error } = await supabase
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

  // Erro não vira "vitrine vazia" no cache: a consulta falha e é refeita na próxima visita
  if (error) throw error;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapped: Event[] = (data ?? []).map((e: any) => {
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

  return {
    events: mapped,
    // Categorias montadas a partir dos eventos do banco
    categories: ["Todos", ...Array.from(new Set(mapped.map((e) => e.category).filter(Boolean)))],
  };
}

/**
 * Vitrine com cache compartilhado entre Home e /eventos: voltar para a vitrine mostra os eventos
 * na hora. `loading` (esqueleto) só é true na primeira carga, sem nada em cache; recargas em
 * segundo plano aparecem em `refreshing`.
 */
export function usePublishedEvents() {
  const { data, isLoading, isFetching } = useQuery({
    queryKey: queryKeys.publicEvents,
    queryFn: fetchPublishedEvents,
  });

  return {
    events: data?.events ?? NO_EVENTS,
    categories: data?.categories ?? ALL_CATEGORIES,
    loading: isLoading,
    refreshing: isFetching && !isLoading,
  };
}

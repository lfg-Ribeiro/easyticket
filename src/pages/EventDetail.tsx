import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  Clock,
  MapPin,
  Users,
  Share2,
} from "lucide-react";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { CheckoutDrawer } from "@/components/checkout/CheckoutDrawer";
import { CheckoutPanel } from "@/components/checkout/CheckoutPanel";
import { supabase } from "@/integrations/supabase/client";
import type { Event } from "@/types/event";
import { EventDetailSkeleton } from "@/components/events/EventDetailSkeleton";
import { MobilePurchaseBar } from "@/components/events/MobilePurchaseBar";
import { toast } from "@/hooks/use-toast";
import { captureReferralFromUrl } from "@/lib/referral";
import { initMetaPixel, trackMetaEvent } from "@/lib/metaPixel";
import { usePageMeta } from "@/hooks/usePageMeta";
import { EVENT_FALLBACK_COVER, buildEventMeta, getSiteOrigin, buildEventJsonLd } from "@/lib/seo";
import { getEventPath, isUuid } from "@/lib/eventUrl";
import { trackViewEvent } from "@/lib/analytics";
import { groupSectorOffers, isSingleGeneralSector, startingPrice } from "@/lib/sectors";
import { SectorPriceList } from "@/components/events/SectorPriceList";
import { ComboShowcase } from "@/components/events/ComboShowcase";
import { toComboOffers, type RawCombo } from "@/lib/combos";
import { QUERY_DEFAULTS, queryKeys } from "@/lib/queryClient";

// Combos do evento (Etapa 7.2). Consulta separada e tolerante a erro: se a tabela de combos
// ainda não existir (migration não aplicada), a página do evento continua funcionando.
const COMBO_COLUMNS = `
  id, title, description, price, available_quantity, total_quantity, primary_sector_name,
  auto_generate_partner_ticket, partner_instructions, is_active, created_at,
  partner_event:events!ticket_combos_partner_event_id_fkey (id, title, event_date, deleted_at),
  partner_batch:ticket_batches!ticket_combos_partner_batch_id_fkey (name, sector_name, available_quantity)
`;
async function fetchEventCombos(eventId: string) {
  try {
    const { data, error } = await supabase
      .from("ticket_combos")
      .select(COMBO_COLUMNS)
      .eq("event_id", eventId)
      .eq("is_active", true)
      .order("created_at", { ascending: true });
    if (error) return [];
    return toComboOffers((data ?? []) as unknown as RawCombo[]);
  } catch {
    return [];
  }
}

/**
 * Evento + lotes + combos, por slug ou id. `null` = não existe (ou foi excluído/despublicado).
 */
async function fetchEventDetail(id: string): Promise<Event | null> {
  const lookup = (column: "id" | "slug", value: string) =>
    supabase
      .from("events")
      .select(
        `
      id, slug, title, description, event_date, event_time,
      location, venue, cover_image_url, category, fee_absorbed, show_remaining_tickets, meta_pixel_id,
      ticket_batches (id, name, price, available_quantity, status, is_active, sort_order, sector_name)
    `,
      )
      .is("deleted_at", null)
      .eq(column, value)
      .maybeSingle();

  // UUID => por id (links antigos). Senão, por slug (sem diferenciar maiúsculas) e,
  // se não achar, tenta como id (ids que não são UUID: legado/ambientes de teste).
  let { data, error } = isUuid(id) ? await lookup("id", id) : await lookup("slug", id.toLowerCase());
  if (!data && !error && !isUuid(id)) ({ data, error } = await lookup("id", id));
  // Falha de rede/servidor não vira "Evento não encontrado" no cache: a consulta falha e é refeita
  if (error) throw error;

  if (data) {
    const batches = (data as any).ticket_batches || [];
    // Um lote à venda por setor (Pista, VIP…), todos ao mesmo tempo. Eventos antigos
    // têm só o setor "Geral" e continuam com um único lote ativo, como antes.
    const sectors = groupSectorOffers(batches);
    const available = sectors.filter((s) => !s.soldOut);
    const single = isSingleGeneralSector(sectors);
    const activeBatch = single ? available[0] : undefined;
    const fromPrice = startingPrice(sectors);
    const totalAvailable = available.reduce((sum, s) => sum + s.available, 0);
    const combos = await fetchEventCombos(data.id);
    // "A partir de" = lotes à venda; combos só entram quando não há lote nenhum à venda
    const comboPrices = combos.filter((c) => !c.soldOut).map((c) => c.price);
    const comboFromPrice = comboPrices.length ? Math.min(...comboPrices) : null;

    return {
      id: data.id,
      slug: data.slug ?? null,
      title: data.title,
      description: data.description || "",
      date: data.event_date,
      time: data.event_time,
      location: data.location,
      venue: data.venue,
      image: data.cover_image_url || EVENT_FALLBACK_COVER,
      price: fromPrice ?? comboFromPrice ?? 0,
      category: data.category,
      availableTickets: totalAvailable,
      organizer: "",
      activeBatchId: activeBatch?.batchId,
      activeBatchName: activeBatch?.batchName,
      sectors,
      combos,
      feeAbsorbed: !!(data as any).fee_absorbed,
      showRemainingTickets: !!data.show_remaining_tickets,
      metaPixelId: (data as any).meta_pixel_id || null,
    };
  }
  return null;
}

export default function EventDetail() {
  const params = useParams();
  // /event/pul_pari_ursanos (slug) ou /event/<uuid> (links antigos)
  const id = params.slugOrId ?? params.id;
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const queryClient = useQueryClient();

  // Cache por slug/id: voltar para o evento (ou ir da Home para ele de novo) mostra a página na
  // hora, sem esqueleto. Ao achar o evento, o cache também guarda o resultado pelo slug e pelo id,
  // então a troca de URL UUID -> slug (abaixo) não refaz a busca nem mostra o esqueleto.
  const { data: event = null, isLoading: loading } = useQuery({
    queryKey: queryKeys.event(id ?? ""),
    enabled: !!id,
    queryFn: async () => {
      const found = await fetchEventDetail(id as string);
      if (found) {
        if (found.slug) queryClient.setQueryData(queryKeys.event(found.slug), found);
        queryClient.setQueryData(queryKeys.event(found.id), found);
      }
      return found;
    },
    // "Não encontrado" não fica 5 min no cache (o evento pode ser publicado em seguida)
    staleTime: (query) => (query.state.data ? QUERY_DEFAULTS.staleTime : 0),
  });

  // Título, descrição e imagem de compartilhamento do evento assim que ele carrega
  // SEO: título/descrição/og:image do evento + schema.org Event (JSON-LD) para o Google
  usePageMeta({
    ...buildEventMeta({ id, loading, event }),
    jsonLd: !loading && event ? buildEventJsonLd(event) : null,
  });

  // Guarda ?ref= (ou ?utm_source=) por 7 dias, para sobreviver a um login/cadastro em /auth
  // (a chave é sempre o id real do evento, que é o que o checkout usa para ler a indicação)
  useEffect(() => {
    if (event?.id) captureReferralFromUrl(search, event.id);
  }, [event?.id, search]);

  // Aberto pelo UUID (ou com maiúsculas): troca a URL pelo link limpo, mantendo ?ref= e #âncora.
  // Assim a barra de endereço, o canonical, o compartilhar e os links de afiliado usam o slug.
  useEffect(() => {
    if (!event?.slug || !id || id === event.slug) return;
    navigate(`/event/${event.slug}${search}${hash}`, { replace: true });
  }, [event?.slug, id, search, hash, navigate]);

  useEffect(() => {
    // Run cleanup of expired pending orders on page load
    supabase.rpc("cleanup_expired_orders").then(({ data }) => {
      const result = data as any;
      if (result?.expired_count > 0)
        console.log(`[Cleanup] Expired ${result.expired_count} pending orders`);
    });
  }, []);


  // GA4 (só com consentimento de cookies): visualização do evento
  useEffect(() => {
    if (event) trackViewEvent({ id: event.id, title: event.title, price: event.price, category: event.category });
  }, [event?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!event || !initMetaPixel(event.metaPixelId)) return;
    trackMetaEvent("PageView");
    trackMetaEvent("ViewContent", {
      content_name: event.title,
      content_ids: [event.id],
      content_type: "product",
      value: event.price,
      currency: "BRL",
    });
  }, [event?.id, event?.metaPixelId]);

  if (loading) {
    return (
      <MainLayout>
        <EventDetailSkeleton />
      </MainLayout>
    );
  }

  if (!event) {
    return (
      <MainLayout>
        <div className="container py-20 text-center">
          <h1 className="text-2xl font-bold mb-4">Evento não encontrado</h1>
          <Button onClick={() => navigate("/")}>Voltar aos eventos</Button>
        </div>
      </MainLayout>
    );
  }

  const formattedDate = new Date(event.date + "T00:00:00").toLocaleDateString(
    "pt-BR",
    {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    },
  );

  const formattedPrice = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(event.price);

  // Sem ingressos em nenhum setor nem combo: a barra mobile mostra "Esgotado" e o checkout não abre
  const combosOnSale = (event.combos ?? []).filter((c) => !c.soldOut).length;
  const soldOut = event.availableTickets <= 0 && combosOnSale === 0;
  const multiSector = !isSingleGeneralSector(event.sectors ?? []);
  const sectorsOnSale = (event.sectors ?? []).filter((s) => !s.soldOut).length;
  const sectorsOnSaleLabel = soldOut ? undefined : `${sectorsOnSale} setor${sectorsOnSale !== 1 ? "es" : ""}`;
  const baseBarLabel = multiSector ? sectorsOnSaleLabel : event.activeBatchName;
  const barLabel =
    soldOut || combosOnSale === 0
      ? baseBarLabel
      : `${baseBarLabel && event.availableTickets > 0 ? `${baseBarLabel} + ` : ""}${combosOnSale} combo${combosOnSale !== 1 ? "s" : ""}`;

  return (
    <MainLayout>
      <div className="relative">
        <div className="aspect-[16/9] md:aspect-[21/9] overflow-hidden">
          <img
            src={event.image}
            alt={event.title}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/20 to-transparent" />
        </div>
        <button
          type="button"
          aria-label="Voltar"
          onClick={() => navigate(-1)}
          className="absolute top-4 left-4 md:top-6 md:left-6 w-11 h-11 md:w-10 md:h-10 rounded-full bg-background/80 backdrop-blur-sm flex items-center justify-center text-foreground hover:bg-background transition-colors"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Compartilhar evento"
          onClick={async () => {
            try {
              // link limpo do evento (slug), sem ?ref= nem outros parâmetros
              await navigator.clipboard.writeText(`${getSiteOrigin()}${getEventPath(event)}`);
              toast({ title: "Link do evento copiado!" });
            } catch {
              toast({ title: "Não foi possível copiar o link", variant: "destructive" });
            }
          }}
          className="absolute top-4 right-4 md:top-6 md:right-6 w-11 h-11 md:w-10 md:h-10 rounded-full bg-background/80 backdrop-blur-sm flex items-center justify-center text-foreground hover:bg-background transition-colors"
        >
          <Share2 className="h-5 w-5" />
        </button>
      </div>

      <div className="container -mt-16 relative z-10 pb-36 md:pb-10">
        <div className="hidden md:grid md:grid-cols-5 md:gap-8">
          <div className="md:col-span-3">
            <div className="bg-card rounded-2xl shadow-elevated p-6 md:p-8">
              <div className="flex flex-wrap gap-2 mb-4">
                <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
                  {event.category}
                </span>
                {event.activeBatchName && (
                  <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-accent text-accent-foreground">
                    {event.activeBatchName}
                  </span>
                )}
              </div>
              <h1 className="text-2xl md:text-3xl font-bold text-foreground mb-4 break-words">
                {event.title}
              </h1>
              <div className="grid gap-2.5 mb-6">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Calendar className="h-4 w-4 flex-shrink-0 text-primary/70" />
                  <span className="capitalize min-w-0 break-words">{formattedDate}</span>
                </div>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Clock className="h-4 w-4 flex-shrink-0 text-primary/70" />
                  <span>{event.time}</span>
                </div>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <MapPin className="h-4 w-4 flex-shrink-0 text-primary/70" />
                  <span className="min-w-0 break-words">
                    {event.venue}, {event.location}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Users className="h-4 w-4 flex-shrink-0 text-primary/70" />
                  <span>
                    {event.showRemainingTickets
                      ? `${event.availableTickets.toLocaleString()} ingressos disponíveis`
                      : "Ingressos disponíveis"}
                  </span>
                </div>
              </div>
              {event.activeBatchName && (
                <div className="mb-6 p-3 rounded-xl bg-primary/10 border border-primary/20">
                  <p className="text-sm font-semibold text-primary break-words">
                    {event.activeBatchName}
                    {event.showRemainingTickets
                      ? ` — Restam ${event.availableTickets} ingresso${event.availableTickets !== 1 ? "s" : ""}`
                      : " — Disponível"}
                  </p>
                </div>
              )}
              {!isSingleGeneralSector(event.sectors ?? []) && (
                <SectorPriceList sectors={event.sectors ?? []} showRemaining={event.showRemainingTickets} className="mb-6" />
              )}
              {(event.combos?.length ?? 0) > 0 && (
                <ComboShowcase combos={event.combos ?? []} showRemaining={event.showRemainingTickets} className="mb-6" />
              )}
              <div className="mb-8">
                <h2 className="text-base font-semibold text-foreground mb-2">
                  Sobre o evento
                </h2>
                <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-line break-words">
                  {event.description}
                </p>
              </div>
            </div>
          </div>
          <div className="md:col-span-2">
            <CheckoutPanel event={event} />
          </div>
        </div>

        <div className="md:hidden">
          <div className="bg-card rounded-2xl shadow-elevated p-5">
            <div className="flex flex-wrap gap-2 mb-4">
              <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
                {event.category}
              </span>
              {event.activeBatchName && (
                <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-accent text-accent-foreground">
                  {event.activeBatchName}
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold text-foreground mb-4 break-words">
              {event.title}
            </h1>
            <div className="grid gap-2.5 mb-6">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Calendar className="h-4 w-4 flex-shrink-0 text-primary/70" />
                <span className="capitalize min-w-0 break-words">{formattedDate}</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Clock className="h-4 w-4 flex-shrink-0 text-primary/70" />
                <span>{event.time}</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <MapPin className="h-4 w-4 flex-shrink-0 text-primary/70" />
                <span className="min-w-0 break-words">
                  {event.venue}, {event.location}
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Users className="h-4 w-4 flex-shrink-0 text-primary/70" />
                <span>
                  {event.showRemainingTickets
                    ? `${event.availableTickets.toLocaleString()} ingressos disponíveis`
                    : "Ingressos disponíveis"}
                </span>
              </div>
            </div>
            {event.activeBatchName && (
              <div className="mb-6 p-3 rounded-xl bg-primary/10 border border-primary/20">
                <p className="text-sm font-semibold text-primary break-words">
                  {event.activeBatchName}
                  {event.showRemainingTickets
                    ? ` — Restam ${event.availableTickets} ingresso${event.availableTickets !== 1 ? "s" : ""}`
                    : " — Disponível"}
                </p>
              </div>
            )}
            {!isSingleGeneralSector(event.sectors ?? []) && (
              <SectorPriceList sectors={event.sectors ?? []} showRemaining={event.showRemainingTickets} className="mb-6" />
            )}
            {(event.combos?.length ?? 0) > 0 && (
              <ComboShowcase combos={event.combos ?? []} showRemaining={event.showRemainingTickets} className="mb-6" />
            )}
            <div className="mb-6">
              <h2 className="text-base font-semibold text-foreground mb-2">
                Sobre o evento
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-line break-words">
                {event.description}
              </p>
            </div>
          </div>
        </div>
      </div>

      <MobilePurchaseBar
        priceLabel={formattedPrice}
        batchName={barLabel}
        soldOut={soldOut}
        onBuy={() => setDrawerOpen(true)}
      />

      <CheckoutDrawer
        event={event}
        open={drawerOpen && !soldOut}
        onOpenChange={setDrawerOpen}
      />
    </MainLayout>
  );
}

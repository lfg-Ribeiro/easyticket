import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Plus,
  DollarSign,
  TrendingUp,
  UserCheck,
  Eye,
  QrCode,
  Percent,
  Wallet,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { MetricCard } from "@/components/organizer/MetricCard";
import { SalesChart } from "@/components/organizer/SalesChart";
import { ParticipantsTable } from "@/components/organizer/ParticipantsTable";
import { CourtesySection } from "@/components/organizer/CourtesySection";
import { AffiliatesSection } from "@/components/organizer/AffiliatesSection";
import { CreateEventForm } from "@/components/organizer/CreateEventForm";
import { EventListItem } from "@/components/organizer/EventListItem";
import { EditEventForm } from "@/components/organizer/EditEventForm";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import {
  EventListSkeleton,
  MetricCardsSkeleton,
} from "@/components/organizer/OrganizerSkeletons";
import { usePageMeta } from "@/hooks/usePageMeta";
import { pageTitle } from "@/lib/seo";
import {
  fromMetricsPayload,
  summarizeOrdersByEvent,
  totalsFromResponse,
  type DashboardMetricsResponse,
  type FinancialOrder,
  type ScopedSummary,
} from "@/lib/financials";
import { invalidateEventData, queryKeys } from "@/lib/queryClient";

interface DBEvent {
  id: string;
  title: string;
  event_date: string;
  event_time: string;
  location: string;
  venue: string;
  cover_image_url: string | null;
  category: string;
  published: boolean;
  slug?: string | null;
  deleted_at?: string | null;
}

/** Resumo financeiro por evento (chave = id do evento). */
type EventStats = Record<string, ScopedSummary>;

const EMPTY_SCOPE: ScopedSummary = {
  orders: 0,
  tickets: 0,
  ticketsSubtotal: 0,
  platformFees: 0,
  grossTotal: 0,
  producerNet: 0,
  checkins: 0,
};

/** Filtro dos cartões: todos os eventos do painel ou um evento. */
const ALL_EVENTS = "all";

interface DashboardData {
  totals: ScopedSummary;
  totalEvents: number;
  events: DBEvent[];
  eventStats: EventStats;
}

const NO_EVENTS: DBEvent[] = [];
const NO_STATS: EventStats = {};

/**
 * Métricas oficiais (Edge Function get-dashboard-metrics, mesma regra de src/lib/financials.ts)
 * + eventos que a conta enxerga (admin/master: todos; produtor: os seus e os vinculados).
 */
async function fetchDashboard({
  accessToken,
  userId,
  canManageEvents,
}: {
  accessToken: string;
  userId: string | null;
  canManageEvents: boolean;
}): Promise<DashboardData> {
  let totals = EMPTY_SCOPE;
  let totalEvents = 0;
  let perEventFromServer: EventStats | null = null;
  let events: DBEvent[] = [];
  let eventStats: EventStats = {};

  try {
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/get-dashboard-metrics`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      },
    });

    const metrics = (await res.json()) as DashboardMetricsResponse;
    if (res.ok) {
      // Total Bruto, Taxas do Site e Líquido do Produtor pela regra oficial (servidor, mesmo
      // cálculo de src/lib/financials.ts) — iguais para Admin e Produtor
      totals = totalsFromResponse(metrics);
      totalEvents = metrics.total_events || 0;
      if (metrics.per_event) {
        perEventFromServer = Object.fromEntries(
          Object.entries(metrics.per_event).map(([id, p]) => [id, fromMetricsPayload(p)]),
        );
      }
    }

    const { data: allEvents } = await supabase
      .from("events")
      .select("*")
      .is("deleted_at", null)
      .order("created_at", { ascending: false });
    let visible = allEvents;
    if (!canManageEvents && userId) {
      const { data: links } = await supabase.from("event_organizers").select("event_id").eq("user_id", userId);
      const linked = new Set((links || []).map((l) => l.event_id));
      visible = (allEvents || []).filter((e) => e.organizer_id === userId || linked.has(e.id));
    }

    events = (visible as DBEvent[]) || [];

    if (perEventFromServer) {
      eventStats = perEventFromServer;
    } else if (events.length > 0) {
      // Função ainda na versão antiga: calcula por evento no front, com a mesma regra
      const { data: orders } = await supabase
        .from("orders")
        .select(
          "id, event_id, quantity, subtotal, total_amount, platform_fee, service_fee, payment_status, events(fee_absorbed)",
        )
        .in("payment_status", ["confirmed", "paid", "approved"]);

      const rows: FinancialOrder[] = ((orders || []) as Array<
        FinancialOrder & { events?: { fee_absorbed?: boolean | null } | null }
      >).map((o) => ({ ...o, fee_absorbed: o.events?.fee_absorbed === true }));
      const byEvent = summarizeOrdersByEvent(rows);
      eventStats = Object.fromEntries(
        Object.entries(byEvent).map(([id, summary]) => [id, { ...summary, checkins: 0 }]),
      );
    }
  } catch (err) {
    // Falha não fica no cache como "painel vazio": a consulta falha e é refeita na próxima visita
    console.error("Dashboard error:", err);
    throw err;
  }

  return { totals, totalEvents, events, eventStats };
}

export default function OrganizerDashboard() {
  usePageMeta({
    title: pageTitle("Painel do Organizador"),
    description:
      "Acompanhe vendas, participantes, cortesias e comissionados dos seus eventos no EasyTicket.",
    noindex: true,
  });

  const navigate = useNavigate();
  const { user, session, canManageEvents } = useAuth();
  const [seeding, setSeeding] = useState(false);
  const seedValidators = async () => {
    setSeeding(true);
    const { data, error } = await supabase.functions.invoke("seed-validators");
    setSeeding(false);
    if (error || data?.error) {
      toast({
        title: "Erro ao gerar validadores",
        description: data?.error || error?.message,
        variant: "destructive",
      });
      return;
    }
    const created = (data.results as { status: string }[]).filter(
      (r) => r.status === "criado",
    ).length;
    toast({
      title: "Validadores prontos",
      description: `${created} novas contas criadas (10 no total com acesso a /validador).`,
    });
  };
  const [createOpen, setCreateOpen] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>(ALL_EVENTS);
  const queryClient = useQueryClient();

  // Cache do painel por conta (e permissão): voltar ao painel mostra cartões, gráfico e listas
  // na hora; o esqueleto só aparece na primeira carga, sem nada em cache.
  const { data, isPending } = useQuery({
    queryKey: queryKeys.organizer.dashboard(user?.id, canManageEvents),
    queryFn: () =>
      fetchDashboard({
        accessToken: session!.access_token,
        userId: user?.id ?? null,
        canManageEvents,
      }),
    enabled: !!session?.access_token,
  });
  // Sem dados ainda (inclusive esperando a sessão) = primeira carga. Em erro, mostra o vazio.
  const loading = isPending;
  const myEvents = data?.events ?? NO_EVENTS;
  const eventStats = data?.eventStats ?? NO_STATS;
  const totals = data?.totals ?? EMPTY_SCOPE;
  const totalEvents = data?.totalEvents ?? 0;

  // Evento criado/editado/excluído (lotes e combos inclusos): painel, vitrine e página do evento
  // recarregam em segundo plano, sem recarregar o navegador.
  const refreshAfterEventChange = () => invalidateEventData(queryClient);

  const formatCurrency = (value: number) =>
    new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(value);

  // Filtro de evento dos cartões (o evento escolhido precisa estar entre os do painel)
  const activeEventId =
    selectedEventId !== ALL_EVENTS && myEvents.some((e) => e.id === selectedEventId)
      ? selectedEventId
      : ALL_EVENTS;
  const scope: ScopedSummary =
    activeEventId === ALL_EVENTS ? totals : (eventStats[activeEventId] ?? EMPTY_SCOPE);

  const checkInPercent =
    scope.tickets > 0
      ? `${Math.round((scope.checkins / scope.tickets) * 100)}% do total vendido`
      : "0% do total vendido";

  const metrics = [
    {
      label: "Total Bruto",
      value: formatCurrency(scope.grossTotal),
      icon: DollarSign,
      trend: "",
      subtitle: "Pago pelos compradores (ingressos + taxas)",
    },
    {
      label: "Taxas do Site",
      value: formatCurrency(scope.platformFees),
      icon: Percent,
      trend: "",
      subtitle: "5% (mín. R$ 2,50 por ingresso)",
    },
    {
      label: "Líquido do Produtor",
      value: formatCurrency(scope.producerNet),
      icon: Wallet,
      trend: "",
      subtitle: "Valor dos ingressos, sem a taxa",
    },
    {
      label: "Ingressos Vendidos",
      value: String(scope.tickets),
      icon: TrendingUp,
      trend: "",
    },
    {
      label: "Check-ins Realizados",
      value: String(scope.checkins),
      icon: UserCheck,
      trend: "",
      subtitle: checkInPercent,
    },
    {
      label: activeEventId === ALL_EVENTS ? "Meus Eventos" : "Eventos no filtro",
      value: activeEventId === ALL_EVENTS ? String(totalEvents) : "1",
      icon: Eye,
      trend: "",
    },
  ];

  const eventListItems = myEvents.map((e) => ({
    id: e.id,
    slug: e.slug,
    title: e.title,
    date: e.event_date,
    time: e.event_time,
    image:
      e.cover_image_url ||
      "https://images.unsplash.com/photo-1459749411175-04bf5292ceea?w=800&h=500&fit=crop",
    published: e.published,
  }));

  return (
    <MainLayout>
      <div className="container py-6 space-y-8">
        {/* Header */}
        <section className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-foreground mb-1">
              Painel do Organizador
            </h1>
            <p className="text-muted-foreground">
              Gerencie seus eventos e acompanhe as vendas
            </p>
          </div>
          <div className="hidden md:flex gap-3">
            {canManageEvents && (
              <>
                <Button
                  variant="outline"
                  onClick={() => navigate("/admin/usuarios")}
                >
                  Gestão de Acessos
                </Button>
                <Button
                  variant="outline"
                  disabled={seeding}
                  onClick={seedValidators}
                >
                  {seeding ? "Criando..." : "Gerar Validadores"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => navigate("/organizer/scan")}
                >
                  <QrCode className="h-5 w-5 mr-2" />
                  Scanner
                </Button>
                <Button variant="gradient" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-5 w-5 mr-2" />
                  Criar Evento
                </Button>
              </>
            )}
          </div>
        </section>

        {/* Ações Rápidas — celular em retrato. Substituem os antigos FABs flutuantes (que
            disputavam o canto inferior com o WhatsApp). Produtor (somente leitura) não vê nada. */}
        {canManageEvents && (
          <div
            role="group"
            aria-label="Ações rápidas"
            data-testid="quick-actions"
            className="grid grid-cols-2 gap-2.5 md:hidden"
          >
            <Button
              variant="outline"
              className="min-h-[44px] h-auto justify-start gap-2 whitespace-normal py-2.5 text-left"
              onClick={() => navigate("/admin/usuarios")}
            >
              <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
              Gestão de Acessos
            </Button>
            <Button
              variant="outline"
              className="min-h-[44px] h-auto justify-start gap-2 whitespace-normal py-2.5 text-left"
              disabled={seeding}
              onClick={seedValidators}
            >
              <UserPlus className="h-5 w-5 shrink-0" aria-hidden="true" />
              {seeding ? "Criando..." : "Gerar Validadores"}
            </Button>
            <Button
              variant="outline"
              className="min-h-[44px] h-auto justify-start gap-2 whitespace-normal py-2.5 text-left"
              onClick={() => navigate("/organizer/scan")}
            >
              <QrCode className="h-5 w-5 shrink-0" aria-hidden="true" />
              Scanner
            </Button>
            <Button
              variant="gradient"
              className="min-h-[44px] h-auto justify-start gap-2 whitespace-normal py-2.5 text-left"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="h-5 w-5 shrink-0" aria-hidden="true" />
              Criar Evento
            </Button>
          </div>
        )}

        {/* Filtro de evento dos cartões financeiros */}
        {myEvents.length > 1 && (
          <section className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            <label htmlFor="dashboard-event-filter" className="text-sm font-medium text-foreground">
              Evento
            </label>
            <select
              id="dashboard-event-filter"
              value={activeEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="h-10 w-full sm:w-80 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value={ALL_EVENTS}>Todos os eventos</option>
              {myEvents.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </section>
        )}

        {/* Metric Cards */}
        <section
          className="grid grid-cols-2 lg:grid-cols-3 gap-4"
          aria-busy={loading}
        >
          {loading ? (
            <MetricCardsSkeleton />
          ) : (
            metrics.map((metric) => (
              <MetricCard key={metric.label} {...metric} />
            ))
          )}
        </section>

        {/* Sales Chart */}
        <section>
          <SalesChart
            eventIds={myEvents.map((e) => e.id)}
            eventsLoading={loading}
          />
        </section>

        {/* Participants Table (Com eventos passados como props para o filtro) */}
        <section>
          <ParticipantsTable events={myEvents} eventsLoading={loading} />
        </section>

        {/* Cortesias (Emitir Cortesia / Cortesia Master) — nunca entram em vendas ou receita */}
        <CourtesySection events={myEvents} eventsLoading={loading} />

        {/* Atléticas & Comissionados (Roadmap 3.3): links ?ref= e relatório por indicação */}
        {!loading && myEvents.length > 0 && (
          <AffiliatesSection events={myEvents} />
        )}

        {/* My Events */}
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-foreground">Meus Eventos</h2>
          </div>
          {loading ? (
            <EventListSkeleton />
          ) : eventListItems.length > 0 ? (
            <div className="space-y-4">
              {eventListItems.map((event) => (
                <EventListItem
                  key={event.id}
                  onEdit={setEditingEventId}
                  canManage={canManageEvents}
                  event={event}
                  soldCount={eventStats[event.id]?.tickets || 0}
                  revenue={eventStats[event.id]?.producerNet || 0}
                />
              ))}
            </div>
          ) : (
            <div className="text-center py-12 bg-secondary rounded-2xl">
              <p className="text-muted-foreground mb-3">
                {canManageEvents
                  ? "Nenhum evento criado ainda"
                  : "Nenhum evento vinculado à sua conta ainda"}
              </p>
              {canManageEvents && (
                <Button variant="gradient" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-4 w-4 mr-2" />
                  Criar Primeiro Evento
                </Button>
              )}
            </div>
          )}
        </section>

        {canManageEvents && (
          <>
            <CreateEventForm
              open={createOpen}
              onOpenChange={setCreateOpen}
              onEventCreated={refreshAfterEventChange}
            />

            <EditEventForm
              eventId={editingEventId}
              open={!!editingEventId}
              onOpenChange={(open) => !open && setEditingEventId(null)}
              onSaved={refreshAfterEventChange}
            />
          </>
        )}
      </div>
    </MainLayout>
  );
}

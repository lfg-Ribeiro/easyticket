import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MainLayout } from "@/components/layout/MainLayout";
import { TicketCard } from "@/components/tickets/TicketCard";
import { TicketDetailModal } from "@/components/tickets/TicketDetailModal";
import { Ticket } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { Ticket as TicketType } from "@/types/event";
import { MyTicketsSkeleton } from "@/components/tickets/TicketCardSkeleton";
import { usePageMeta } from "@/hooks/usePageMeta";
import { pageTitle } from "@/lib/seo";
import { queryKeys } from "@/lib/queryClient";

const NO_TICKETS: TicketType[] = [];

interface TicketEventInfo {
  id: string;
  title: string | null;
  description: string | null;
  event_date: string | null;
  event_time: string | null;
  location: string | null;
  venue: string | null;
  cover_image_url: string | null;
  category: string | null;
}

interface TicketRow {
  id: string;
  event_id: string | null;
  qr_code: string;
  check_in_status: string | null;
  created_at: string;
  is_complimentary: boolean | null;
  sector_name: string | null;
  combo_title: string | null;
  partner_instructions: string | null;
  order: { quantity: number | null; total_amount: number | null; payment_status: string | null } | null;
  event: TicketEventInfo | null;
}

/**
 * Dados dos eventos em que o usuário tem ingresso — inclusive despublicados, encerrados ou
 * excluídos (o RLS de events só libera os publicados, e aí o join dos ingressos volta vazio).
 * Se a função ainda não existir no banco ou falhar, a carteira segue com o join de sempre.
 */
async function fetchTicketEventsInfo(): Promise<Map<string, TicketEventInfo>> {
  try {
    const { data, error } = await supabase.rpc("get_my_ticket_events");
    if (error || !Array.isArray(data)) return new Map();
    return new Map((data as TicketEventInfo[]).filter((e) => e?.id).map((e) => [e.id, e]));
  } catch {
    return new Map();
  }
}

/** Ingressos do usuário (pagos, cortesias e transferidos), do mais novo para o mais antigo. */
async function fetchMyTickets(userId: string): Promise<TicketType[]> {
  const ticketsQuery = supabase
    .from("tickets")
    .select(
      `
        id, event_id, qr_code, check_in_status, holder_name, created_at, is_complimentary, sector_name, combo_title, partner_instructions,
        order:orders!tickets_order_id_fkey (quantity, total_amount, payment_status),
        event:events!tickets_event_id_fkey (
          id, title, description, event_date, event_time,
          location, venue, cover_image_url, category
        )
      `,
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  const [{ data, error }, eventsInfo] = await Promise.all([ticketsQuery, fetchTicketEventsInfo()]);

  // Falha na consulta não vira "Nenhum ingresso" no cache: a consulta falha e é refeita
  if (error) throw error;

  // Filter out tickets with pending/expired payments
  // Note: transferred tickets may have null order (RLS) — treat as valid.
  // Cortesias não têm pedido (order_id nulo) e também são sempre válidas.
  const rows = (data ?? []) as unknown as TicketRow[];
  const paidData = rows.filter((t) => {
    const paymentStatus = t.order?.payment_status;
    if (!t.order) return true; // cortesia ou ingresso transferido, pedido não visível
    return paymentStatus === "confirmed" || paymentStatus === "paid";
  });
  return paidData.map((t) => {
    // evento despublicado/excluído: o join vem nulo, mas quem tem ingresso continua vendo os dados
    const ev: Partial<TicketEventInfo> = eventsInfo.get(t.event_id ?? t.event?.id ?? "") ?? t.event ?? {};
    return {
      id: t.id,
      eventId: ev.id || t.event_id || "",
      event: {
        id: ev.id || t.event_id || "",
        title: ev.title || "",
        description: ev.description || "",
        date: ev.event_date || "",
        time: ev.event_time || "",
        location: ev.location || "",
        venue: ev.venue || "",
        image:
          ev.cover_image_url ||
          "https://images.unsplash.com/photo-1459749411175-04bf5292ceea?w=800&h=500&fit=crop",
        price: 0,
        category: ev.category || "",
        availableTickets: 0,
        organizer: "",
      },
      quantity: t.order?.quantity || 1,
      totalPrice: t.order?.total_amount || 0,
      purchaseDate: t.created_at,
      qrCode: t.qr_code,
      isComplimentary: t.is_complimentary === true,
      sectorName: t.sector_name || undefined,
      comboTitle: t.combo_title || undefined,
      partnerInstructions: t.partner_instructions || undefined,
      status:
        t.check_in_status === "valid"
          ? ("valid" as const)
          : t.check_in_status === "used"
            ? ("used" as const)
            : ("expired" as const),
    };
  });
}

export default function MyTickets() {
  usePageMeta({
    title: pageTitle("Meus Ingressos"),
    description: "Acesse seus ingressos digitais e QR Codes do EasyTicket.",
    noindex: true,
  });

  const { user, loading: authLoading } = useAuth();
  const [selectedTicket, setSelectedTicket] = useState<TicketType | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const openTicket = (ticket: TicketType) => {
    setSelectedTicket(ticket);
    setModalOpen(true);
  };

  const queryClient = useQueryClient();
  // Aguarda a sessão ser resolvida (sem isso a tela piscava "Nenhum ingresso" antes da consulta
  // real). Com cache: voltar para "Meus Ingressos" mostra os ingressos na hora, sem esqueleto.
  const enabled = !authLoading && !!user?.email;
  const { data: tickets = NO_TICKETS, isLoading } = useQuery({
    queryKey: queryKeys.tickets(user?.id),
    queryFn: () => fetchMyTickets(user!.id),
    enabled,
  });
  const loading = authLoading || isLoading;

  // Transferência: o ingresso sai da lista na hora (recarrega em segundo plano)
  const handleTransferred = () => queryClient.invalidateQueries({ queryKey: queryKeys.ticketsAll });

  const validTickets = tickets.filter((t) => t.status === "valid");
  const pastTickets = tickets.filter((t) => t.status !== "valid");

  return (
    <MainLayout>
      <div className="container max-w-2xl py-6">
        <section className="mb-8">
          <h1 className="text-2xl md:text-3xl font-bold text-foreground mb-2 break-words">
            Meus Ingressos
          </h1>
          <p className="text-muted-foreground">
            Gerencie seus ingressos e acesse os QR Codes
          </p>
        </section>

        {loading ? (
          <MyTicketsSkeleton />
        ) : tickets.length > 0 ? (
          <div className="space-y-8">
            {validTickets.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">
                  Próximos eventos
                </h2>
                <div className="space-y-3 stagger-children">
                  {validTickets.map((ticket) => (
                    <div
                      key={ticket.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Abrir ingresso: ${ticket.event.title}`}
                      className="rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => openTicket(ticket)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openTicket(ticket);
                        }
                      }}
                    >
                      <TicketCard ticket={ticket} />
                    </div>
                  ))}
                </div>
              </section>
            )}
            {pastTickets.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">
                  Histórico
                </h2>
                <div className="space-y-3 stagger-children">
                  {pastTickets.map((ticket) => (
                    <div
                      key={ticket.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Abrir ingresso: ${ticket.event.title}`}
                      className="rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => openTicket(ticket)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openTicket(ticket);
                        }
                      }}
                    >
                      <TicketCard ticket={ticket} />
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="text-center py-16">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-secondary flex items-center justify-center">
              <Ticket className="h-8 w-8 text-muted-foreground" />
            </div>
            <h2 className="text-lg font-semibold text-foreground mb-2">
              Nenhum ingresso
            </h2>
            <p className="text-muted-foreground max-w-sm mx-auto">
              {user
                ? "Você ainda não comprou nenhum ingresso. Explore os eventos disponíveis e garanta já o seu!"
                : "Faça login para ver seus ingressos."}
            </p>
          </div>
        )}
      </div>

      <TicketDetailModal
        ticket={selectedTicket}
        open={modalOpen}
        onOpenChange={setModalOpen}
        onTransferred={handleTransferred}
      />
    </MainLayout>
  );
}

import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { ParticipantsTableSkeleton } from "@/components/organizer/OrganizerSkeletons";
import { excludeCourtesies } from "@/lib/courtesy";
import { sectorBadgeLabel } from "@/lib/sectors";
import { comboLabel } from "@/lib/combos";
import { toast } from "@/hooks/use-toast";
import { exportParticipantsPdf, exportParticipantsXlsx } from "@/lib/participantsExport";
import { queryKeys } from "@/lib/queryClient";

interface Participant {
  id: string;
  name: string;
  email: string;
  event_title: string;
  event_id: string;
  ticket_type: string;
  status: string;
  date: string;
}

interface ParticipantsTableProps {
  /** slug (opcional) entra no nome do arquivo exportado. */
  events?: { id: string; title: string; slug?: string | null }[];
  /** Eventos do painel ainda carregando: espera para não buscar duas vezes (sem e com eventos). */
  eventsLoading?: boolean;
}

const NO_PARTICIPANTS: Participant[] = [];

type ExportFormat = "xlsx" | "pdf";

/**
 * Compradores (ingressos pagos) dos eventos que a conta enxerga (RLS). Cortesias — do produtor e
 * as "fantasma" do master — ficam fora (seção "Cortesias").
 */
async function fetchParticipants(): Promise<Participant[]> {
  // Busca tickets, eventos e lotes separadamente para garantir estabilidade total
  const [ticketsRes, eventsRes, batchesRes] = await Promise.all([
    supabase
      .from("tickets")
      .select("*")
      // Participantes = compradores. Cortesias ficam na seção "Cortesias".
      .eq("is_complimentary", false)
      .order("created_at", { ascending: false }),
    supabase.from("events").select("id, title"),
    supabase.from("ticket_batches").select("id, name, sector_name"),
  ]);

  if (ticketsRes.error) throw ticketsRes.error;

  const tickets = excludeCourtesies(ticketsRes.data || []);
  const eventsList = eventsRes.data || [];
  const batchesList = batchesRes.data || [];

  const eventMap = new Map(eventsList.map((e) => [e.id, e.title]));
  // "VIP · Lote 1" quando o evento tem setores; só "Lote 1" no setor padrão
  const batchMap = new Map(
    batchesList.map((b: { id: string; name: string; sector_name?: string | null }) => {
      const sector = sectorBadgeLabel(b.sector_name);
      return [b.id, sector ? `${sector} · ${b.name}` : b.name];
    }),
  );

  const formatted: Participant[] = tickets.map((t: any) => {
    const evId = t.event_id;
    const batchId = t.batch_id || t.ticket_batch_id;

    return {
      id: t.id,
      name: t.holder_name || t.holder_email || "Convidado",
      email: t.holder_email || "N/A",
      event_title: evId ? eventMap.get(evId) || "Evento" : "Evento",
      event_id: evId || "",
      // Combo: "Combo Esquenta + Festa" (+ setor/lote no evento parceiro)
      ticket_type: t.combo_title
        ? `${comboLabel(t.combo_title)}${batchId && batchMap.get(batchId) ? ` · ${batchMap.get(batchId)}` : ""}`
        : batchId
          ? batchMap.get(batchId) || "Ingresso"
          : "Ingresso",
      // check-in feito no scanner (tickets.check_in_status)
      status: t.check_in_status === "used" || t.status === "used" ? "Utilizado" : "Confirmado",
      date: new Date(t.created_at).toLocaleDateString("pt-BR"),
    };
  });

  return formatted;
}

export function ParticipantsTable({ events = [], eventsLoading = false }: ParticipantsTableProps) {
  const [search, setSearch] = useState("");
  const [selectedEventId, setSelectedEventId] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const itemsPerPage = 10;

  // Cache por conjunto de eventos do painel: voltar ao painel mostra a lista na hora
  const eventIds = useMemo(() => events.map((ev) => ev.id), [events]);
  const { data: participants = NO_PARTICIPANTS, isLoading } = useQuery({
    queryKey: queryKeys.organizer.participants(eventIds),
    queryFn: fetchParticipants,
    enabled: !eventsLoading,
  });
  // Esqueleto só na primeira carga (sem nada em cache)
  const loading = eventsLoading || isLoading;

  // Filtragem por busca (nome/e-mail) e evento selecionado
  const filteredParticipants = useMemo(() => {
    return participants.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.email.toLowerCase().includes(search.toLowerCase());

      const matchesEvent =
        selectedEventId === "all" || p.event_id === selectedEventId;

      return matchesSearch && matchesEvent;
    });
  }, [participants, search, selectedEventId]);

  // Paginação
  const totalPages = Math.ceil(filteredParticipants.length / itemsPerPage);
  const paginatedParticipants = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredParticipants.slice(start, start + itemsPerPage);
  }, [filteredParticipants, currentPage]);

  // Exporta exatamente o que está filtrado (busca + evento, todas as páginas).
  const handleExport = async (format: ExportFormat) => {
    if (filteredParticipants.length === 0 || exporting) return;
    setExporting(format);
    try {
      const selectedEvent =
        selectedEventId === "all" ? null : events.find((ev) => ev.id === selectedEventId) ?? null;
      const meta = {
        event: selectedEvent ? { slug: selectedEvent.slug, title: selectedEvent.title } : null,
        search,
      };
      const fileName =
        format === "xlsx"
          ? await exportParticipantsXlsx(filteredParticipants, meta)
          : await exportParticipantsPdf(filteredParticipants, meta);
      toast({
        title: format === "xlsx" ? "Planilha exportada" : "PDF exportado",
        description: `${filteredParticipants.length} participante${filteredParticipants.length !== 1 ? "s" : ""} em ${fileName}`,
      });
    } catch (err) {
      console.error("Erro ao exportar participantes:", err);
      toast({
        title: "Não foi possível exportar",
        description: "Tente novamente em instantes.",
        variant: "destructive",
      });
    } finally {
      setExporting(null);
    }
  };

  const noRows = loading || filteredParticipants.length === 0;
  const exportHint = noRows ? "Nenhum participante para exportar com os filtros atuais" : undefined;

  return (
    <div className="bg-card rounded-2xl border border-border p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-lg font-bold text-foreground">Participantes</h2>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          {/* Barra de Busca */}
          <Input
            placeholder="Buscar por nome ou e-mail..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full sm:max-w-xs"
          />

          {/* Filtro Rápido por Evento */}
          <select
            value={selectedEventId}
            onChange={(e) => {
              setSelectedEventId(e.target.value);
              setCurrentPage(1);
            }}
            aria-label="Filtrar por evento"
            className="px-3 py-2 rounded-md border border-border bg-background text-sm text-foreground"
          >
            <option value="all">Todos os Eventos</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title}
              </option>
            ))}
          </select>

          {/* Exportação (todas as páginas do filtro atual) */}
          <div className="flex gap-2" title={exportHint}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[40px]"
              disabled={noRows || exporting !== null}
              aria-disabled={noRows || exporting !== null}
              title={exportHint ?? "Baixar a lista filtrada em Excel (.xlsx)"}
              onClick={() => handleExport("xlsx")}
            >
              {exporting === "xlsx" ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 mr-1.5" aria-hidden="true" />
              )}
              Exportar Excel
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[40px]"
              disabled={noRows || exporting !== null}
              aria-disabled={noRows || exporting !== null}
              title={exportHint ?? "Baixar a lista filtrada em PDF"}
              onClick={() => handleExport("pdf")}
            >
              {exporting === "pdf" ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileText className="w-4 h-4 mr-1.5" aria-hidden="true" />
              )}
              Exportar PDF
            </Button>
          </div>
        </div>
      </div>

      {loading ? (
        <ParticipantsTableSkeleton rows={itemsPerPage} />
      ) : paginatedParticipants.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-3 px-4 font-medium">Nome</th>
                <th className="py-3 px-4 font-medium">E-mail</th>
                <th className="py-3 px-4 font-medium">Evento</th>
                <th className="py-3 px-4 font-medium">Ingresso / Setor</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Data</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {paginatedParticipants.map((p) => (
                <tr
                  key={p.id}
                  className="hover:bg-secondary/50 transition-colors"
                >
                  <td className="py-3 px-4 font-medium text-foreground">
                    {p.name}
                  </td>
                  <td className="py-3 px-4 text-muted-foreground">{p.email}</td>
                  <td className="py-3 px-4 text-foreground">{p.event_title}</td>
                  <td className="py-3 px-4 text-muted-foreground">
                    {p.ticket_type}
                  </td>
                  <td className="py-3 px-4">
                    <Badge
                      variant={p.status === "Utilizado" ? "outline" : "default"}
                    >
                      {p.status}
                    </Badge>
                  </td>
                  <td className="py-3 px-4 text-muted-foreground">{p.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-center py-8 text-muted-foreground">
          Nenhum participante encontrado.
        </div>
      )}

      {/* Controles de Paginação */}
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between pt-4 border-t border-border gap-2">
          <p className="text-sm text-muted-foreground">
            Mostrando página {currentPage} de {totalPages} (
            {filteredParticipants.length} no total)
          </p>
          <div className="flex flex-wrap gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
            >
              Anterior
            </Button>

            {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
              <Button
                key={page}
                variant={currentPage === page ? "default" : "outline"}
                size="sm"
                onClick={() => setCurrentPage(page)}
              >
                {page}
              </Button>
            ))}

            <Button
              variant="outline"
              size="sm"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
            >
              Próxima
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

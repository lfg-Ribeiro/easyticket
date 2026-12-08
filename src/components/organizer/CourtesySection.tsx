import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Crown, Gift } from "lucide-react";
import { AdminCourtesyModal } from "@/components/organizer/AdminCourtesyModal";
import { CourtesyList } from "@/components/organizer/CourtesyList";
import { IssueCourtesyModal } from "@/components/organizer/IssueCourtesyModal";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { isPlatformOwner } from "@/lib/permissions";
import { queryKeys } from "@/lib/queryClient";

interface CourtesySectionProps {
  /** Eventos visíveis para quem está logado (os do produtor, ou todos para admin/master). */
  events: { id: string; title: string; event_date?: string | null }[];
  /** Eventos ainda carregando (a lista mostra o esqueleto em vez de piscar "vazio"). */
  eventsLoading?: boolean;
}

/**
 * Seção "Cortesias" do painel do organizador:
 *  - "Emitir Cortesia" (3.2): produtores/admins, para os eventos que enxergam;
 *  - "Cortesia Master" (3.1): SOMENTE donos da plataforma (permissions.ts); a RPC valida de novo no servidor.
 */
export function CourtesySection({ events, eventsLoading = false }: CourtesySectionProps) {
  const { user, canAccessOrganizer } = useAuth();
  const [issueOpen, setIssueOpen] = useState(false);
  const [masterOpen, setMasterOpen] = useState(false);
  const queryClient = useQueryClient();
  // Cortesia emitida: a lista do produtor e "Meus Ingressos" recarregam sem F5
  const refreshAfterIssue = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.organizer.courtesies });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketsAll });
  };

  const owner = isPlatformOwner(user?.email);
  if (!canAccessOrganizer && !owner) return null;

  return (
    <section aria-labelledby="courtesies-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="courtesies-title" className="flex items-center gap-2 text-lg font-bold text-foreground">
          <Gift className="h-5 w-5 text-primary" aria-hidden="true" />
          Cortesias
        </h2>
        <div className="flex flex-wrap gap-2">
          {owner && (
            <Button variant="outline" onClick={() => setMasterOpen(true)}>
              <Crown className="mr-2 h-4 w-4" aria-hidden="true" />
              Cortesia Master
            </Button>
          )}
          <Button variant="gradient" disabled={events.length === 0} onClick={() => setIssueOpen(true)}>
            <Gift className="mr-2 h-4 w-4" aria-hidden="true" />
            Emitir Cortesia
          </Button>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-6">
        <CourtesyList events={events} eventsLoading={eventsLoading} />
      </div>

      <IssueCourtesyModal
        open={issueOpen}
        onOpenChange={setIssueOpen}
        events={events}
        onIssued={refreshAfterIssue}
      />
      {owner && <AdminCourtesyModal open={masterOpen} onOpenChange={setMasterOpen} onIssued={refreshAfterIssue} />}
    </section>
  );
}

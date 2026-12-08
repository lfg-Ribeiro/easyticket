import { QueryClient, type QueryClientConfig } from "@tanstack/react-query";

/**
 * Cache de dados da SPA (Roadmap 3.2).
 *
 * Navegar Home ↔ Evento ↔ Meus Ingressos ↔ Painel reaproveita o que já foi carregado:
 *  - staleTime 5 min: dentro dessa janela, voltar a uma tela não refaz a consulta;
 *  - gcTime 30 min: telas fora de uso guardam os dados por 30 min (voltar não mostra esqueleto);
 *  - refetchOnWindowFocus false: trocar de app/aba no celular não dispara recarga nem "pisca";
 *  - retry 1: uma nova tentativa em falha de rede, sem segurar a tela por muito tempo.
 *
 * Quando algo muda (criar/editar evento, ativar lote, emitir/revogar cortesia, transferir
 * ingresso, compra concluída) as telas invalidam as chaves de `queryKeys` e recarregam em
 * segundo plano, sem esqueleto.
 */
export const QUERY_DEFAULTS = {
  staleTime: 1000 * 60 * 5,
  gcTime: 1000 * 60 * 30,
  refetchOnWindowFocus: false,
  retry: 1,
} as const;

export function createAppQueryClient(config: QueryClientConfig = {}): QueryClient {
  return new QueryClient({
    ...config,
    defaultOptions: {
      ...config.defaultOptions,
      queries: { ...QUERY_DEFAULTS, ...config.defaultOptions?.queries },
    },
  });
}

/** Chaves padronizadas do cache. Invalide pelo prefixo (ex.: queryKeys.organizer.all). */
export const queryKeys = {
  /** Vitrine pública (Home e /eventos). */
  publicEvents: ["events", "public"] as const,
  /** Prefixo de todas as páginas de evento. */
  eventAll: ["event"] as const,
  /** Página do evento, por slug (minúsculo) ou id. */
  event: (slugOrId: string) => ["event", slugOrId] as const,
  /** Prefixo de "Meus Ingressos" (de qualquer usuário). */
  ticketsAll: ["tickets"] as const,
  tickets: (userId: string | null | undefined) => ["tickets", userId ?? null] as const,
  organizer: {
    all: ["organizer"] as const,
    dashboard: (userId: string | null | undefined, canManageEvents: boolean) =>
      ["organizer", "dashboard", userId ?? null, { canManageEvents }] as const,
    participants: (eventIds: string[]) => ["organizer", "participants", [...eventIds].sort()] as const,
    sales: (period: string, eventIds: string[] | undefined) =>
      ["organizer", "sales", period, eventIds ? [...eventIds].sort() : "all"] as const,
    courtesies: ["organizer", "courtesies"] as const,
    affiliates: (eventId: string) => ["organizer", "affiliates", eventId] as const,
    batches: (eventId: string) => ["organizer", "batches", eventId] as const,
  },
};

/**
 * Evento criado/editado/excluído ou lote ativado: vitrine, página do evento e painel
 * recarregam (em segundo plano quando já há dados na tela).
 */
export function invalidateEventData(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["events"] }),
    client.invalidateQueries({ queryKey: queryKeys.eventAll }),
    client.invalidateQueries({ queryKey: queryKeys.organizer.all }),
  ]);
}

/** Compra concluída: estoque/preços públicos, "Meus Ingressos" e métricas do painel. */
export function invalidatePurchaseData(client: QueryClient) {
  return Promise.all([
    invalidateEventData(client),
    client.invalidateQueries({ queryKey: queryKeys.ticketsAll }),
  ]);
}

/** Instância única da aplicação. */
export const queryClient = createAppQueryClient();

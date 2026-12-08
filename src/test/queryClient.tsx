/* eslint-disable react-refresh/only-export-components -- utilitário de teste (sem fast refresh) */
import { useState, type ReactNode } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { createAppQueryClient } from "@/lib/queryClient";

/**
 * QueryClient de teste: mesmas regras de cache da aplicação (staleTime/gcTime/foco), mas sem
 * nova tentativa (um erro aparece na hora) e sem coleta durante o teste.
 */
export function createTestQueryClient(): QueryClient {
  return createAppQueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
}

/** Provider com um QueryClient próprio (um cache novo por render). */
export function FreshQueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(createTestQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Wrapper que compartilha um QueryClient entre renders (para testar navegação com cache). */
export function withQueryClient(client: QueryClient) {
  return function SharedQueryProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

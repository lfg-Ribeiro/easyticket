import { describe, expect, it } from "vitest";
import {
  QUERY_DEFAULTS,
  createAppQueryClient,
  invalidateEventData,
  invalidatePurchaseData,
  queryClient,
  queryKeys,
} from "./queryClient";

describe("QueryClient da aplicação (Roadmap 3.2)", () => {
  it("instância global: staleTime 5 min, gcTime 30 min, sem recarga no foco, 1 nova tentativa", () => {
    const queries = queryClient.getDefaultOptions().queries!;
    expect(queries.staleTime).toBe(5 * 60 * 1000);
    expect(queries.gcTime).toBe(30 * 60 * 1000);
    expect(queries.refetchOnWindowFocus).toBe(false);
    expect(queries.retry).toBe(1);
    expect(QUERY_DEFAULTS).toEqual({ staleTime: 300_000, gcTime: 1_800_000, refetchOnWindowFocus: false, retry: 1 });
  });

  it("o App usa a instância configurada (e não um new QueryClient() sem opções)", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const app = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf8");
    expect(app).toMatch(/import \{ queryClient \} from "@\/lib\/queryClient"/);
    expect(app).toContain("<QueryClientProvider client={queryClient}>");
    expect(app).not.toMatch(/new QueryClient\(/);
  });

  it("createAppQueryClient aceita ajustes sem perder os padrões", () => {
    const client = createAppQueryClient({ defaultOptions: { queries: { retry: false } } });
    const queries = client.getDefaultOptions().queries!;
    expect(queries.retry).toBe(false);
    expect(queries.staleTime).toBe(QUERY_DEFAULTS.staleTime);
    expect(queries.gcTime).toBe(QUERY_DEFAULTS.gcTime);
    expect(queries.refetchOnWindowFocus).toBe(false);
  });

  it("chaves padronizadas", () => {
    expect(queryKeys.publicEvents).toEqual(["events", "public"]);
    expect(queryKeys.event("festa")).toEqual(["event", "festa"]);
    expect(queryKeys.tickets("u1")).toEqual(["tickets", "u1"]);
    expect(queryKeys.tickets(undefined)).toEqual(["tickets", null]);
    expect(queryKeys.organizer.dashboard("u1", true)).toEqual(["organizer", "dashboard", "u1", { canManageEvents: true }]);
    // a ordem dos eventos não muda a chave (mesmo cache)
    expect(queryKeys.organizer.participants(["e2", "e1"])).toEqual(queryKeys.organizer.participants(["e1", "e2"]));
    expect(queryKeys.organizer.participants(["e1"])).toEqual(["organizer", "participants", ["e1"]]);
  });

  it("mudança de evento invalida vitrine, página do evento e painel (e não 'Meus Ingressos')", async () => {
    const client = createAppQueryClient();
    const keys = [
      queryKeys.publicEvents,
      queryKeys.event("festa"),
      queryKeys.organizer.dashboard("u1", true),
      queryKeys.organizer.batches("e1"),
      queryKeys.tickets("u1"),
    ];
    keys.forEach((key) => client.setQueryData(key, "dado"));

    await invalidateEventData(client);
    const invalid = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect(keys.slice(0, 4).map(invalid)).toEqual([true, true, true, true]);
    expect(invalid(queryKeys.tickets("u1"))).toBe(false);

    await invalidatePurchaseData(client);
    expect(invalid(queryKeys.tickets("u1"))).toBe(true);
  });
});

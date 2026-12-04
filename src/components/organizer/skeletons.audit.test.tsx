import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import { AffiliatesSection } from "./AffiliatesSection";
import { CourtesyList } from "./CourtesyList";
import {
  AdminUsersListSkeleton,
  AffiliateReportSkeleton,
  AffiliatesListSkeleton,
  CourtesyListSkeleton,
} from "./OrganizerSkeletons";

const mock = vi.hoisted(() => ({ state: null as unknown as ReturnType<typeof createMockState> }));
vi.mock("@/integrations/supabase/client", async () => {
  const helpers = await import("@/test/supabaseMock");
  mock.state = helpers.createMockState();
  return { supabase: helpers.createSupabaseMock(mock.state) };
});
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const EVENTS = [{ id: "e1", title: "Festa A" }];
const headers = (root: HTMLElement) => Array.from(root.querySelectorAll("th")).map((th) => th.textContent);

beforeEach(() => {
  mock.state.queries = [];
  mock.state.ignoreFilters = false;
  mock.state.db = {
    tickets: [
      {
        id: "t1", event_id: "e1", qr_code: "TICKET-AAAAAAAA-1-BBBBBBBB", guest_name: "Ana Souza", guest_email: "ana@x.com",
        guest_cpf: "52998224725", check_in_status: "valid", courtesy_type: "organizer", is_complimentary: true, created_at: "2026-11-18T10:00:00Z",
      },
    ],
    event_affiliates: [{ id: "a1", event_id: "e1", name: "Atlética", ref_code: "atletica", commission_percent: 10, created_at: "2026-11-01T00:00:00Z" }],
    orders: [{ event_id: "e1", referred_by: "atletica", quantity: 1, subtotal: 50, payment_status: "confirmed" }],
  };
});

describe("Cortesias — esqueleto com o mesmo layout da tabela", () => {
  it("cabeçalho idêntico ao da tabela real (zero salto de layout)", async () => {
    const real = render(<CourtesyList events={EVENTS} />);
    await screen.findByText("Ana Souza");
    const realHeaders = headers(real.container);
    expect(realHeaders).toEqual(["Convidado", "E-mail", "CPF", "Evento", "Status", "Ações"]);
    real.unmount();

    const skeleton = render(<CourtesyListSkeleton />);
    expect(headers(skeleton.container)).toEqual(realHeaders);
    expect(skeleton.container.querySelectorAll("tbody tr")).toHaveLength(4);
    expect(skeleton.container.querySelectorAll("tbody tr:first-child td")).toHaveLength(6);
    expect(skeleton.container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(10);
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Carregando cortesias…")).toBeInTheDocument();
  });

  it("com os eventos ainda carregando, mostra o esqueleto e NÃO pisca 'Nenhuma cortesia emitida ainda'", async () => {
    const { rerender } = render(<CourtesyList events={[]} eventsLoading />);
    // dá tempo para a consulta de cortesias terminar antes dos eventos
    await waitFor(() => expect(mock.state.queries.some((q) => q.table === "tickets")).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByText("Carregando cortesias…")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma cortesia emitida ainda")).not.toBeInTheDocument();
    expect(screen.queryByText("Ana Souza")).not.toBeInTheDocument();

    rerender(<CourtesyList events={EVENTS} eventsLoading={false} />);
    expect(await screen.findByText("Ana Souza")).toBeInTheDocument();
    expect(screen.queryByText("Carregando cortesias…")).not.toBeInTheDocument();
  });

  it("sem cortesias de verdade, o estado vazio aparece só depois de tudo carregar", async () => {
    mock.state.db.tickets = [];
    const { rerender } = render(<CourtesyList events={[]} eventsLoading />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("Nenhuma cortesia emitida ainda")).not.toBeInTheDocument();
    rerender(<CourtesyList events={EVENTS} eventsLoading={false} />);
    expect(await screen.findByText("Nenhuma cortesia emitida ainda")).toBeInTheDocument();
  });
});

describe("Comissionados — esqueletos do cadastro e do relatório", () => {
  it("ao abrir, mostra esqueleto da lista de comissionados e do relatório (sem texto solto)", async () => {
    render(<AffiliatesSection events={EVENTS} />);
    // primeira renderização, antes das consultas terminarem
    expect(screen.getByText("Carregando comissionados…")).toBeInTheDocument();
    expect(screen.getByText("Carregando relatório…")).toBeInTheDocument();

    await screen.findByTestId("row-total");
    expect(screen.queryByText("Carregando comissionados…")).not.toBeInTheDocument();
    expect(screen.queryByText("Carregando relatório…")).not.toBeInTheDocument();
  });

  it("o esqueleto do relatório tem as mesmas 6 colunas e os 4 cartões de resumo do relatório real", async () => {
    const real = render(<AffiliatesSection events={EVENTS} />);
    await screen.findByTestId("row-total");
    const realHeaders = headers(real.container);
    const realCards = real.container.querySelectorAll(".rounded-xl.bg-secondary.p-4").length;
    expect(realHeaders).toHaveLength(6);
    expect(realCards).toBe(4);
    real.unmount();

    const skeleton = render(<AffiliateReportSkeleton />);
    expect(headers(skeleton.container)).toEqual(realHeaders);
    expect(skeleton.container.querySelectorAll(".rounded-xl.bg-secondary.p-4")).toHaveLength(realCards);
  });

  it("esqueleto da lista de comissionados tem linhas com nome, código e ações", () => {
    const { container } = render(<AffiliatesListSkeleton rows={3} />);
    expect(container.querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  });
});

describe("Gestão de acessos", () => {
  it("esqueleto da lista de usuários é acessível e tem linhas com badge e ação", () => {
    const { container } = render(<AdminUsersListSkeleton rows={5} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(within(status).getByText("Carregando usuários…")).toBeInTheDocument();
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThanOrEqual(5 * 4);
  });

  it("a página AdminUsers usa o esqueleto no lugar do texto 'Carregando...'", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "src/pages/AdminUsers.tsx"), "utf8");
    expect(source).toContain("<AdminUsersListSkeleton />");
    expect(source).not.toContain("Carregando...");
  });
});

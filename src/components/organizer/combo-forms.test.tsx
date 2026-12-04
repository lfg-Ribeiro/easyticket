import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEventForm } from "./CreateEventForm";
import { EditEventForm } from "./EditEventForm";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  inserts: [] as { table: string; rows: unknown }[],
  updates: [] as { table: string; values: Row; id: unknown }[],
  deletes: [] as { table: string; ids: unknown }[],
  queries: [] as { table: string; filters: [string, unknown][] }[],
}));

const auth = vi.hoisted(() => ({ user: { id: "u1" }, isMasterAdmin: false }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

// Query builder encadeável: filtros .eq() são aplicados; o resto é ignorado
vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    const result = () => {
      db.queries.push({ table, filters: [...filters] });
      const rows = (db.tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v));
      return { data: rows, error: null };
    };
    const api: Record<string, unknown> = {
      select: () => api,
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return api;
      },
      is: () => api,
      gte: () => api,
      order: () => api,
      maybeSingle: async () => ({ data: result().data[0] ?? null, error: null }),
      then: (resolve: (r: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
      update: (values: Row) => ({
        eq: async (_c: string, id: unknown) => {
          db.updates.push({ table, values, id });
          return { error: null };
        },
      }),
      insert: (rows: unknown) => {
        db.inserts.push({ table, rows });
        const done = Promise.resolve({ data: null, error: null });
        return Object.assign(done, { select: () => ({ single: async () => ({ data: { id: "new-event" }, error: null }) }) });
      },
      delete: () => ({
        eq: async () => ({}),
        in: async (_c: string, ids: unknown) => {
          db.deletes.push({ table, ids });
          return { error: null };
        },
      }),
    };
    return api;
  };
  return { supabase: { from, storage: { from: () => ({ upload: vi.fn(), getPublicUrl: vi.fn() }) } } };
});

vi.mock("@/components/ui/select", async () => {
  const React = await import("react");
  const Ctx = React.createContext<(value: string) => void>(() => {});
  return {
    Select: ({ onValueChange, children }: { onValueChange: (v: string) => void; children: React.ReactNode }) => (
      <Ctx.Provider value={onValueChange}>{children}</Ctx.Provider>
    ),
    SelectTrigger: ({ children, ...props }: React.ComponentProps<"button">) => <button type="button" {...props}>{children}</button>,
    SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const onValueChange = React.useContext(Ctx);
      return <button type="button" onClick={() => onValueChange(value)}>{children}</button>;
    },
  };
});

const field = (group: HTMLElement, label: string | RegExp) => within(group).getByLabelText(label) as HTMLInputElement;
const set = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => {
  db.inserts.length = 0;
  db.updates.length = 0;
  db.deletes.length = 0;
  db.queries.length = 0;
  db.tables = {
    events: [
      { id: "e1", title: "Esquenta", event_date: "2026-12-19", event_time: "22:00:00", location: "Rua A", venue: "A", category: "Shows", published: true, fee_absorbed: false, show_remaining_tickets: false, organizer_id: "u1" },
      { id: "x1", title: "Festa Principal", event_date: "2026-12-20", organizer_id: "u1" },
    ],
    ticket_batches: [
      { id: "xb1", event_id: "x1", name: "Lote 1", sector_name: "Pista", available_quantity: 30, price: 80, sort_order: 0 },
      { id: "xb0", event_id: "x1", name: "Lote 0", sector_name: "Pista", available_quantity: 0, price: 60, sort_order: -1 },
      { id: "xb2", event_id: "x1", name: "Lote 1", sector_name: "Camarote", available_quantity: 5, price: 300, sort_order: 1 },
      { id: "b1", event_id: "e1", name: "Lote 1", price: 50, total_quantity: 100, available_quantity: 100, is_active: true, sort_order: 0, sector_name: "VIP" },
    ],
    ticket_combos: [],
  };
});

const goToTickets = () => {
  set(document.getElementById("event-title")!, "Esquenta");
  fireEvent.click(screen.getByRole("button", { name: "Shows" }));
  set(document.getElementById("event-date")!, "2026-12-19");
  set(document.getElementById("event-time")!, "22:00");
  set(document.getElementById("event-location")!, "Parque, Foz");
  fireEvent.click(screen.getByRole("button", { name: /próximo: ingressos/i }));
  set(document.getElementById("batch-1-price")!, "50");
  set(document.getElementById("batch-1-quantity")!, "100");
};

describe("Combos Promocionais — Criar evento", () => {
  it("interruptor LIGADO: escolhe um evento do organizador e o lote/setor dele; salva o combo vinculado", async () => {
    render(<CreateEventForm open onOpenChange={() => {}} />);
    goToTickets();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar combo" }));
    const group = screen.getByRole("group", { name: "Combo Combo 1" });
    set(field(group, "Título do combo"), "Combo Esquenta + Festa");
    set(field(group, "Descrição"), "Dois rolês");
    set(field(group, "Preço promocional (R$)"), "110");
    set(field(group, "Quantidade disponível"), "40");
    expect(within(group).queryByLabelText("Evento parceiro")).not.toBeInTheDocument();
    expect(field(group, "Instruções de retirada/uso no parceiro")).toBeInTheDocument();

    fireEvent.click(within(group).getByRole("switch", { name: "Gerar ingresso automático para o Evento X?" }));
    expect(within(group).queryByLabelText("Instruções de retirada/uso no parceiro")).not.toBeInTheDocument();
    const eventSelect = field(group, "Evento parceiro");
    await waitFor(() => expect(within(eventSelect).getByRole("option", { name: /Festa Principal — 20\/12\/2026/ })).toBeInTheDocument());
    // só eventos do próprio organizador
    expect(db.queries.find((q) => q.table === "events")?.filters).toContainEqual(["organizer_id", "u1"]);
    set(eventSelect, "x1");

    const batchSelect = field(group, "Lote/setor do evento parceiro");
    await waitFor(() => expect(within(batchSelect).getByRole("option", { name: /Pista · Lote 1 — R\$\s80,00 \(restam 30\)/ })).toBeInTheDocument());
    expect(within(batchSelect).queryByRole("option", { name: /Lote 0/ })).not.toBeInTheDocument(); // esgotado
    set(batchSelect, "xb1");

    fireEvent.click(screen.getByRole("button", { name: /próximo: taxas/i }));
    fireEvent.click(screen.getByRole("button", { name: /criar evento/i }));
    await waitFor(() => expect(db.inserts.some((i) => i.table === "ticket_combos")).toBe(true));
    const [row] = db.inserts.find((i) => i.table === "ticket_combos")!.rows as Row[];
    expect(row).toMatchObject({
      event_id: "new-event", title: "Combo Esquenta + Festa", description: "Dois rolês", price: 110, total_quantity: 40,
      available_quantity: 40, primary_sector_name: "Geral", auto_generate_partner_ticket: true, partner_event_id: "x1",
      partner_batch_id: "xb1", partner_instructions: null, is_active: true,
    });
  });

  it("interruptor DESLIGADO: exige instruções de uso no parceiro e salva sem lote parceiro", async () => {
    render(<CreateEventForm open onOpenChange={() => {}} />);
    goToTickets();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar combo" }));
    const group = screen.getByRole("group", { name: "Combo Combo 1" });
    set(field(group, "Título do combo"), "Combo Bar");
    set(field(group, "Preço promocional (R$)"), "70");
    set(field(group, "Quantidade disponível"), "10");

    fireEvent.click(screen.getByRole("button", { name: /próximo: taxas/i }));
    expect(await within(group).findByText(/Explique como usar o combo no parceiro/)).toBeInTheDocument();
    expect(field(group, "Instruções de retirada/uso no parceiro")).toHaveAttribute("aria-invalid", "true");

    set(field(group, "Instruções de retirada/uso no parceiro"), "Apresente este QR Code no bar parceiro até 01h");
    expect(within(group).queryByText(/Explique como usar/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /próximo: taxas/i }));
    fireEvent.click(screen.getByRole("button", { name: /criar evento/i }));
    await waitFor(() => expect(db.inserts.some((i) => i.table === "ticket_combos")).toBe(true));
    const [row] = db.inserts.find((i) => i.table === "ticket_combos")!.rows as Row[];
    expect(row).toMatchObject({
      auto_generate_partner_ticket: false, partner_event_id: null, partner_batch_id: null,
      partner_instructions: "Apresente este QR Code no bar parceiro até 01h",
    });
  });

  it("setor do combo vem dos setores dos lotes do evento", () => {
    render(<CreateEventForm open onOpenChange={() => {}} />);
    goToTickets();
    fireEvent.click(screen.getByRole("button", { name: /adicionar setor/i })); // cria o setor "Pista"
    fireEvent.click(screen.getByRole("button", { name: "Adicionar combo" }));
    const sector = field(screen.getByRole("group", { name: "Combo Combo 1" }), "Setor no evento atual");
    expect(Array.from((sector as unknown as HTMLSelectElement).options).map((o) => o.value)).toEqual(["Geral", "Pista"]);
  });
});

describe("Combos Promocionais — Editar evento", () => {
  beforeEach(() => {
    db.tables.ticket_combos = [
      { id: "c1", event_id: "e1", title: "Combo Vendido", description: null, price: 110, total_quantity: 20, available_quantity: 15,
        primary_sector_name: "VIP", auto_generate_partner_ticket: true, partner_event_id: "x1", partner_batch_id: "xb1", partner_instructions: null, is_active: true },
      { id: "c2", event_id: "e1", title: "Combo Novo", description: "", price: 70, total_quantity: 10, available_quantity: 10,
        primary_sector_name: "VIP", auto_generate_partner_ticket: false, partner_event_id: null, partner_batch_id: null, partner_instructions: "No bar", is_active: true },
    ];
  });

  it("carrega os combos; combo vendido só desativa; combo sem vendas é removido; estoque = total - vendidos", async () => {
    render(<EditEventForm eventId="e1" open onOpenChange={() => {}} />);
    const sold = await screen.findByRole("group", { name: "Combo Combo Vendido" });
    const fresh = screen.getByRole("group", { name: "Combo Combo Novo" });
    expect(within(sold).queryByRole("button", { name: /Remover combo/ })).not.toBeInTheDocument();
    expect(within(sold).getByText("5 vendido(s) · Ativo")).toBeInTheDocument();
    await waitFor(() => expect(field(sold, "Lote/setor do evento parceiro")).toHaveValue("xb1"));
    // evento atual não aparece como parceiro
    expect(within(field(sold, "Evento parceiro")).queryByRole("option", { name: /Esquenta/ })).not.toBeInTheDocument();

    set(field(sold, "Quantidade disponível"), "3");
    fireEvent.click(screen.getByRole("button", { name: /salvar alterações/i }));
    expect(await within(sold).findByText(/Já foram vendidas 5 unidades/)).toBeInTheDocument();
    expect(db.updates.filter((u) => u.table === "ticket_combos")).toHaveLength(0);

    set(field(sold, "Quantidade disponível"), "30");
    fireEvent.click(within(sold).getByRole("switch", { name: "Ativar combo Combo Vendido" }));
    fireEvent.click(within(fresh).getByRole("button", { name: "Remover combo Combo Novo" }));
    fireEvent.click(screen.getByRole("button", { name: /salvar alterações/i }));

    await waitFor(() => expect(db.updates.filter((u) => u.table === "ticket_combos")).toHaveLength(1));
    expect(db.deletes).toContainEqual({ table: "ticket_combos", ids: ["c2"] });
    const update = db.updates.find((u) => u.table === "ticket_combos")!;
    expect(update.id).toBe("c1");
    expect(update.values).toMatchObject({ total_quantity: 30, available_quantity: 25, is_active: false, partner_batch_id: "xb1" });
  });
});

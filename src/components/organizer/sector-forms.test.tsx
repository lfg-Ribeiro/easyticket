import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEventForm } from "./CreateEventForm";
import { EditEventForm } from "./EditEventForm";

const inserts = vi.hoisted(() => [] as { table: string; rows: unknown }[]);
const updates = vi.hoisted(() => [] as { table: string; values: Record<string, unknown>; id?: unknown }[]);
const state = vi.hoisted(() => ({ batchRows: [] as Record<string, unknown>[] }));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const eventRow = {
  id: "e1", title: "Festival", description: "", event_date: "2026-12-20", event_time: "22:00:00", event_end_time: null,
  location: "Rua A", venue: "A", category: "Shows", published: true, fee_absorbed: false, show_remaining_tickets: false,
  cover_image_url: null, organizer_id: "u1",
};

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: () => ({ upload: vi.fn(), getPublicUrl: vi.fn() }) },
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === "events"
            ? { maybeSingle: async () => ({ data: eventRow, error: null }) }
            : { order: async () => ({ data: table === "ticket_combos" ? [] : state.batchRows, error: null }) },
      }),
      update: (values: Record<string, unknown>) => ({
        eq: async (_col: string, id: unknown) => {
          updates.push({ table, values, id });
          return { error: null };
        },
      }),
      insert: (rows: unknown) => {
        inserts.push({ table, rows });
        const result = Promise.resolve({ data: null, error: null });
        return Object.assign(result, { select: () => ({ single: async () => ({ data: { id: "new-event" }, error: null }) }) });
      },
      delete: () => ({ eq: async () => ({}), in: async () => ({}) }),
    }),
  },
}));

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

const byId = (id: string) => document.getElementById(id) as HTMLInputElement;
const change = (id: string, value: string) => fireEvent.change(byId(id), { target: { value } });
const sectorChips = (rowInputId: string) =>
  within(byId(rowInputId).closest("div.space-y-1\\.5") as HTMLElement).getByRole("group", { name: "Sugestões de setor" });

beforeEach(() => {
  inserts.length = 0;
  updates.length = 0;
});

describe("CreateEventForm — setores", () => {
  it("cria lotes por setor, com sequência própria e o 1º lote de cada setor à venda", async () => {
    render(<CreateEventForm open onOpenChange={() => {}} />);
    change("event-title", "Festival");
    fireEvent.click(screen.getByRole("button", { name: "Shows" }));
    change("event-date", "2026-12-20");
    change("event-time", "22:00");
    change("event-location", "Parque, Foz");
    fireEvent.click(screen.getByRole("button", { name: /próximo: ingressos/i }));

    // padrão: setor Geral
    expect(byId("batch-1-sector")).toHaveValue("Geral");
    fireEvent.click(within(sectorChips("batch-1-sector")).getByRole("button", { name: "Pista" }));
    expect(byId("batch-1-sector")).toHaveValue("Pista");
    change("batch-1-price", "50");
    change("batch-1-quantity", "100");

    fireEvent.click(screen.getByRole("button", { name: "Adicionar lote em Pista" }));
    expect(byId("batch-2-name")).toHaveValue("Lote 2");
    expect(byId("batch-2-sector")).toHaveValue("Pista");
    change("batch-2-price", "70");
    change("batch-2-quantity", "100");

    fireEvent.click(screen.getByRole("button", { name: /adicionar setor/i }));
    expect(byId("batch-3-name")).toHaveValue("Lote 1");
    expect(byId("batch-3-sector")).toHaveValue("VIP");
    change("batch-3-price", "150");
    change("batch-3-quantity", "30");

    // digitar um setor só aplica ao sair do campo
    fireEvent.click(screen.getByRole("button", { name: "Adicionar lote em VIP" }));
    change("batch-4-sector", "Área Backstage");
    expect(screen.queryByRole("region", { name: "Setor Área Backstage" })).not.toBeInTheDocument();
    fireEvent.blur(byId("batch-4-sector"));
    expect(screen.getByRole("region", { name: "Setor Área Backstage" })).toBeInTheDocument();
    change("batch-4-name", "Lote 1");
    change("batch-4-price", "400");
    change("batch-4-quantity", "10");

    fireEvent.click(screen.getByRole("button", { name: /próximo: taxas/i }));
    fireEvent.click(screen.getByRole("button", { name: /criar evento/i }));

    await waitFor(() => expect(inserts.some((i) => i.table === "ticket_batches")).toBe(true));
    const rows = inserts.find((i) => i.table === "ticket_batches")!.rows as Record<string, unknown>[];
    expect(rows.map((r) => [r.sector_name, r.name, r.price, r.sort_order, r.is_active, r.status])).toEqual([
      ["Pista", "Lote 1", 50, 0, true, "active"],
      ["Pista", "Lote 2", 70, 1, false, "inactive"],
      ["VIP", "Lote 1", 150, 2, true, "active"],
      ["Área Backstage", "Lote 1", 400, 3, true, "active"],
    ]);
  });
});

describe("EditEventForm — setores", () => {
  beforeEach(() => {
    state.batchRows = [
      { id: "p1", name: "Lote 1", price: 50, total_quantity: 100, available_quantity: 0, is_active: false, sort_order: 0, sector_name: "Pista" },
      { id: "p2", name: "Lote 2", price: 70, total_quantity: 100, available_quantity: 100, is_active: true, sort_order: 1, sector_name: "Pista" },
      { id: "v1", name: "Lote 1", price: 150, total_quantity: 30, available_quantity: 30, is_active: true, sort_order: 2, sector_name: "VIP" },
    ];
  });

  it("ativar um lote só troca o lote ativo daquele setor e salva o setor de cada lote", async () => {
    render(<EditEventForm eventId="e1" open onOpenChange={() => {}} />);
    await waitFor(() => expect(byId("edit-title")).toHaveValue("Festival"));

    expect(screen.getByRole("region", { name: "Setor Pista" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Setor VIP" })).toBeInTheDocument();

    // novo lote no VIP vem numerado pelo setor
    fireEvent.click(screen.getByRole("button", { name: "Lote em VIP" }));
    const vipRegion = screen.getByRole("region", { name: "Setor VIP" });
    const names = within(vipRegion).getAllByLabelText("Nome do lote").map((el) => (el as HTMLInputElement).value);
    expect(names).toEqual(["Lote 1", "Lote 2"]);
    fireEvent.click(within(vipRegion).getAllByRole("button", { name: /^Remover Lote 2/ })[0]);

    fireEvent.click(screen.getByRole("switch", { name: "Ativar Lote 1 (Pista)" }));
    expect(screen.getByRole("switch", { name: "Ativar Lote 1 (Pista)" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Ativar Lote 2 (Pista)" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Ativar Lote 1 (VIP)" })).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /salvar alterações/i }));
    await waitFor(() => expect(updates.filter((u) => u.table === "ticket_batches")).toHaveLength(3));
    const saved = Object.fromEntries(updates.filter((u) => u.table === "ticket_batches").map((u) => [u.id, u.values]));
    expect(saved.p1).toMatchObject({ sector_name: "Pista", is_active: true, status: "active" });
    expect(saved.p2).toMatchObject({ sector_name: "Pista", is_active: false, status: "inactive" });
    expect(saved.v1).toMatchObject({ sector_name: "VIP", is_active: true, status: "active" });
  });
});

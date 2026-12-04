import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEventForm } from "./CreateEventForm";
import { EditEventForm } from "./EditEventForm";

const db = vi.hoisted(() => ({
  insertSpy: vi.fn(),
  updateSpy: vi.fn(),
  eventsInsertError: null as null | { code: string; message: string },
  eventsUpdateError: null as null | { code: string; message: string },
  batches: [] as Record<string, unknown>[],
  eventRow: {} as Record<string, unknown>,
}));
const toast = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: () => ({ upload: vi.fn(), getPublicUrl: vi.fn() }) },
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === "events"
            ? { maybeSingle: async () => ({ data: db.eventRow, error: null }) }
            : { order: async () => ({ data: db.batches, error: null }) },
      }),
      update: (payload: unknown) => {
        db.updateSpy(table, payload);
        return { eq: async () => ({ error: table === "events" ? db.eventsUpdateError : null }) };
      },
      insert: (payload: unknown) => {
        db.insertSpy(table, payload);
        return {
          select: () => ({
            single: async () =>
              table === "events" && db.eventsInsertError
                ? { data: null, error: db.eventsInsertError }
                : { data: { id: "new-id" }, error: null },
          }),
          then: (resolve: (r: { error: null }) => void) => resolve({ error: null }),
        };
      },
      delete: () => ({ eq: async () => ({}), in: async () => ({}) }),
    }),
  },
}));

// Radix Select depende de APIs de ponteiro que o jsdom não tem; um stand-in simples basta aqui.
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
const DUP = { code: "23505", message: 'duplicate key value violates unique constraint "events_slug_lower_unique"' };

beforeEach(() => {
  db.insertSpy.mockClear();
  db.updateSpy.mockClear();
  toast.mockClear();
  db.eventsInsertError = null;
  db.eventsUpdateError = null;
  db.batches = [{ id: "b1", name: "Lote 1", price: 50, total_quantity: 100, available_quantity: 90, is_active: true, sort_order: 0 }];
  db.eventRow = {
    id: "e1", slug: "minha_festa", title: "Minha Festa", description: "", event_date: "2026-12-01", event_time: "22:00:00",
    event_end_time: null, location: "Rua A", venue: "A", category: "Shows", published: true, fee_absorbed: false,
    show_remaining_tickets: false, cover_image_url: null, organizer_id: "o1",
  };
});

describe("CreateEventForm — Link personalizado (Slug)", () => {
  const renderForm = () => render(<CreateEventForm open onOpenChange={() => {}} />);
  const preview = () => screen.getByTestId("slug-preview").textContent ?? "";

  const fillStepOne = (slug?: string) => {
    change("event-title", "Pul Pari Ursanos");
    fireEvent.click(screen.getByRole("button", { name: "Shows" }));
    change("event-date", "2026-12-01");
    change("event-time", "20:00");
    change("event-location", "Arena, Foz");
    if (slug !== undefined) change("event-slug", slug);
  };
  const toStepThree = () => {
    fireEvent.click(screen.getByRole("button", { name: /próximo: ingressos/i }));
    change("batch-1-price", "30");
    change("batch-1-quantity", "100");
    fireEvent.click(screen.getByRole("button", { name: /próximo: taxas/i }));
  };
  const submit = () => fireEvent.click(screen.getByRole("button", { name: /criar evento/i }));
  const eventsInsert = () => db.insertSpy.mock.calls.find((c) => c[0] === "events")?.[1] as Record<string, unknown> | undefined;

  it("campo com exemplo no placeholder e prévia do endereço (gerado a partir do nome enquanto vazio)", () => {
    renderForm();
    expect(byId("event-slug")).toHaveAttribute("placeholder", "pul_pari_ursanos");
    expect(screen.getByText("Link personalizado (Slug)")).toBeInTheDocument();

    change("event-title", "Pul Pari Ursanos");
    expect(preview()).toContain("easyticket.dev.br/event/pul_pari_ursanos");
    expect(preview()).toContain("gerado automaticamente");
  });

  it("sanitiza ao vivo ([a-z0-9_-]) e atualiza a prévia", () => {
    renderForm();
    change("event-slug", "Minha Festa Ação!");
    expect(byId("event-slug")).toHaveValue("minha_festa_acao_");
    expect(preview()).toContain("easyticket.dev.br/event/minha_festa_acao_");
    expect(preview()).not.toContain("gerado automaticamente");
  });

  it("link muito curto: erro inline, não avança de etapa e foca o campo", async () => {
    renderForm();
    fillStepOne("ab");
    fireEvent.click(screen.getByRole("button", { name: /próximo: ingressos/i }));
    expect(screen.getByText("O link deve ter pelo menos 3 caracteres")).toBeInTheDocument();
    expect(byId("event-slug")).toHaveAttribute("aria-invalid", "true");
    expect(byId("event-slug")).toHaveClass("border-destructive");
    expect(screen.queryByText(/Defina os lotes/)).not.toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(byId("event-slug")));

    change("event-slug", "abc");
    expect(screen.queryByText("O link deve ter pelo menos 3 caracteres")).not.toBeInTheDocument();
  });

  it("slug em branco: o INSERT não envia slug (o banco gera pelo título)", async () => {
    renderForm();
    fillStepOne();
    toStepThree();
    submit();
    await waitFor(() => expect(eventsInsert()).toBeDefined());
    expect(eventsInsert()).not.toHaveProperty("slug");
  });

  it("slug informado é finalizado (sem '_' no fim) e enviado no INSERT", async () => {
    renderForm();
    fillStepOne("Minha Festa!");
    toStepThree();
    submit();
    await waitFor(() => expect(eventsInsert()).toBeDefined());
    expect(eventsInsert()?.slug).toBe("minha_festa");
  });

  it("slug duplicado (23505): erro no campo, volta à etapa 1 e não cria lotes", async () => {
    db.eventsInsertError = DUP;
    renderForm();
    fillStepOne("minha_festa");
    toStepThree();
    submit();

    expect(await screen.findByText("Este link já está em uso por outro evento. Escolha outro.")).toBeInTheDocument();
    expect(byId("event-slug")).toHaveAttribute("aria-invalid", "true");
    expect(byId("event-title")).toBeInTheDocument(); // voltou para a etapa 1
    expect(db.insertSpy.mock.calls.some((c) => c[0] === "ticket_batches")).toBe(false);
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/criado/i) }));

    // corrigir o link limpa o erro
    change("event-slug", "minha_festa_2");
    expect(screen.queryByText("Este link já está em uso por outro evento. Escolha outro.")).not.toBeInTheDocument();
  });
});

describe("EditEventForm — Link personalizado (Slug)", () => {
  const renderEdit = async () => {
    render(<EditEventForm eventId="e1" open onOpenChange={() => {}} />);
    await waitFor(() => expect(byId("edit-title")).toHaveValue("Minha Festa"));
  };
  const save = () => fireEvent.click(screen.getByRole("button", { name: /salvar alterações/i }));
  const eventsUpdate = () => db.updateSpy.mock.calls.find((c) => c[0] === "events")?.[1] as Record<string, unknown> | undefined;

  it("carrega o slug atual e mostra a prévia do endereço", async () => {
    await renderEdit();
    expect(byId("edit-slug")).toHaveValue("minha_festa");
    expect(screen.getByTestId("slug-preview").textContent).toContain("easyticket.dev.br/event/minha_festa");
    expect(screen.queryByText(/endereço antigo deixa de funcionar/)).not.toBeInTheDocument();
  });

  it("mudar o slug avisa que o endereço antigo deixa de valer (links com o ID continuam)", async () => {
    await renderEdit();
    change("edit-slug", "Nova Festa");
    expect(byId("edit-slug")).toHaveValue("nova_festa");
    expect(screen.getByTestId("slug-preview").textContent).toMatch(/endereço antigo deixa de funcionar \(links com o ID continuam valendo\)/);
  });

  it("salvar com slug novo envia o slug sanitizado", async () => {
    await renderEdit();
    change("edit-slug", "Nova Festa!");
    save();
    await waitFor(() => expect(eventsUpdate()).toBeDefined());
    expect(eventsUpdate()?.slug).toBe("nova_festa");
  });

  it("slug em branco não é enviado (o banco mantém o link atual)", async () => {
    await renderEdit();
    change("edit-slug", "");
    save();
    await waitFor(() => expect(eventsUpdate()).toBeDefined());
    expect(eventsUpdate()).not.toHaveProperty("slug");
  });

  it("link inválido bloqueia o salvamento com erro inline", async () => {
    await renderEdit();
    change("edit-slug", "ab");
    save();
    expect(screen.getByText("O link deve ter pelo menos 3 caracteres")).toBeInTheDocument();
    expect(db.updateSpy).not.toHaveBeenCalled();
  });

  it("slug duplicado (23505) vira erro no campo, sem toast genérico", async () => {
    db.eventsUpdateError = DUP;
    await renderEdit();
    change("edit-slug", "outra_festa");
    save();
    expect(await screen.findByText("Este link já está em uso por outro evento. Escolha outro.")).toBeInTheDocument();
    expect(byId("edit-slug")).toHaveAttribute("aria-invalid", "true");
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Erro ao salvar evento" }));
    expect(db.updateSpy.mock.calls.some((c) => c[0] === "ticket_batches")).toBe(false);
  });
});

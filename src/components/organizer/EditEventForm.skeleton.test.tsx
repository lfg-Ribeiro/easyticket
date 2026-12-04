import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EditEventForm } from "./EditEventForm";

const gate = vi.hoisted(() => {
  let release: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release: () => release() };
});

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: () => ({ upload: vi.fn(), getPublicUrl: vi.fn() }) },
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === "events"
            ? {
                maybeSingle: async () => {
                  await gate.opened; // segura o carregamento até o teste liberar
                  return {
                    data: {
                      id: "e1", slug: "minha_festa", title: "Minha Festa", description: "", event_date: "2026-12-01",
                      event_time: "22:00:00", event_end_time: null, location: "Rua A", venue: "A", category: "Shows",
                      published: true, fee_absorbed: false, show_remaining_tickets: false, cover_image_url: null, organizer_id: "o1",
                    },
                    error: null,
                  };
                },
              }
            : { order: async () => ({ data: [], error: null }) },
      }),
    }),
  },
}));

describe("Editar evento — carregamento", () => {
  it("mostra o esqueleto do formulário (não um spinner solto) até o evento carregar", async () => {
    render(<EditEventForm eventId="e1" open onOpenChange={() => {}} />);

    const status = await screen.findByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Carregando evento…")).toBeInTheDocument();
    expect(document.querySelector(".animate-spin")).toBeNull();
    expect(document.getElementById("edit-title")).toBeNull();
    expect(status.querySelectorAll(".animate-pulse").length).toBeGreaterThan(8);

    gate.release();
    await waitFor(() => expect(document.getElementById("edit-title")).toHaveValue("Minha Festa"));
    expect(screen.queryByText("Carregando evento…")).not.toBeInTheDocument();
  });
});

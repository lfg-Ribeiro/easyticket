import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import { AffiliatesSection } from "./AffiliatesSection";

const mock = vi.hoisted(() => ({ state: null as unknown as ReturnType<typeof createMockState> }));
vi.mock("@/integrations/supabase/client", async () => {
  const helpers = await import("@/test/supabaseMock");
  mock.state = helpers.createMockState();
  return { supabase: helpers.createSupabaseMock(mock.state) };
});
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const UUID = "123e4567-e89b-12d3-a456-426614174000";

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
  mock.state.db = {
    event_affiliates: [
      { id: "a1", event_id: UUID, name: "Atlética Engenharia", ref_code: "atletica_engenharia", commission_percent: 10, created_at: "2026-11-01T00:00:00Z" },
    ],
    orders: [],
  };
});

describe("Gerador de link de indicação com slug", () => {
  it("Copiar Link usa /event/<slug>?ref=…", async () => {
    render(<AffiliatesSection events={[{ id: UUID, title: "Pul Pari Ursanos", slug: "pul_pari_ursanos" }]} />);
    fireEvent.click(await screen.findByRole("button", { name: /copiar link de atlética engenharia/i }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`https://www.easyticket.dev.br/event/pul_pari_ursanos?ref=atletica_engenharia`),
    );
  });

  it("evento sem slug: mantém o link por id (compatível)", async () => {
    render(<AffiliatesSection events={[{ id: UUID, title: "Evento Antigo", slug: null }]} />);
    fireEvent.click(await screen.findByRole("button", { name: /copiar link de atlética engenharia/i }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`https://www.easyticket.dev.br/event/${UUID}?ref=atletica_engenharia`),
    );
  });
});

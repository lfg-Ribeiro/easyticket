import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Validator from "./Validator";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke },
    from: () => ({
      select: () => ({
        is: () => ({ order: () => Promise.resolve({ data: [{ id: "e1", title: "Festival", event_date: "2026-12-20" }] }) }),
      }),
    }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "v1", email: "porta@x.com" }, loading: false, rolesLoaded: true, isAdmin: false, isValidator: true, signOut: vi.fn() }),
}));
vi.mock("@/hooks/useScannerAudio", () => ({ useScannerAudio: () => ({ playSuccess: vi.fn(), playError: vi.fn() }) }));
// a câmera "lê" um QR assim que o scanner inicia
vi.mock("html5-qrcode", () => ({
  Html5Qrcode: class {
    start(_camera: unknown, _config: unknown, onScan: (qr: string) => void) {
      setTimeout(() => onScan("TICKET-ABC"), 0);
      return Promise.resolve();
    }
    stop() {
      return Promise.resolve();
    }
  },
}));
vi.mock("@/components/ui/select", async () => {
  const React = await import("react");
  const Ctx = React.createContext<(value: string) => void>(() => {});
  return {
    Select: ({ onValueChange, children }: { onValueChange: (v: string) => void; children: React.ReactNode }) => (
      <Ctx.Provider value={onValueChange}>{children}</Ctx.Provider>
    ),
    SelectTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const onValueChange = React.useContext(Ctx);
      return <button type="button" onClick={() => onValueChange(value)}>{children}</button>;
    },
  };
});

const scan = async () => {
  render(
    <MemoryRouter>
      <Validator />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Festival" }));
  fireEvent.click(screen.getByRole("button", { name: /iniciar leitura/i }));
};

beforeEach(() => invoke.mockReset());

describe("Scanner de portaria — setor do ingresso", () => {
  it("check-in com sucesso mostra o setor em destaque", async () => {
    invoke.mockResolvedValue({
      data: { status: "valid", message: "Check-in Realizado!", description: "ok", ticket: { holder_name: "Ana", holder_email: "a@x.com", event_title: "Festival", sector_name: "VIP" } },
      error: null,
    });
    await scan();
    expect(await screen.findByTestId("scan-sector")).toHaveTextContent("VIP");
    expect(screen.getByText("Ingresso Válido")).toBeInTheDocument();
  });

  it("ingresso já utilizado também mostra o setor", async () => {
    invoke.mockResolvedValue({
      data: { status: "used", message: "Atenção: Ingresso já utilizado!", description: "Check-in realizado em…", ticket: { holder_name: "Ana", holder_email: "a@x.com", event_title: "Festival", sector_name: "Camarote" } },
      error: null,
    });
    await scan();
    expect(await screen.findByTestId("scan-sector")).toHaveTextContent("Camarote");
    expect(screen.getByText("Atenção: Ingresso já utilizado!")).toBeInTheDocument();
  });

  it("setor 'Geral' (evento sem setores) não ocupa a tela", async () => {
    invoke.mockResolvedValue({
      data: { status: "valid", message: "Check-in Realizado!", description: "ok", ticket: { holder_name: "Ana", holder_email: "a@x.com", event_title: "Festival", sector_name: "Geral" } },
      error: null,
    });
    await scan();
    expect(await screen.findByText("Ana")).toBeInTheDocument();
    expect(screen.queryByTestId("scan-sector")).not.toBeInTheDocument();
  });

  it("ingresso de combo mostra o selo COMBO com o título", async () => {
    invoke.mockResolvedValue({
      data: { status: "valid", message: "Check-in Realizado!", description: "ok", ticket: { holder_name: "Ana", holder_email: "a@x.com", event_title: "Festa Principal", sector_name: "Pista", combo_title: "Combo Esquenta + Festa" } },
      error: null,
    });
    await scan();
    const combo = await screen.findByTestId("scan-combo");
    expect(combo).toHaveTextContent("COMBO");
    expect(combo).toHaveTextContent("Combo Esquenta + Festa");
    expect(screen.getByTestId("scan-sector")).toHaveTextContent("Pista");
  });

  it("ingresso avulso não mostra selo de combo", async () => {
    invoke.mockResolvedValue({
      data: { status: "valid", message: "ok", description: "ok", ticket: { holder_name: "Ana", holder_email: "a@x.com", event_title: "F", sector_name: "VIP", combo_title: null } },
      error: null,
    });
    await scan();
    expect(await screen.findByTestId("scan-sector")).toBeInTheDocument();
    expect(screen.queryByTestId("scan-combo")).not.toBeInTheDocument();
  });
});

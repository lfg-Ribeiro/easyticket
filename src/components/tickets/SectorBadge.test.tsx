import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { SectorBadge } from "./SectorBadge";
import { TicketCard } from "./TicketCard";
import type { Ticket } from "@/types/event";

const ticket = (sectorName?: string, extra: Partial<Ticket> = {}): Ticket => ({
  id: "t1",
  eventId: "e1",
  event: {
    id: "e1", title: "Festival", description: "", date: "2026-12-20", time: "22:00", location: "Foz",
    venue: "Arena", image: "/c.png", price: 0, category: "", availableTickets: 0, organizer: "",
  },
  quantity: 3,
  totalPrice: 304.5,
  purchaseDate: "2026-12-04T10:00:00Z",
  qrCode: "TICKET-1",
  status: "valid",
  sectorName,
  ...extra,
});

describe("Selo do setor", () => {
  it("aparece para setores nomeados", () => {
    render(<SectorBadge sector="VIP" />);
    expect(screen.getByTestId("sector-badge")).toHaveTextContent("VIP");
  });

  it("não aparece no setor padrão 'Geral' nem sem setor", () => {
    const { container } = render(
      <>
        <SectorBadge sector="Geral" />
        <SectorBadge sector={undefined} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("card de Meus Ingressos mostra o setor do ingresso", () => {
    render(
      <MemoryRouter>
        <TicketCard ticket={ticket("Camarote")} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("sector-badge")).toHaveTextContent("Camarote");
  });

  it("card de ingresso de evento sem setores fica como antes", () => {
    render(
      <MemoryRouter>
        <TicketCard ticket={ticket("Geral")} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("sector-badge")).not.toBeInTheDocument();
  });

  it("ingresso de combo automático: selo do combo + setor, sem bloco de instruções", () => {
    render(
      <MemoryRouter>
        <TicketCard ticket={ticket("Pista", { comboTitle: "Combo Esquenta + Festa" })} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("combo-badge")).toBeInTheDocument();
    expect(screen.getByText("Combo Esquenta + Festa")).toBeInTheDocument();
    expect(screen.getByTestId("sector-badge")).toHaveTextContent("Pista");
    expect(screen.queryByTestId("partner-instructions")).not.toBeInTheDocument();
  });

  it("combo externo: bloco destacado com as instruções do parceiro", () => {
    render(
      <MemoryRouter>
        <TicketCard ticket={ticket("Geral", { comboTitle: "Combo Bar", partnerInstructions: "Apresente este QR Code no bar até 01h" })} />
      </MemoryRouter>,
    );
    const block = screen.getByTestId("partner-instructions");
    expect(block).toHaveTextContent("Combo Bar — no parceiro");
    expect(block).toHaveTextContent("Apresente este QR Code no bar até 01h");
  });
});

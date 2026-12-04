import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { Event } from "@/types/event";
import { EventCard } from "./EventCard";

const UUID = "123e4567-e89b-12d3-a456-426614174000";
const base: Event = {
  id: UUID, title: "Pul Pari Ursanos", description: "", date: "2026-12-01", time: "22:00", location: "Foz", venue: "Arena",
  image: "/cover.png", price: 50, category: "Festa Universitária", availableTickets: 10, organizer: "org",
  activeBatchId: "b1", activeBatchName: "Lote 1", showRemainingTickets: false,
};
const link = (event: Event) => {
  render(<MemoryRouter><EventCard event={event} /></MemoryRouter>);
  return screen.getByRole("link");
};

describe("EventCard — link do cartão", () => {
  it("usa o slug quando o evento tem", () => {
    expect(link({ ...base, slug: "pul_pari_ursanos" })).toHaveAttribute("href", "/event/pul_pari_ursanos");
  });

  it("sem slug, usa o id (links antigos)", () => {
    expect(link({ ...base, slug: null })).toHaveAttribute("href", `/event/${UUID}`);
  });
});

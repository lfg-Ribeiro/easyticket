import { describe, expect, it } from "vitest";
import { EVENT_FALLBACK_COVER, buildEventJsonLd, buildEventsListJsonLd, toEventIsoDate } from "./seo";

const origin = "https://www.easyticket.dev.br";
const base = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "pul-pari",
  title: "Pul Pari",
  description: "  A maior festa\n da fronteira  ",
  date: "2026-12-20",
  time: "22:00:00",
  venue: "Arena Foz",
  location: "Av. das Cataratas, 100 - Foz do Iguaçu",
  image: "https://cdn.example.com/capa.jpg",
  price: 50,
  availableTickets: 120,
};

describe("schema.org Event", () => {
  it("nome, data/hora com fuso, local, imagem, URL e oferta em BRL", () => {
    const ld = buildEventJsonLd({ ...base, sectors: [{ price: 50, soldOut: false }] }, origin);
    expect(ld).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Pul Pari",
      description: "A maior festa da fronteira",
      startDate: "2026-12-20T22:00:00-03:00",
      eventStatus: "https://schema.org/EventScheduled",
      eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
      location: { "@type": "Place", name: "Arena Foz", address: { "@type": "PostalAddress", streetAddress: base.location, addressCountry: "BR" } },
      image: ["https://cdn.example.com/capa.jpg"],
      url: `${origin}/event/pul-pari`,
      offers: { "@type": "Offer", priceCurrency: "BRL", price: "50.00", availability: "https://schema.org/InStock", url: `${origin}/event/pul-pari` },
      organizer: { "@type": "Organization", name: "EasyTicket" },
    });
  });

  it("vários setores à venda => AggregateOffer com menor e maior preço", () => {
    const ld = buildEventJsonLd(
      { ...base, sectors: [{ price: 70, soldOut: false }, { price: 150, soldOut: false }, { price: 30, soldOut: true }] },
      origin,
    );
    expect(ld.offers).toEqual({
      "@type": "AggregateOffer",
      url: `${origin}/event/pul-pari`,
      priceCurrency: "BRL",
      lowPrice: "70.00",
      highPrice: "150.00",
      offerCount: 2,
      availability: "https://schema.org/InStock",
    });
  });

  it("esgotado => SoldOut; combo à venda mantém InStock", () => {
    const soldOut = { ...base, availableTickets: 0, sectors: [{ price: 50, soldOut: true }] };
    expect((buildEventJsonLd(soldOut, origin).offers as { availability: string }).availability).toBe("https://schema.org/SoldOut");
    expect((buildEventJsonLd({ ...soldOut, combos: [{ soldOut: false }] }, origin).offers as { availability: string }).availability).toBe(
      "https://schema.org/InStock",
    );
  });

  it("sem capa própria usa a imagem padrão; sem slug usa o id", () => {
    const ld = buildEventJsonLd({ ...base, slug: null, image: EVENT_FALLBACK_COVER, description: "" }, origin);
    expect(ld.image).toEqual([`${origin}/og-image.png`]);
    expect(ld.url).toBe(`${origin}/event/${base.id}`);
    expect(ld).not.toHaveProperty("description");
  });

  it("data/hora", () => {
    expect(toEventIsoDate("2026-12-20", "9:30")).toBe("2026-12-20T09:30:00-03:00");
    expect(toEventIsoDate("2026-12-20", null)).toBe("2026-12-20");
  });
});

describe("ItemList de /eventos", () => {
  it("lista o link de cada evento na ordem", () => {
    const ld = buildEventsListJsonLd([{ id: "a", slug: "festa-a", title: "A" }, { id: base.id, title: "B" }], origin);
    expect(ld).toMatchObject({
      "@type": "ItemList",
      itemListElement: [
        { "@type": "ListItem", position: 1, url: `${origin}/event/festa-a`, name: "A" },
        { "@type": "ListItem", position: 2, url: `${origin}/event/${base.id}`, name: "B" },
      ],
    });
  });
});

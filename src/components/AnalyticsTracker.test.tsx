import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnalyticsTracker } from "./AnalyticsTracker";
import { saveConsent } from "@/lib/cookieConsent";

const beforeSendRef = vi.hoisted(() => ({ fn: null as null | ((e: { type: string; url: string }) => unknown) }));
vi.mock("@vercel/analytics/react", () => ({
  Analytics: ({ beforeSend }: { beforeSend: (e: { type: string; url: string }) => unknown }) => {
    beforeSendRef.fn = beforeSend;
    return <div data-testid="vercel-analytics" />;
  },
}));

beforeEach(() => localStorage.clear());

const renderTracker = () =>
  render(
    <MemoryRouter initialEntries={["/eventos"]}>
      <AnalyticsTracker />
    </MemoryRouter>,
  );

describe("AnalyticsTracker (Vercel Web Analytics)", () => {
  it("só monta o Vercel Analytics depois de 'Aceitar cookies' (reage na hora)", () => {
    renderTracker();
    expect(screen.queryByTestId("vercel-analytics")).not.toBeInTheDocument();
    act(() => saveConsent("accepted"));
    expect(screen.getByTestId("vercel-analytics")).toBeInTheDocument();
    act(() => saveConsent("essential_only"));
    expect(screen.queryByTestId("vercel-analytics")).not.toBeInTheDocument();
  });

  it("tira dados pessoais da URL antes de enviar", () => {
    saveConsent("accepted");
    renderTracker();
    expect(beforeSendRef.fn?.({ type: "pageview", url: "https://www.easyticket.dev.br/obrigado?email=a@b.com&utm_source=ig" })).toEqual({
      type: "pageview",
      url: "https://www.easyticket.dev.br/obrigado?utm_source=ig",
    });
  });
});

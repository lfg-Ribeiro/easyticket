import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnalyticsTracker } from "./AnalyticsTracker";
import { saveConsent } from "@/lib/cookieConsent";

const beforeSendRef = vi.hoisted(() => ({ fn: null as null | ((e: { type: string; url: string }) => unknown) }));
vi.mock("@vercel/analytics/react", () => ({
  Analytics: ({ beforeSend }: { beforeSend: (e: { type: string; url: string }) => unknown }) => {
    beforeSendRef.fn = beforeSend;
    return <div data-testid="vercel-analytics" />;
  },
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv("VITE_VERCEL_ANALYTICS", "true"); // build na Vercel
});
afterEach(() => vi.unstubAllEnvs());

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

  it("fora da Vercel (Cloudflare Pages, Lovable) não monta o Vercel Analytics, nem com consentimento", () => {
    vi.stubEnv("VITE_VERCEL_ANALYTICS", "false");
    saveConsent("accepted");
    renderTracker();
    expect(screen.queryByTestId("vercel-analytics")).not.toBeInTheDocument();
  });

  it("sem a variável (build fora da Vercel / testes) também fica desligado", () => {
    vi.stubEnv("VITE_VERCEL_ANALYTICS", undefined);
    saveConsent("accepted");
    renderTracker();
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

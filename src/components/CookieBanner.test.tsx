import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CookieBanner } from "./CookieBanner";
import { COOKIE_CONSENT_EVENT, COOKIE_CONSENT_KEY, hasAnalyticsConsent, openCookiePreferences, readConsent } from "@/lib/cookieConsent";

const renderBanner = () =>
  render(
    <MemoryRouter>
      <CookieBanner />
    </MemoryRouter>,
  );

beforeEach(() => localStorage.clear());

describe("CookieBanner + consentimento", () => {
  it("aparece sem escolha salva; 'Aceitar cookies' salva e avisa o analytics na hora", () => {
    const listener = vi.fn();
    window.addEventListener(COOKIE_CONSENT_EVENT, listener);
    renderBanner();
    fireEvent.click(screen.getByRole("button", { name: "Aceitar cookies" }));
    expect(screen.queryByRole("region", { name: /cookies/i })).not.toBeInTheDocument();
    expect(readConsent()?.status).toBe("accepted");
    expect(hasAnalyticsConsent()).toBe(true);
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toBe("accepted");
    window.removeEventListener(COOKIE_CONSENT_EVENT, listener);
  });

  it("'Apenas essenciais' não libera analytics", () => {
    renderBanner();
    fireEvent.click(screen.getByRole("button", { name: "Apenas essenciais" }));
    expect(JSON.parse(localStorage.getItem(COOKIE_CONSENT_KEY)!).status).toBe("essential_only");
    expect(hasAnalyticsConsent()).toBe(false);
  });

  it("com escolha salva não aparece; 'Preferências de cookies' reabre", () => {
    localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify({ status: "accepted", updatedAt: "x" }));
    renderBanner();
    expect(screen.queryByRole("region", { name: /cookies/i })).not.toBeInTheDocument();
    act(() => openCookiePreferences());
    expect(screen.getByRole("region", { name: /cookies/i })).toBeInTheDocument();
  });

  it("valor inválido no storage conta como 'sem escolha'", () => {
    localStorage.setItem(COOKIE_CONSENT_KEY, "{lixo");
    renderBanner();
    expect(screen.getByRole("region", { name: /cookies/i })).toBeInTheDocument();
    expect(hasAnalyticsConsent()).toBe(false);
  });
});

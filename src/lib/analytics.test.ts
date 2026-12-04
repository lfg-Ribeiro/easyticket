import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetAnalyticsForTests,
  cartToAnalyticsItems,
  getMeasurementId,
  initAnalytics,
  sanitizeUrlForAnalytics,
  trackBeginCheckout,
  trackPageView,
  trackPurchase,
  trackViewEvent,
} from "./analytics";
import { COOKIE_CONSENT_KEY, saveConsent } from "./cookieConsent";

const gaScript = () => document.head.querySelector('script[src*="googletagmanager.com/gtag/js"]');
/** eventos enviados ao GA: entradas ["event", nome, params] no dataLayer */
const sent = () =>
  (window.dataLayer ?? [])
    .map((args) => Array.from(args as ArrayLike<unknown>))
    .filter((a) => a[0] === "event")
    .map((a) => ({ name: a[1] as string, params: a[2] as Record<string, unknown> }));

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = "";
  delete window.dataLayer;
  delete window.gtag;
  __resetAnalyticsForTests();
  window.history.pushState({}, "", "/");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GA4 sem VITE_GA_MEASUREMENT_ID", () => {
  it("não carrega nada nem quebra, mesmo com consentimento", () => {
    vi.stubEnv("VITE_GA_MEASUREMENT_ID", "");
    const error = vi.spyOn(console, "error");
    saveConsent("accepted");
    const stop = initAnalytics();
    trackPageView("/");
    trackViewEvent({ id: "e1", title: "Show" });
    expect(gaScript()).toBeNull();
    expect(window.dataLayer).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    stop();
  });

  it("valida o formato do ID", () => {
    expect(getMeasurementId("G-ABC123XYZ")).toBe("G-ABC123XYZ");
    expect(getMeasurementId(" G-ABC123XYZ ")).toBe("G-ABC123XYZ");
    expect(getMeasurementId("UA-123")).toBeNull();
    expect(getMeasurementId(undefined)).toBeNull();
  });
});

describe("GA4 com ID configurado", () => {
  beforeEach(() => vi.stubEnv("VITE_GA_MEASUREMENT_ID", "G-TEST1234"));

  it("sem escolha no banner: nada é carregado nem enviado", () => {
    const stop = initAnalytics();
    trackPageView("/eventos");
    trackBeginCheckout({ value: 10, items: [] });
    expect(gaScript()).toBeNull();
    expect(sent()).toEqual([]);
    stop();
  });

  it('"Apenas essenciais": nada é enviado', () => {
    saveConsent("essential_only");
    const stop = initAnalytics();
    trackPageView("/eventos");
    expect(gaScript()).toBeNull();
    expect(sent()).toEqual([]);
    stop();
  });

  it("aceitar no banner durante a visita carrega o GA4 na hora e registra a página atual", () => {
    const stop = initAnalytics();
    trackPageView("/eventos"); // ainda sem consentimento: ignorado
    expect(gaScript()).toBeNull();

    saveConsent("accepted");
    expect(gaScript()?.getAttribute("src")).toBe("https://www.googletagmanager.com/gtag/js?id=G-TEST1234");
    expect(sent()).toEqual([expect.objectContaining({ name: "page_view", params: expect.objectContaining({ page_path: "/eventos" }) })]);
    // page_view é manual (SPA)
    const config = (window.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>)).find((a) => a[0] === "config");
    expect(config?.[2]).toMatchObject({ send_page_view: false, anonymize_ip: true });
    stop();
  });

  it("funil: view_event, begin_checkout e purchase em BRL", () => {
    localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify({ status: "accepted", updatedAt: "x" }));
    trackViewEvent({ id: "e1", title: "Show", price: 50, category: "Shows" });
    trackBeginCheckout({ value: 105, items: [{ item_id: "b1", item_name: "Show — Pista", price: 50, quantity: 2 }] });
    trackPurchase({ transactionId: "o1", value: 105, items: [{ item_id: "e1", item_name: "Show", quantity: 2 }] });
    expect(sent().map((e) => e.name)).toEqual(["view_event", "begin_checkout", "purchase"]);
    expect(sent().every((e) => e.params.currency === "BRL")).toBe(true);
    expect(sent()[2].params).toMatchObject({ transaction_id: "o1", value: 105 });
  });

  it("purchase vai uma única vez por pedido (recarregar a página não duplica)", () => {
    saveConsent("accepted");
    trackPurchase({ transactionId: "o9", value: 10, items: [] });
    trackPurchase({ transactionId: "o9", value: 10, items: [] });
    expect(sent().filter((e) => e.name === "purchase")).toHaveLength(1);
  });

  it("revogar depois: para de enviar e avisa o GA", () => {
    const stop = initAnalytics();
    saveConsent("accepted");
    saveConsent("essential_only");
    const before = sent().length;
    trackPageView("/eventos");
    expect(sent().length).toBe(before);
    const consentUpdate = (window.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>)).find((a) => a[0] === "consent" && a[1] === "update");
    expect(consentUpdate?.[2]).toEqual({ analytics_storage: "denied" });
    stop();
  });

  it("page_view nunca leva nome/e-mail/QR Code da URL", () => {
    saveConsent("accepted");
    trackPageView("/obrigado?orderId=o1&name=Ana%20Souza&email=ana@x.com&qrCode=TICKET-1&utm_source=insta");
    const view = sent().find((e) => e.name === "page_view")!;
    expect(view.params.page_path).toBe("/obrigado?utm_source=insta");
    expect(JSON.stringify(view.params)).not.toMatch(/ana|TICKET|o1/i);
  });
});

describe("utilitários", () => {
  it("sanitizeUrlForAnalytics mantém só campanha/indicação", () => {
    expect(sanitizeUrlForAnalytics("https://www.easyticket.dev.br/event/x?ref=abc&email=a@b.com#top")).toBe(
      "https://www.easyticket.dev.br/event/x?ref=abc",
    );
    expect(sanitizeUrlForAnalytics("/tickets?cpf=123")).toBe("/tickets");
  });

  it("cartToAnalyticsItems converte setores e combos", () => {
    expect(
      cartToAnalyticsItems({ id: "e1", title: "Show", category: "Shows" }, [
        { kind: "batch", sector: "Pista", batchId: "b1", batchName: "Lote 1", unitPrice: 50, quantity: 2 },
        { kind: "combo", sector: "VIP", comboId: "c1", comboTitle: "Combo Esquenta", unitPrice: 110, quantity: 1 },
      ]),
    ).toEqual([
      { item_id: "b1", item_name: "Show — Pista", item_category: "Shows", item_variant: "Lote 1", price: 50, quantity: 2 },
      { item_id: "c1", item_name: "Show — Combo Esquenta", item_category: "Shows", item_variant: "combo", price: 110, quantity: 1 },
    ]);
  });
});

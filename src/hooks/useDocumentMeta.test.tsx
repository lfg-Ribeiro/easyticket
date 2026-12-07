import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_TITLE, canonicalHref, resetHead } from "@/test/seoHead";
import { serializeJsonLd, useDocumentMeta, type DocumentMeta } from "./useDocumentMeta";
import { usePageMeta } from "./usePageMeta";

const pageScripts = () => Array.from(document.head.querySelectorAll('script[type="application/ld+json"][data-page-jsonld]'));

beforeEach(() => {
  resetHead();
  // JSON-LD fixo do index.html (Organization) nunca pode ser removido pelo hook
  const org = document.createElement("script");
  org.type = "application/ld+json";
  org.id = "org";
  org.text = '{"@type":"Organization"}';
  document.head.appendChild(org);
  window.history.pushState({}, "", "/");
});

describe("useDocumentMeta — JSON-LD", () => {
  it("insere o JSON-LD da página e remove ao desmontar, sem tocar no da organização", () => {
    const { unmount } = renderHook(() =>
      useDocumentMeta({ title: "Show | EasyTicket", url: "/event/show", jsonLd: { "@type": "Event", name: "Show" } }),
    );
    expect(document.title).toBe("Show | EasyTicket");
    expect(canonicalHref()).toBe(`https://www.easyticket.dev.br/event/show`);
    expect(pageScripts()).toHaveLength(1);
    expect(JSON.parse(pageScripts()[0].textContent!)).toEqual({ "@type": "Event", name: "Show" });

    unmount();
    expect(pageScripts()).toHaveLength(0);
    expect(document.getElementById("org")).not.toBeNull();
    expect(document.title).toBe(DEFAULT_TITLE);
  });

  it("navegação SPA: troca o JSON-LD em vez de acumular", () => {
    const { rerender, unmount } = renderHook((meta: DocumentMeta) => useDocumentMeta(meta), {
      initialProps: { title: "A", jsonLd: { "@type": "Event", name: "A" } },
    });
    rerender({ title: "B", jsonLd: { "@type": "Event", name: "B" } });
    expect(pageScripts()).toHaveLength(1);
    expect(JSON.parse(pageScripts()[0].textContent!).name).toBe("B");
    rerender({ title: "C", jsonLd: null });
    expect(pageScripts()).toHaveLength(0);
    unmount();
  });

  it("duas páginas montadas em sequência não deixam JSON-LD duplicado", () => {
    const first = renderHook(() => useDocumentMeta({ title: "A", jsonLd: { "@type": "ItemList" } }));
    const second = renderHook(() => usePageMeta({ title: "B", jsonLd: { "@type": "Event" } }));
    expect(pageScripts()).toHaveLength(1);
    first.unmount();
    second.unmount();
    expect(pageScripts()).toHaveLength(0);
  });

  it("escapa '<' para um título malicioso não fechar a tag <script>", () => {
    const json = serializeJsonLd({ name: "</script><script>alert(1)</script>" });
    expect(json).not.toContain("</script>");
    expect(JSON.parse(json).name).toBe("</script><script>alert(1)</script>");
  });

  it("usePageMeta continua funcionando (é o mesmo hook)", () => {
    expect(usePageMeta).toBe(useDocumentMeta);
  });
});

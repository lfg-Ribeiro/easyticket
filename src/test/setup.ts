import "@testing-library/jest-dom";
import { vi } from "vitest";

// Node 25+ traz localStorage/sessionStorage/Storage próprios, que só funcionam com
// --localstorage-file e passam por cima dos do jsdom no Vitest ("localStorage.clear is not a
// function" / "Cannot read properties of undefined (reading 'clear')"). Os testes usam sempre os
// do jsdom — como no navegador — em qualquer versão do Node.
const jsdomWindow = (globalThis as { jsdom?: { window: Window & typeof globalThis } }).jsdom?.window;
if (jsdomWindow) {
  const targets = new Set<object>([globalThis, window]);
  for (const key of ["localStorage", "sessionStorage", "Storage"] as const) {
    const value = jsdomWindow[key];
    if (!value) continue;
    for (const target of targets) {
      Object.defineProperty(target, key, { configurable: true, enumerable: true, writable: true, value });
    }
  }
}

// Nenhum teste de tela consulta a API de senhas vazadas (internet): por padrão, "não vazada".
// O teste do próprio módulo (src/lib/passwordBreach.test.ts) desfaz este mock.
vi.mock("@/lib/passwordBreach", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/passwordBreach")>()),
  isPasswordBreached: vi.fn().mockResolvedValue(false),
}));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// Telas que usam o cache (TanStack Query) precisam de um QueryClientProvider. O render/renderHook
// do Testing Library ganha um provider com cache NOVO por render (testes isolados entre si);
// testes que precisam de cache compartilhado passam o próprio `wrapper` (ver src/test/queryClient).
vi.mock("@testing-library/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@testing-library/react")>();
  const { FreshQueryProvider } = await import("./queryClient");
  return {
    ...actual,
    render: ((ui, options) =>
      actual.render(ui, { wrapper: FreshQueryProvider, ...options })) as typeof actual.render,
    renderHook: ((callback, options) =>
      actual.renderHook(callback, { wrapper: FreshQueryProvider, ...options })) as typeof actual.renderHook,
  };
});

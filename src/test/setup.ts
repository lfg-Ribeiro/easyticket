import "@testing-library/jest-dom";
import { vi } from "vitest";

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

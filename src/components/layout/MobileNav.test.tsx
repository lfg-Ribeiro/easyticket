import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { MobileNav } from "./MobileNav";

const auth = vi.hoisted(() => ({ canAccessOrganizer: true }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));

const renderNav = (path = "/organizer") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <MobileNav />
    </MemoryRouter>,
  );

describe("MobileNav — ancorada no rodapé da viewport", () => {
  it("fica fixa embaixo, de ponta a ponta, em z-40 e só no celular", () => {
    renderNav();
    const nav = screen.getByTestId("mobile-nav");
    expect(nav.tagName).toBe("NAV");
    expect(nav).toHaveClass("fixed", "bottom-0", "left-0", "right-0", "z-40", "md:hidden");
    expect(nav).not.toHaveClass("z-50"); // modais e drawers (z-50) ficam por cima
  });

  it("respeita a área segura do iPhone (home indicator)", () => {
    renderNav();
    const nav = screen.getByTestId("mobile-nav");
    expect(nav).toHaveClass("pb-[env(safe-area-inset-bottom)]");
    expect(nav).not.toHaveClass("pb-safe");
  });

  it("não usa transform/filter/perspective na própria barra nem no conteúdo (quebrariam o fixed dos filhos)", () => {
    renderNav();
    const nav = screen.getByTestId("mobile-nav");
    expect(nav.className).not.toMatch(/(^|\s)(transform|translate-|scale-|rotate-|filter|perspective)/);
  });

  it("mostra 'Organizar' para quem acessa o painel e marca o item ativo", () => {
    renderNav("/organizer");
    expect(screen.getByRole("link", { name: /organizar/i })).toHaveClass("text-primary");
    expect(screen.getByRole("link", { name: /eventos/i })).toHaveClass("text-muted-foreground");
  });

  it("esconde 'Organizar' de quem não acessa o painel", () => {
    auth.canAccessOrganizer = false;
    renderNav("/");
    expect(screen.queryByRole("link", { name: /organizar/i })).not.toBeInTheDocument();
    auth.canAccessOrganizer = true;
  });
});

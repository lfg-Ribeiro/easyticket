import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MainLayout } from "./MainLayout";

vi.mock("./Header", () => ({ Header: () => <header>header</header> }));
vi.mock("./MobileNav", () => ({ MobileNav: () => <nav>nav</nav> }));
vi.mock("./Footer", () => ({ Footer: () => <footer>rodapé</footer> }));

describe("MainLayout — sem rolagem horizontal", () => {
  it("o wrapper não corta overflow no celular (o corte fica no <body>) e usa 'clip' no desktop", () => {
    render(
      <MainLayout>
        <p>conteúdo</p>
      </MainLayout>,
    );
    const root = screen.getByText("conteúdo").closest("main")!.parentElement!;
    expect(root).toHaveClass("md:overflow-x-clip");
    // nada de overflow-hidden/transform/filter entre a viewport e a MobileNav "fixed"
    expect(root.className).not.toMatch(/overflow-(x-)?hidden|transform|filter|perspective|backdrop-/);
  });

  it("o <body> corta a rolagem horizontal só no celular", () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), "src/index.css"), "utf8");
    expect(css).toMatch(/body\s*\{[^}]*max-md:overflow-x-hidden/);
  });

  it("mantém folga para a MobileNav (pb-24 no celular, pb-8 no desktop)", () => {
    render(
      <MainLayout>
        <p>x</p>
      </MainLayout>,
    );
    // a folga fica embaixo do rodapé (último bloco antes da MobileNav fixa)
    expect(screen.getByText("rodapé").parentElement).toHaveClass("pb-24", "md:pb-8");
  });
});

import { ReactNode } from "react";
import { Header } from "./Header";
import { MobileNav } from "./MobileNav";
import { Footer } from "./Footer";

interface MainLayoutProps {
  children: ReactNode;
}

export function MainLayout({ children }: MainLayoutProps) {
  // Sem rolagem horizontal no celular: o corte fica no <body> (index.css), não neste wrapper,
  // para nada entre a viewport e a MobileNav "fixed" virar contêiner de rolagem/contenção.
  // No desktop usa "clip" para não quebrar o sticky do painel de checkout.
  // Folga inferior (pb-24) para a MobileNav nunca cobrir tabelas, paginação ou o rodapé.
  return (
    <div className="min-h-screen flex flex-col bg-background md:overflow-x-clip">
      <Header />
      <main className="flex-1 md:pt-16">{children}</main>
      <div className="pb-24 md:pb-8">
        <Footer />
      </div>
      <MobileNav />
    </div>
  );
}

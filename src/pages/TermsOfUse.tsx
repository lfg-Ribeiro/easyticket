import { Link } from "react-router-dom";
import { FileText, Mail, MessageCircle, ArrowLeft } from "lucide-react";
import { COMPANY_INFO } from "@/lib/contactInfo";
import { usePageMeta } from "@/hooks/usePageMeta";
import { TERMS_DESCRIPTION, TERMS_TITLE } from "@/lib/seo";

export default function TermsOfUse() {
  usePageMeta({ title: TERMS_TITLE, description: TERMS_DESCRIPTION, url: "/termos" });
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-4xl mx-auto px-4 py-12 sm:py-16">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-8 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar para o início
        </Link>

        <div className="flex items-center gap-3 mb-4">
          <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
            <FileText className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Termos de Uso</h1>
            <p className="text-sm text-muted-foreground">
              Última atualização: {COMPANY_INFO.lastUpdated} •{" "}
              {COMPANY_INFO.brandName}
            </p>
          </div>
        </div>

        <div className="mt-8 space-y-8 text-sm sm:text-base leading-relaxed text-muted-foreground">
          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              1. Objeto e Papel da Plataforma
            </h2>
            <p>
              A{" "}
              <strong className="text-foreground">
                {COMPANY_INFO.brandName}
              </strong>{" "}
              atua como plataforma tecnológica de intermediação para divulgação,
              venda de ingressos digitais e gestão de check-in de eventos. A
              concepção, produção, execução, horários, atrações, classificação
              indicativa e entrega efetiva de cada evento são de
              responsabilidade exclusiva de seu respectivo{" "}
              <strong className="text-foreground">Organizador</strong>.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              2. Cadastro, Compra e Emissão de Ingressos
            </h2>
            <ul className="list-disc pl-6 space-y-2">
              <li>
                O comprador compromete-se a informar dados verdadeiros e
                atualizados (nome completo, CPF, e-mail e telefone) no momento
                da compra.
              </li>
              <li>
                A reserva de lote/setor é temporária durante o checkout. A
                emissão definitiva do ingresso digital (QR Code) ocorre
                exclusivamente após a confirmação do pagamento pelo gateway
                financeiro.
              </li>
              <li>
                Cada ingresso possui um QR Code único e intransferível após o
                primeiro check-in válido na portaria. Cabe ao titular zelar pelo
                sigilo do seu código até o momento do acesso ao evento.
              </li>
              <li>
                Nos{" "}
                <strong className="text-foreground">Combos Promocionais</strong>
                , as regras de utilização (emissão de ingressos vinculados a
                múltiplos eventos ou benefícios em parceiros externos) seguem as
                instruções descritas na oferta adquirida e exibidas no próprio
                ingresso.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              3. Direito de Arrependimento, Cancelamento e Reembolso
            </h2>
            <ul className="list-disc pl-6 space-y-2">
              <li>
                <strong className="text-foreground">
                  Arrependimento (Art. 49 do Código de Defesa do Consumidor):
                </strong>{" "}
                o comprador pode solicitar o cancelamento da compra e o
                reembolso integral em até{" "}
                <strong className="text-foreground">
                  7 (sete) dias corridos
                </strong>{" "}
                contados da data da compra, desde que a solicitação seja feita
                com antecedência mínima de{" "}
                <strong className="text-foreground">
                  48 (quarenta e oito) horas
                </strong>{" "}
                antes do horário de início do evento e que o ingresso não tenha
                sido utilizado.
              </li>
              <li>
                <strong className="text-foreground">
                  Cancelamento ou Adiamento pelo Organizador:
                </strong>{" "}
                caso o evento seja cancelado ou alterado substancialmente pelo
                Organizador, este será responsável pela restituição dos valores
                aos compradores conforme a legislação vigente.
              </li>
              <li>
                Solicitações de suporte ou reembolso dentro do prazo legal devem
                ser encaminhadas para{" "}
                <a
                  href={`mailto:${COMPANY_INFO.supportEmail}`}
                  className="text-primary hover:underline"
                >
                  {COMPANY_INFO.supportEmail}
                </a>{" "}
                informando o número do pedido e o e-mail utilizado na compra.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              4. Obrigações dos Organizadores e Repasse Financeiro (Regra D+45)
            </h2>
            <ul className="list-disc pl-6 space-y-2">
              <li>
                O Organizador declara possuir todas as autorizações, alvarás e
                licenças legais necessárias para a realização do evento
                divulgado na plataforma, responsabilizando-se civil e
                criminalmente por sua realização.
              </li>
              <li>
                <strong className="text-foreground">
                  Prazo de Repasse (D+45):
                </strong>{" "}
                visando garantir a segurança financeira contra contestações
                bancárias (chargebacks), estornos e cancelamentos de eventos, o
                repasse do saldo líquido das vendas ao Organizador ocorre no
                prazo padrão de{" "}
                <strong className="text-foreground">
                  45 (quarenta e cinco) dias corridos (D+45)
                </strong>
                , descontadas as taxas administrativas e de processamento
                acordadas na plataforma.
              </li>
              <li>
                Em caso de indícios de fraude, cancelamento do evento ou número
                atípico de contestações, a{" "}
                <strong className="text-foreground">
                  {COMPANY_INFO.brandName}
                </strong>{" "}
                poderá reter cautelarmente os valores até a apuração completa e
                conclusão do evento.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              5. Condutas Proibidas
            </h2>
            <p>
              É expressamente proibido utilizar a plataforma para eventos
              ilícitos, comercializar ingressos adulterados, realizar engenharia
              reversa, automatizar compras abusivas ou tentar burlar o sistema
              de validação de QR Codes. O descumprimento acarretará o bloqueio
              imediato da conta e o cancelamento dos ingressos envolvidos.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              6. Contato Oficial e Foro
            </h2>
            <p>
              Para suporte técnico, dúvidas comerciais ou notificações
              relacionadas a estes Termos, utilize nossos canais oficiais:
            </p>
            <div className="p-4 rounded-xl border border-border bg-card space-y-2 text-foreground">
              <p className="font-medium">
                {COMPANY_INFO.brandName} — {COMPANY_INFO.cityState}
              </p>
              <div className="flex flex-wrap gap-4 text-sm">
                <a
                  href={`mailto:${COMPANY_INFO.supportEmail}`}
                  className="inline-flex items-center gap-2 text-primary hover:underline"
                >
                  <Mail className="h-4 w-4" />
                  {COMPANY_INFO.supportEmail}
                </a>
                <a
                  href={COMPANY_INFO.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-primary hover:underline"
                >
                  <MessageCircle className="h-4 w-4" />
                  WhatsApp: {COMPANY_INFO.whatsappDisplay}
                </a>
              </div>
            </div>
            <p className="pt-2">
              Fica eleito o foro da comarca de{" "}
              <strong className="text-foreground">
                {COMPANY_INFO.cityState}
              </strong>{" "}
              para dirimir quaisquer controvérsias oriundas destes Termos de
              Uso, com renúncia a qualquer outro, por mais privilegiado que
              seja.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

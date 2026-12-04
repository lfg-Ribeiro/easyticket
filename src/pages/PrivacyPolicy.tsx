import { Link } from "react-router-dom";
import { ShieldCheck, Mail, MessageCircle, ArrowLeft } from "lucide-react";
import { COMPANY_INFO } from "@/lib/contactInfo";
import { usePageMeta } from "@/hooks/usePageMeta";
import { PRIVACY_DESCRIPTION, PRIVACY_TITLE } from "@/lib/seo";

export default function PrivacyPolicy() {
  usePageMeta({ title: PRIVACY_TITLE, description: PRIVACY_DESCRIPTION, url: "/privacidade" });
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
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Política de Privacidade
            </h1>
            <p className="text-sm text-muted-foreground">
              Última atualização: {COMPANY_INFO.lastUpdated} • Conformidade com
              a LGPD (Lei nº 13.709/2018)
            </p>
          </div>
        </div>

        <div className="mt-8 space-y-8 text-sm sm:text-base leading-relaxed text-muted-foreground">
          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              1. Controlador e Escopo
            </h2>
            <p>
              A{" "}
              <strong className="text-foreground">
                {COMPANY_INFO.brandName}
              </strong>
              , sediada em{" "}
              <strong className="text-foreground">
                {COMPANY_INFO.cityState}
              </strong>
              , respeita a privacidade de compradores, participantes e
              organizadores de eventos. Esta Política descreve como coletamos,
              utilizamos, armazenamos e protegemos seus dados pessoais em
              conformidade com a Lei Geral de Proteção de Dados (Lei nº
              13.709/2018 – LGPD).
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              2. Dados Pessoais Coletados
            </h2>
            <p>
              Coletamos apenas os dados estritamente necessários para operação
              da plataforma:
            </p>
            <ul className="list-disc pl-6 space-y-2">
              <li>
                <strong className="text-foreground">
                  Dados de Identificação e Contato:
                </strong>{" "}
                nome completo, endereço de e-mail, número de telefone/WhatsApp e
                CPF (exigido para emissão de cobrança, prevenção a fraudes e
                vinculação nominal do ingresso).
              </li>
              <li>
                <strong className="text-foreground">Dados de Transação:</strong>{" "}
                histórico de pedidos, método de pagamento escolhido (PIX ou
                Cartão de Crédito), identificador da transação e status de
                validação. Não armazenamos números completos de cartão de
                crédito ou código CVV em nossos servidores.
              </li>
              <li>
                <strong className="text-foreground">
                  Dados de Organizadores:
                </strong>{" "}
                informações cadastrais do produtor do evento e dados
                bancários/chave PIX para repasse financeiro.
              </li>
              <li>
                <strong className="text-foreground">
                  Dados de Navegação e Cookies:
                </strong>{" "}
                endereço IP, tipo de dispositivo/navegador, sessão de
                autenticação e métricas anônimas de acesso para segurança e
                melhoria de desempenho.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              3. Finalidade e Base Legal do Tratamento
            </h2>
            <ul className="list-disc pl-6 space-y-2">
              <li>
                <strong className="text-foreground">
                  Execução de Contrato (Art. 7º, V, LGPD):
                </strong>{" "}
                processar compras, emitir ingressos digitais com QR Code único,
                enviar comprovantes e validar o acesso na portaria dos eventos.
              </li>
              <li>
                <strong className="text-foreground">
                  Prevenção à Fraude e Segurança (Art. 7º, IX e II):
                </strong>{" "}
                autenticar pagamentos, evitar duplicidade de ingressos e
                proteger compradores e organizadores.
              </li>
              <li>
                <strong className="text-foreground">
                  Cumprimento de Obrigação Legal (Art. 7º, II):
                </strong>{" "}
                manutenção de registros fiscais, contábeis e de transações
                financeiras exigidos pela legislação brasileira.
              </li>
              <li>
                <strong className="text-foreground">
                  Consentimento (Art. 7º, I):
                </strong>{" "}
                métricas de audiência (Vercel Web Analytics e, quando ativo,
                Google Analytics 4) só são coletadas depois que você clica em
                “Aceitar cookies”. Você pode mudar essa escolha a qualquer
                momento em “Preferências de cookies”, no rodapé do site.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              4. Compartilhamento de Dados
            </h2>
            <p>
              A{" "}
              <strong className="text-foreground">
                {COMPANY_INFO.brandName}
              </strong>{" "}
              não vende nem comercializa dados pessoais. O compartilhamento
              ocorre exclusivamente com parceiros essenciais para a operação:
            </p>
            <ul className="list-disc pl-6 space-y-2">
              <li>
                <strong className="text-foreground">
                  Processador de Pagamentos (Asaas):
                </strong>{" "}
                recebe nome, CPF, e-mail e dados da cobrança para processar
                pagamentos via PIX e Cartão de Crédito com certificação de
                segurança.
              </li>
              <li>
                <strong className="text-foreground">
                  Organizador do Evento Adquirido:
                </strong>{" "}
                tem acesso à lista de participantes (nome, e-mail, setor/lote e
                status de check-in) estritamente para controle de acesso e
                comunicação operacional do evento.
              </li>
              <li>
                <strong className="text-foreground">
                  Infraestrutura em Nuvem e E-mail Transacional:
                </strong>{" "}
                provedores de hospedagem, banco de dados e envio de ingressos
                por e-mail sujeitos a rigorosos padrões de criptografia e
                controle de acesso.
              </li>
              <li>
                <strong className="text-foreground">
                  Ferramentas de Métricas (Vercel e Google):
                </strong>{" "}
                somente com o seu consentimento, recebem dados de navegação
                (páginas visitadas, dispositivo e etapas da compra), sem nome,
                e-mail, CPF ou QR Code.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              5. Armazenamento, Segurança e Retenção
            </h2>
            <p>
              Os dados são armazenados em servidores com criptografia em
              trânsito (HTTPS/TLS) e em repouso, com controle de acesso baseado
              em políticas de segurança (Row-Level Security). Mantemos os
              registros pelo tempo necessário para cumprimento das finalidades
              contratadas e prazos legais/fiscais aplicáveis.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              6. Direitos do Titular (Art. 18 da LGPD)
            </h2>
            <p>
              Você pode solicitar a qualquer momento: confirmação da existência
              de tratamento, acesso aos seus dados, correção de informações
              incompletas ou desatualizadas, portabilidade ou eliminação de
              dados desnecessários (ressalvadas as hipóteses legais de guarda
              obrigatória).
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold text-foreground">
              7. Canal de Atendimento e Encarregado (DPO)
            </h2>
            <p>
              Para exercer seus direitos previstos na LGPD ou esclarecer dúvidas
              sobre esta Política de Privacidade, entre em contato pelos nossos
              canais oficiais:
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
          </section>
        </div>
      </div>
    </div>
  );
}

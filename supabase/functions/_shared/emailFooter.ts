import { PRIVACY_URL, TERMS_URL } from "./siteUrls.ts";

export const SUPPORT_EMAIL = "contato.easyticket@gmail.com";
export const SUPPORT_WHATSAPP_DISPLAY = "(45) 92002-5315";
export const SUPPORT_WHATSAPP_URL = "https://wa.me/5545920025315";
export const COMPANY_LOCATION = "Foz do Iguaçu – PR";

export const EMAIL_FOOTER_HTML = `
  <div style="background: #f8fafc; padding: 20px 24px; border-radius: 0 0 12px 12px; border-top: 1px solid #e2e8f0; text-align: center;">
    <p style="color: #64748b; font-size: 13px; font-weight: 600; margin: 0 0 6px;">
      EasyTicket — Ingressos simplificados
    </p>
    <p style="color: #94a3b8; font-size: 12px; margin: 0 0 8px; line-height: 1.5;">
      Precisa de ajuda? Fale com nosso suporte oficial:<br/>
      E-mail: <a href="mailto:${SUPPORT_EMAIL}" style="color: #2563eb; text-decoration: none;">${SUPPORT_EMAIL}</a> •
      WhatsApp: <a href="${SUPPORT_WHATSAPP_URL}" style="color: #2563eb; text-decoration: none;">${SUPPORT_WHATSAPP_DISPLAY}</a>
    </p>
    <p style="color: #94a3b8; font-size: 11px; margin: 0;">
      ${COMPANY_LOCATION} • <a href="${TERMS_URL}" style="color: #94a3b8; text-decoration: underline;">Termos de Uso</a> • <a href="${PRIVACY_URL}" style="color: #94a3b8; text-decoration: underline;">Política de Privacidade</a>
    </p>
  </div>
`;

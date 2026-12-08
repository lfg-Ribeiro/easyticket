// Envio do PDF de ingressos por WhatsApp (Evolution API v2). Nunca lança erro: só registra no log.
import type { OrderPdfResult } from "./ticketPdf.ts";

export function normalizeWhatsappPhone(raw?: string | null): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) return d;
  return null;
}

export async function sendTicketPdfWhatsapp(pdf: OrderPdfResult, phone?: string | null, customCaption?: string): Promise<boolean> {
  try {
    const url = Deno.env.get("EVOLUTION_API_URL");
    const key = Deno.env.get("EVOLUTION_API_KEY");
    const instance = Deno.env.get("EVOLUTION_INSTANCE");
    const number = normalizeWhatsappPhone(phone ?? pdf.buyerPhone);
    if (!url || !key || !instance || !number || !pdf.pdfBase64) {
      console.log("📱 [WHATSAPP] Skipped (missing config, phone or PDF)");
      return false;
    }
    const caption = customCaption ?? `🎫 *EasyTicket — Ingresso Confirmado!*\n\nEvento: *${pdf.eventTitle}*\nData: ${pdf.eventDate} às ${pdf.eventTime}\nLocal: ${pdf.venue}\n\nSeu(s) ingresso(s) com QR Code está(ão) no PDF acima. Salve o arquivo no celular para apresentar na portaria (funciona mesmo sem internet).`;
    const res = await fetch(`${url.replace(/\/$/, "")}/message/sendMedia/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key },
      body: JSON.stringify({
        number,
        mediatype: "document",
        mimetype: "application/pdf",
        fileName: pdf.fileName,
        media: pdf.pdfBase64,
        caption,
      }),
    });
    const text = await res.text();
    console.log(`📱 [WHATSAPP] Evolution response [${res.status}]:`, text.slice(0, 500));
    return res.ok;
  } catch (err) {
    console.error("❌ [WHATSAPP] Error:", err);
    return false;
  }
}

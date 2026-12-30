// Gera o PDF de ingressos do pedido (1 página A4 por ingresso, com QR Code em alta resolução).
// Usado pelos fluxos de confirmação (asaas-webhook, create-card-payment) para anexar ao e-mail
// e enviar pelo WhatsApp. Sempre chame dentro de try/catch: falha aqui nunca bloqueia a confirmação.
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@^1.17.1";
import QRCode from "npm:qrcode@^1.5.4";

export interface OrderPdfResult {
  pdfBase64: string;
  fileName: string;
  ticketCount: number;
  eventTitle: string;
  eventDate: string;
  eventTime: string;
  venue: string;
  buyerPhone: string | null;
}

// Fontes padrão do PDF só aceitam WinAnsi: mantém acentos do português e remove emojis etc.
const winAnsi = (v: unknown) =>
  String(v ?? "").replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, "").trim();

export const formatDateBr = (d?: string | null) => {
  if (!d) return "";
  const [y, m, day] = String(d).slice(0, 10).split("-");
  return y && m && day ? `${day}/${m}/${y}` : String(d);
};
export const formatTime = (t?: string | null) => (t ? String(t).slice(0, 5) : "");

export const maskCpf = (cpf?: string | null) => {
  const d = String(cpf ?? "").replace(/\D/g, "");
  if (d.length !== 11) return "Não informado";
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
};

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function wrap(text: string, font: any, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(test, size) > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

// deno-lint-ignore no-explicit-any
async function renderTicketsPdf(tickets: any[], opts: { badge: string; sector?: string; extraRows: (t: any) => [string, string][] }): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("EasyTicket - Ingressos");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const blue = rgb(0.145, 0.388, 0.922);
  const dark = rgb(0.118, 0.161, 0.231);
  const gray = rgb(0.392, 0.455, 0.545);
  const W = 595.28, H = 841.89, M = 50;

  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    const ev = t.events || {};
    const page = pdf.addPage([W, H]);

    // Cabeçalho
    page.drawRectangle({ x: 0, y: H - 90, width: W, height: 90, color: blue });
    page.drawText("EasyTicket", { x: M, y: H - 58, size: 28, font: bold, color: rgb(1, 1, 1) });
    const badge = opts.badge;
    const bw = bold.widthOfTextAtSize(badge, 11) + 20;
    page.drawRectangle({ x: W - M - bw, y: H - 62, width: bw, height: 26, color: rgb(1, 1, 1) });
    page.drawText(badge, { x: W - M - bw + 10, y: H - 53, size: 11, font: bold, color: blue });

    let y = H - 135;
    for (const line of wrap(winAnsi(ev.title || "Evento"), bold, 22, W - 2 * M).slice(0, 3)) {
      page.drawText(line, { x: M, y, size: 22, font: bold, color: dark });
      y -= 28;
    }
    y -= 6;
    const sector = opts.sector ? opts.sector : winAnsi(t.combo_title ? `${t.sector_name} · ${t.combo_title}` : (t.ticket_batches?.name ? `${t.sector_name} · ${t.ticket_batches.name}` : t.sector_name)).replace("·", "-");
    const rows: [string, string][] = [
      ["Data e horário", `${formatDateBr(ev.event_date)} às ${formatTime(ev.event_time)}`],
      ["Local", winAnsi([ev.venue, ev.location].filter(Boolean).join(" - "))],
      ["Titular", winAnsi(t.holder_name)],
      ["CPF", maskCpf(t.holder_cpf)],
      ["Setor / Tipo", sector || "Geral"],
      ...opts.extraRows(t),
      ["Ingresso", `${i + 1} de ${tickets.length}`],
    ];
    for (const [label, value] of rows) {
      page.drawText(label.toUpperCase(), { x: M, y, size: 9, font: bold, color: gray });
      const lines = wrap(value, font, 12, W - 2 * M - 120).slice(0, 2);
      lines.forEach((l, k) => page.drawText(l, { x: M + 120, y: y - k * 15, size: 12, font, color: dark }));
      y -= 18 + (lines.length - 1) * 15;
    }

    // Linha pontilhada de corte
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: gray, dashArray: [4, 4] });

    // QR Code
    const qrDataUrl: string = await QRCode.toDataURL(String(t.qr_code), {
      errorCorrectionLevel: "H", margin: 2, width: 1024,
    });
    const qrPng = await pdf.embedPng(qrDataUrl);
    const qrSize = 260;
    const qrY = y - 20 - qrSize;
    page.drawImage(qrPng, { x: (W - qrSize) / 2, y: qrY, width: qrSize, height: qrSize });
    const code = winAnsi(t.qr_code);
    const cs = code.length > 40 ? 10 : 13;
    page.drawText(code, { x: (W - bold.widthOfTextAtSize(code, cs)) / 2, y: qrY - 22, size: cs, font: bold, color: dark });

    let ny = qrY - 55;
    const notice = "Apresente este PDF na portaria (funciona mesmo sem internet). Uso único e intransferível após check-in.";
    for (const l of wrap(notice, font, 11, W - 2 * M)) {
      page.drawText(l, { x: (W - font.widthOfTextAtSize(l, 11)) / 2, y: ny, size: 11, font, color: gray });
      ny -= 15;
    }
    page.drawText("www.easyticket.dev.br", { x: M, y: 30, size: 9, font, color: gray });
  }

  return toBase64(await pdf.save());
}

// deno-lint-ignore no-explicit-any
export async function generateOrderTicketsPdf(supabaseAdmin: any, orderId: string): Promise<OrderPdfResult | null> {
  const { data: order } = await supabaseAdmin
    .from("orders")
    .select("id, transaction_id, buyer_phone, buyer_email, event_id")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) return null;

  const { data: tickets } = await supabaseAdmin
    .from("tickets")
    .select("id, qr_code, holder_name, holder_cpf, sector_name, combo_title, event_id, batch_id, created_at, events(title, event_date, event_time, venue, location), ticket_batches(name)")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });
  if (!tickets || tickets.length === 0) return null;

  let buyerPhone: string | null = order.buyer_phone ?? null;
  if (!buyerPhone && order.buyer_email) {
    const { data: prof } = await supabaseAdmin
      .from("profiles").select("phone").ilike("email", order.buyer_email).maybeSingle();
    buyerPhone = prof?.phone ?? null;
  }

  const pdfBase64 = await renderTicketsPdf(tickets, {
    badge: "INGRESSO DIGITAL",
    extraRows: () => [["Pedido", order.id], ["Transação", winAnsi(order.transaction_id || "-")]],
  });
  const first = tickets[0].events || {};
  return {
    pdfBase64,
    fileName: `ingressos-${order.id.slice(0, 8)}.pdf`,
    ticketCount: tickets.length,
    eventTitle: first.title || "Evento",
    eventDate: formatDateBr(first.event_date),
    eventTime: formatTime(first.event_time),
    venue: first.venue || "",
    buyerPhone,
  };
}

// PDF de cortesias (1 página por ingresso, selo "INGRESSO CORTESIA").
// `filter` (opcional) restringe ao tipo de cortesia e ao convidado para quem ela foi emitida: o PDF
// nunca sai para um e-mail diferente do da emissão, nem leva cortesia de outro tipo (ex.: produtor
// enviando cortesia 'admin' dos donos).
export async function generateCourtesyTicketsPdf(
  // deno-lint-ignore no-explicit-any
  supabaseAdmin: any,
  ticketIds: string[],
  eventId: string,
  phone: string | null,
  filter: { courtesyType?: "admin" | "organizer"; guestEmail?: string } = {},
): Promise<OrderPdfResult | null> {
  let query = supabaseAdmin
    .from("tickets")
    .select("id, qr_code, holder_name, holder_cpf, sector_name, combo_title, event_id, created_at, events(title, event_date, event_time, venue, location)")
    .in("id", ticketIds)
    .eq("event_id", eventId)
    .eq("is_complimentary", true);
  if (filter.courtesyType) query = query.eq("courtesy_type", filter.courtesyType);
  if (filter.guestEmail) query = query.eq("guest_email", filter.guestEmail.trim().toLowerCase());
  const { data: tickets } = await query.order("created_at", { ascending: true });
  if (!tickets || tickets.length === 0) return null;
  const pdfBase64 = await renderTicketsPdf(tickets, {
    badge: "INGRESSO CORTESIA",
    sector: "Cortesia",
    extraRows: (t) => [["Código", winAnsi(String(t.qr_code).slice(0, 40))]],
  });
  const first = tickets[0].events || {};
  return {
    pdfBase64,
    fileName: `ingressos-cortesia-${String(tickets[0].id).slice(0, 8)}.pdf`,
    ticketCount: tickets.length,
    eventTitle: first.title || "Evento",
    eventDate: formatDateBr(first.event_date),
    eventTime: formatTime(first.event_time),
    venue: first.venue || "",
    buyerPhone: phone,
  };
}

/**
 * Exportação da lista de participantes (Excel .xlsx e PDF) do painel do organizador.
 *
 * Recebe exatamente as linhas filtradas da tabela (busca + evento, todas as páginas). As
 * cortesias já ficam de fora antes de chegar aqui (mesma regra da tabela).
 *
 * As bibliotecas (xlsx, jspdf, jspdf-autotable) são carregadas só no clique, para não pesar
 * no carregamento do painel. Aqui só se GERAM arquivos: nenhum arquivo é lido/parseado.
 */

export interface ExportParticipant {
  name: string;
  email: string;
  event_title: string;
  ticket_type: string;
  status: string;
  date: string;
}

export const PARTICIPANT_EXPORT_COLUMNS = ["Nome", "E-mail", "Evento", "Ingresso / Setor", "Status", "Data"] as const;

export const toExportRow = (p: ExportParticipant): string[] => [
  p.name,
  p.email,
  p.event_title,
  p.ticket_type,
  p.status,
  p.date,
];

/** "Festa Universitária 2026!" -> "festa-universitaria-2026" */
export function slugifyForFile(value: string): string {
  const slug = value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "evento";
}

/** AAAA-MM-DD no horário local (do organizador). */
export function localDateStamp(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** participantes-easyticket-<slug-ou-todos>-<AAAA-MM-DD>.<ext> */
export function participantsFileName(
  event: { slug?: string | null; title?: string } | null | undefined,
  ext: "xlsx" | "pdf",
  now: Date = new Date(),
): string {
  const scope = event ? slugifyForFile(event.slug || event.title || "evento") : "todos";
  return `participantes-easyticket-${scope}-${localDateStamp(now)}.${ext}`;
}

/** Largura de cada coluna (em caracteres) pelo maior conteúdo, entre 10 e 50. */
export function autoColumnWidths(rows: string[][]): { wch: number }[] {
  return PARTICIPANT_EXPORT_COLUMNS.map((header, col) => {
    const longest = rows.reduce((max, row) => Math.max(max, String(row[col] ?? "").length), header.length);
    return { wch: Math.min(50, Math.max(10, longest + 2)) };
  });
}

export interface ExportMeta {
  /** Evento filtrado (ou null = todos). */
  event: { slug?: string | null; title: string } | null;
  /** Texto da busca ativa (pode ser vazio). */
  search: string;
  now?: Date;
}

/** Subtítulo do relatório: filtros ativos. */
export function describeFilters(meta: ExportMeta): string {
  const parts = [`Evento: ${meta.event ? meta.event.title : "Todos os eventos"}`];
  const search = meta.search.trim();
  if (search) parts.push(`Busca: "${search}"`);
  return parts.join(" · ");
}

/** Gera e baixa o .xlsx. Devolve o nome do arquivo. */
export async function exportParticipantsXlsx(participants: ExportParticipant[], meta: ExportMeta): Promise<string> {
  const XLSX = await import("xlsx");
  const rows = participants.map(toExportRow);
  const sheet = XLSX.utils.aoa_to_sheet([[...PARTICIPANT_EXPORT_COLUMNS], ...rows]);
  sheet["!cols"] = autoColumnWidths(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Participantes");
  const fileName = participantsFileName(meta.event, "xlsx", meta.now);
  XLSX.writeFile(workbook, fileName, { compression: true });
  return fileName;
}

/** Gera e baixa o PDF (A4 paisagem) com título, filtros, data/hora de geração e total. */
export async function exportParticipantsPdf(participants: ExportParticipant[], meta: ExportMeta): Promise<string> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const now = meta.now ?? new Date();
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const marginX = 40;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Lista de Participantes — EasyTicket", marginX, 48);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(90);
  doc.text(describeFilters(meta), marginX, 66);
  doc.text(
    `Gerado em ${now.toLocaleDateString("pt-BR")} às ${now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · Total: ${participants.length} participante${participants.length !== 1 ? "s" : ""}`,
    marginX,
    80,
  );
  doc.setTextColor(0);

  autoTable(doc, {
    startY: 96,
    margin: { left: marginX, right: marginX },
    head: [[...PARTICIPANT_EXPORT_COLUMNS]],
    body: participants.map(toExportRow),
    styles: { fontSize: 9, cellPadding: 5, overflow: "linebreak" },
    headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [245, 247, 250] },
  });

  const fileName = participantsFileName(meta.event, "pdf", now);
  doc.save(fileName);
  return fileName;
}

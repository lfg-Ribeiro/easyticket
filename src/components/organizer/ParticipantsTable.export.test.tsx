import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import { ParticipantsTable } from "./ParticipantsTable";

const mock = vi.hoisted(() => ({ state: null as unknown as ReturnType<typeof createMockState> }));
vi.mock("@/integrations/supabase/client", async () => {
  const helpers = await import("@/test/supabaseMock");
  mock.state = helpers.createMockState();
  return { supabase: helpers.createSupabaseMock(mock.state) };
});
const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast: toastSpy }));

// --- bibliotecas de exportação (carregadas no clique) ---
const xlsx = vi.hoisted(() => ({
  aoa_to_sheet: vi.fn((rows: string[][]) => ({ rows }) as Record<string, unknown>),
  book_new: vi.fn(() => ({ sheets: [] as unknown[] })),
  book_append_sheet: vi.fn(),
  writeFile: vi.fn(),
}));
vi.mock("xlsx", () => ({
  utils: { aoa_to_sheet: xlsx.aoa_to_sheet, book_new: xlsx.book_new, book_append_sheet: xlsx.book_append_sheet },
  writeFile: xlsx.writeFile,
}));

const pdf = vi.hoisted(() => ({ docs: [] as Array<Record<string, ReturnType<typeof vi.fn>>>, autoTable: vi.fn() }));
vi.mock("jspdf", () => ({
  jsPDF: vi.fn().mockImplementation(() => {
    const doc = {
      setFont: vi.fn(),
      setFontSize: vi.fn(),
      setTextColor: vi.fn(),
      text: vi.fn(),
      save: vi.fn(),
    };
    pdf.docs.push(doc);
    return doc;
  }),
}));
vi.mock("jspdf-autotable", () => ({ default: pdf.autoTable }));

const ticket = (i: number, eventId: string, extra: Record<string, unknown> = {}) => ({
  id: `t${i}`,
  event_id: eventId,
  batch_id: "b1",
  order_id: `o${i}`,
  holder_name: `Comprador ${String(i).padStart(2, "0")}`,
  holder_email: `comprador${i}@x.com`,
  check_in_status: "valid",
  is_complimentary: false,
  courtesy_type: null,
  combo_title: null,
  created_at: `2026-11-${String(10 + (i % 15)).padStart(2, "0")}T10:00:00Z`,
  ...extra,
});

const EVENTS = [
  { id: "e1", title: "Festa Universitária", slug: "festa-universitaria" },
  { id: "e2", title: "Show de Verão", slug: "show-verao" },
];

beforeEach(() => {
  toastSpy.mockClear();
  Object.values(xlsx).forEach((fn) => fn.mockClear());
  pdf.autoTable.mockClear();
  pdf.docs.length = 0;
  mock.state.queries = [];
  mock.state.db = {
    events: EVENTS.map(({ id, title }) => ({ id, title })),
    ticket_batches: [{ id: "b1", name: "Lote 1", sector_name: "VIP" }],
    tickets: [
      // 12 compradores do e1 (mais de uma página: a tabela pagina de 10 em 10)
      ...Array.from({ length: 12 }, (_, i) => ticket(i + 1, "e1", i === 0 ? { check_in_status: "used" } : {})),
      // 3 compradores do e2
      ...Array.from({ length: 3 }, (_, i) => ticket(100 + i, "e2")),
      // cortesias (fantasma do master e do produtor) nunca entram na lista nem na exportação
      ticket(900, "e1", { is_complimentary: true, courtesy_type: "admin", holder_name: "Cortesia Master" }),
      ticket(901, "e1", { is_complimentary: true, courtesy_type: "organizer", holder_name: "Cortesia Produtor" }),
    ],
  };
});

const HEADER = ["Nome", "E-mail", "Evento", "Ingresso / Setor", "Status", "Data"];

const renderTable = async () => {
  render(<ParticipantsTable events={EVENTS} />);
  await screen.findByText("Comprador 01");
};

const sheetRows = () => xlsx.aoa_to_sheet.mock.calls[0][0] as string[][];

describe("ParticipantsTable — exportação Excel/PDF", () => {
  it("mostra os botões na barra de ferramentas", async () => {
    await renderTable();
    expect(screen.getByRole("button", { name: /exportar excel/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /exportar pdf/i })).toBeEnabled();
  });

  it("Excel exporta TODAS as linhas filtradas (todas as páginas), sem cortesias, nas colunas pedidas", async () => {
    await renderTable();
    fireEvent.change(screen.getByLabelText("Filtrar por evento"), { target: { value: "e1" } });
    expect(screen.getByText(/página 1 de 2/i)).toBeInTheDocument(); // 12 linhas = 2 páginas na tela

    fireEvent.click(screen.getByRole("button", { name: /exportar excel/i }));
    await waitFor(() => expect(xlsx.writeFile).toHaveBeenCalledTimes(1));

    const rows = sheetRows();
    expect(rows[0]).toEqual(HEADER);
    expect(rows).toHaveLength(1 + 12);
    expect(rows.slice(1).every((r) => r[2] === "Festa Universitária")).toBe(true);
    expect(rows.flat().join(" ")).not.toMatch(/Cortesia/);

    const first = rows.find((r) => r[0] === "Comprador 01")!;
    expect(first).toEqual(["Comprador 01", "comprador1@x.com", "Festa Universitária", "VIP · Lote 1", "Utilizado", "11/11/2026"]);

    // colunas com largura automática
    const sheet = xlsx.book_append_sheet.mock.calls[0][1] as { "!cols": { wch: number }[] };
    expect(sheet["!cols"]).toHaveLength(HEADER.length);
    expect(sheet["!cols"].every((c) => c.wch >= 10)).toBe(true);

    const fileName = xlsx.writeFile.mock.calls[0][1] as string;
    expect(fileName).toMatch(/^participantes-easyticket-festa-universitaria-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: "Planilha exportada" }));
  });

  it("respeita a busca e usa 'todos' no nome do arquivo sem filtro de evento", async () => {
    await renderTable();
    fireEvent.change(screen.getByPlaceholderText(/buscar por nome ou e-mail/i), { target: { value: "comprador10" } });

    fireEvent.click(screen.getByRole("button", { name: /exportar excel/i }));
    await waitFor(() => expect(xlsx.writeFile).toHaveBeenCalled());

    // "comprador10" casa com comprador10@ (e1) e comprador100..102@ (e2)
    expect(sheetRows().slice(1).map((r) => r[1]).sort()).toEqual([
      "comprador100@x.com",
      "comprador101@x.com",
      "comprador102@x.com",
      "comprador10@x.com",
    ]);
    expect(xlsx.writeFile.mock.calls[0][1]).toMatch(/^participantes-easyticket-todos-\d{4}-\d{2}-\d{2}\.xlsx$/);
  });

  it("PDF (A4): título, filtros ativos, data de geração, total e a mesma tabela filtrada", async () => {
    await renderTable();
    fireEvent.change(screen.getByLabelText("Filtrar por evento"), { target: { value: "e2" } });

    fireEvent.click(screen.getByRole("button", { name: /exportar pdf/i }));
    await waitFor(() => expect(pdf.autoTable).toHaveBeenCalledTimes(1));

    const { jsPDF } = await import("jspdf");
    expect(jsPDF).toHaveBeenCalledWith(expect.objectContaining({ format: "a4" }));

    const doc = pdf.docs[0];
    const texts = doc.text.mock.calls.map((c) => String(c[0]));
    expect(texts).toContain("Lista de Participantes — EasyTicket");
    expect(texts.some((t) => t.includes("Evento: Show de Verão"))).toBe(true);
    expect(texts.some((t) => /Gerado em \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/.test(t) && t.includes("Total: 3 participantes"))).toBe(true);

    const options = pdf.autoTable.mock.calls[0][1] as { head: string[][]; body: string[][] };
    expect(options.head).toEqual([HEADER]);
    expect(options.body).toHaveLength(3);
    expect(options.body.every((r) => r[2] === "Show de Verão")).toBe(true);

    expect(doc.save).toHaveBeenCalledWith(expect.stringMatching(/^participantes-easyticket-show-verao-\d{4}-\d{2}-\d{2}\.pdf$/));
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: "PDF exportado" }));
  });

  it("desabilita os dois botões (com dica) quando o filtro não tem nenhuma linha", async () => {
    await renderTable();
    fireEvent.change(screen.getByPlaceholderText(/buscar por nome ou e-mail/i), { target: { value: "ninguém" } });

    const excel = screen.getByRole("button", { name: /exportar excel/i });
    const pdfButton = screen.getByRole("button", { name: /exportar pdf/i });
    expect(excel).toBeDisabled();
    expect(pdfButton).toBeDisabled();
    expect(excel).toHaveAttribute("title", expect.stringMatching(/nenhum participante/i));

    fireEvent.click(excel);
    fireEvent.click(pdfButton);
    expect(xlsx.writeFile).not.toHaveBeenCalled();
    expect(pdf.autoTable).not.toHaveBeenCalled();
    expect(toastSpy).not.toHaveBeenCalled();
  });
});

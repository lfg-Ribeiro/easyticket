import { describe, expect, it } from "vitest";
import {
  autoColumnWidths,
  describeFilters,
  participantsFileName,
  slugifyForFile,
  toExportRow,
} from "./participantsExport";

const NOW = new Date(2026, 11, 7, 15, 30); // 07/12/2026 15:30 local

describe("participantsExport — helpers", () => {
  it("nome do arquivo: participantes-easyticket-<slug-ou-todos>-<AAAA-MM-DD>", () => {
    expect(participantsFileName(null, "xlsx", NOW)).toBe("participantes-easyticket-todos-2026-12-07.xlsx");
    expect(participantsFileName({ slug: "festa-uni", title: "Festa" }, "pdf", NOW)).toBe(
      "participantes-easyticket-festa-uni-2026-12-07.pdf",
    );
    // sem slug: deriva do título
    expect(participantsFileName({ slug: null, title: "Show de Verão 2026!" }, "pdf", NOW)).toBe(
      "participantes-easyticket-show-de-verao-2026-2026-12-07.pdf",
    );
  });

  it("slug seguro para arquivo (sem acento, espaço ou símbolo)", () => {
    expect(slugifyForFile("  Ação & Reação / 3º Lote  ")).toBe("acao-reacao-3-lote");
    expect(slugifyForFile("!!!")).toBe("evento");
  });

  it("linha na ordem das colunas: Nome, E-mail, Evento, Ingresso / Setor, Status, Data", () => {
    expect(
      toExportRow({
        name: "Ana",
        email: "ana@x.com",
        event_title: "Festa",
        ticket_type: "VIP · Lote 1",
        status: "Confirmado",
        date: "07/12/2026",
      }),
    ).toEqual(["Ana", "ana@x.com", "Festa", "VIP · Lote 1", "Confirmado", "07/12/2026"]);
  });

  it("largura automática pelo maior conteúdo (mín. 10, máx. 50)", () => {
    const widths = autoColumnWidths([["A", "um-email-bem-comprido@exemplo.com.br", "x".repeat(80), "", "", ""]]);
    expect(widths[0].wch).toBe(10);
    expect(widths[1].wch).toBe("um-email-bem-comprido@exemplo.com.br".length + 2);
    expect(widths[2].wch).toBe(50);
    expect(widths[3].wch).toBe("Ingresso / Setor".length + 2);
  });

  it("subtítulo com os filtros ativos", () => {
    expect(describeFilters({ event: null, search: "" })).toBe("Evento: Todos os eventos");
    expect(describeFilters({ event: { title: "Festa" }, search: " ana " })).toBe('Evento: Festa · Busca: "ana"');
  });
});

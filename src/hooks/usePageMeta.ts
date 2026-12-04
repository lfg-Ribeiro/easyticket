/**
 * Compatibilidade: as páginas antigas importam daqui. A implementação (com JSON-LD) fica em
 * useDocumentMeta.ts.
 */
export {
  applyDocumentMeta as applyPageMeta,
  applyDocumentMeta,
  serializeJsonLd,
  useDocumentMeta as usePageMeta,
  useDocumentMeta,
} from "@/hooks/useDocumentMeta";
export type { DocumentMeta, JsonLd, PageMeta } from "@/hooks/useDocumentMeta";

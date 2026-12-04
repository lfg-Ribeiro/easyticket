import type { SectorOffer } from "@/lib/sectors";

export interface Event {
  id: string;
  /** Link personalizado (/event/<slug>); eventos antigos podem não ter. */
  slug?: string | null;
  title: string;
  description: string;
  date: string;
  time: string;
  location: string;
  venue: string;
  image: string;
  price: number;
  category: string;
  availableTickets: number;
  organizer: string;
  activeBatchId?: string;
  activeBatchName?: string;
  showRemainingTickets?: boolean;
  metaPixelId?: string | null;
  /** Setores à venda ao mesmo tempo (Pista, VIP…), cada um com o seu lote atual. */
  sectors?: SectorOffer[];
  /** Organizador absorve a taxa de serviço (comprador paga só o valor do ingresso). */
  feeAbsorbed?: boolean;
}

export interface Ticket {
  id: string;
  eventId: string;
  event: Event;
  quantity: number;
  totalPrice: number;
  purchaseDate: string;
  qrCode: string;
  status: 'valid' | 'used' | 'expired';
  /** Ingresso de cortesia (sem pedido): exibe o selo "Cortesia". */
  isComplimentary?: boolean;
  /** Setor do ingresso (Pista, VIP…); "Geral" nos eventos sem setores. */
  sectorName?: string;
}

export interface TicketType {
  id: string;
  name: string;
  price: number;
  description: string;
  available: number;
}

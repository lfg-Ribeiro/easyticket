import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Calendar, Clock, Gift, MapPin, Send, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn, formatEventDate } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import type { Ticket } from "@/types/event";
import { SectorBadge } from "@/components/tickets/SectorBadge";
import { ComboBadge } from "@/components/tickets/ComboBadge";
import { PartnerInstructions } from "@/components/tickets/PartnerInstructions";

interface TicketDetailModalProps {
  ticket: Ticket | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTransferred?: () => void;
}

export function TicketDetailModal({ ticket, open, onOpenChange, onTransferred }: TicketDetailModalProps) {
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferCpf, setTransferCpf] = useState("");
  const [transferring, setTransferring] = useState(false);

  if (!ticket) return null;

  const statusConfig = {
    valid: { label: "Disponível", bgClass: "bg-success/10", textClass: "text-success", dotClass: "bg-success" },
    used: { label: "Utilizado", bgClass: "bg-muted", textClass: "text-muted-foreground", dotClass: "bg-muted-foreground" },
    expired: { label: "Expirado", bgClass: "bg-destructive/10", textClass: "text-destructive", dotClass: "bg-destructive" },
  };
  const status = statusConfig[ticket.status];

  const formattedDate = formatEventDate(ticket.event.date, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const formatCPF = (value: string) => {
    const numbers = value.replace(/\D/g, "").slice(0, 11);
    return numbers
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  };

  const handleTransfer = async () => {
    const rawCpf = transferCpf.replace(/\D/g, "");
    if (rawCpf.length !== 11) {
      toast({ title: "CPF inválido", variant: "destructive" });
      return;
    }

    setTransferring(true);
    const rawCpfToSend = transferCpf.replace(/\D/g, "");
    console.log("[Transfer] Sending CPF (digits only):", rawCpfToSend, "ticket:", ticket.id);
    try {
      const { data, error } = await supabase.rpc("transfer_ticket", {
        p_ticket_id: ticket.id,
        p_new_cpf: rawCpfToSend,
      });

      console.log("[Transfer] Response:", { data, error });

      if (error) throw error;

      const result = data as any;
      if (result?.error) {
        console.warn("[Transfer] Backend error:", result.error);
        toast({ title: result.error, variant: "destructive" });
      } else {
        toast({ title: `Ingresso transferido para ${result.new_holder || "novo titular"}! 🎉` });
        setShowTransfer(false);
        setTransferCpf("");
        onOpenChange(false);
        onTransferred?.();
      }
    } catch (err: any) {
      toast({ title: "Erro ao transferir ingresso", description: err.message, variant: "destructive" });
    } finally {
      setTransferring(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) { setShowTransfer(false); setTransferCpf(""); } }}>
      <DialogContent className="max-w-md max-h-[85dvh] p-0 gap-0 overflow-hidden flex flex-col">
        {/* Header Image */}
        <div className="relative h-40 overflow-hidden flex-shrink-0">
          <img
            src={ticket.event.image}
            alt={ticket.event.title}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background/90 to-transparent" />
          <div className="absolute bottom-3 left-4 right-4">
            <h2 className="text-lg font-bold text-foreground line-clamp-2 break-words">{ticket.event.title}</h2>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 pb-8" style={{ paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}>
          {/* Status Badge */}
          <div className="flex flex-wrap justify-center gap-y-2">
            <span className={cn("inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold", status.bgClass, status.textClass)}>
              <span className={cn("w-2 h-2 rounded-full", status.dotClass)} />
              {status.label}
            </span>
            {ticket.isComplimentary && (
              <span className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
                <Gift className="h-3 w-3" aria-hidden="true" />
                Cortesia
              </span>
            )}
            <SectorBadge sector={ticket.sectorName} size="md" className="ml-2" />
          </div>
          {ticket.comboTitle && (
            <p className="flex flex-wrap items-center justify-center gap-2 text-sm font-semibold text-foreground" data-testid="ticket-combo">
              <ComboBadge />
              <span className="break-words text-center">{ticket.comboTitle}</span>
            </p>
          )}

          {/* QR Code */}
          <div className="flex justify-center">
            <div className={cn(
              "p-4 bg-white rounded-2xl shadow-card",
              ticket.status !== "valid" && "opacity-30 blur-sm"
            )}>
              <QRCodeSVG value={ticket.qrCode} size={200} level="H" />
            </div>
          </div>

          <PartnerInstructions comboTitle={ticket.comboTitle} instructions={ticket.partnerInstructions} />

          {/* Event Details */}
          <div className="space-y-2.5 bg-secondary/50 rounded-xl p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Calendar className="h-4 w-4 flex-shrink-0" />
              <span>{formattedDate}</span>
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Clock className="h-4 w-4 flex-shrink-0" />
              <span>{ticket.event.time}</span>
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4 flex-shrink-0" />
              <span>{ticket.event.venue} — {ticket.event.location}</span>
            </div>
          </div>

          {/* Transfer Section */}
          {ticket.status === "valid" && !showTransfer && (
            <Button
              variant="outline"
              className="w-full min-h-[44px]"
              onClick={() => setShowTransfer(true)}
            >
              <Send className="h-4 w-4 mr-2" />
              Transferir Ingresso
            </Button>
          )}

          {showTransfer && (
            <div className="space-y-3 p-4 border border-border rounded-xl animate-fade-in">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-sm text-foreground">Transferir para</h3>
                <button
                  type="button"
                  aria-label="Cancelar transferência"
                  onClick={() => setShowTransfer(false)}
                  className="-m-3 flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div>
                <Label htmlFor="transfer-cpf" className="text-xs">CPF do novo titular</Label>
                <Input
                  id="transfer-cpf"
                  value={transferCpf}
                  onChange={(e) => setTransferCpf(formatCPF(e.target.value))}
                  placeholder="000.000.000-00"
                  className="mt-1 min-h-[44px]"
                  inputMode="numeric"
                  maxLength={14}
                />
              </div>
              <Button
                onClick={handleTransfer}
                disabled={transferring || transferCpf.replace(/\D/g, "").length !== 11}
                className="w-full min-h-[44px]"
              >
                {transferring ? "Transferindo..." : "Confirmar Transferência"}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

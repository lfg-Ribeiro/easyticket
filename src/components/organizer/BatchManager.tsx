import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { groupRowsBySector, isDefaultSector, normalizeSectorName } from "@/lib/sectors";
import { invalidateEventData, queryKeys } from "@/lib/queryClient";

interface Batch {
  id: string;
  name: string;
  price: number;
  available_quantity: number;
  is_active: boolean;
  sort_order: number;
  sector_name?: string | null;
}

const NO_BATCHES: Batch[] = [];

async function fetchBatches(eventId: string): Promise<Batch[]> {
  const { data, error } = await supabase
    .from("ticket_batches")
    .select("id, name, price, available_quantity, is_active, sort_order, sector_name")
    .eq("event_id", eventId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data as Batch[]) || [];
}

export function BatchManager({ eventId, readOnly = false }: { eventId: string; readOnly?: boolean }) {
  const queryClient = useQueryClient();
  const batchesKey = queryKeys.organizer.batches(eventId);
  const { data: batches = NO_BATCHES, isLoading: loading } = useQuery({
    queryKey: batchesKey,
    queryFn: () => fetchBatches(eventId),
  });
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const activateBatch = async (batchId: string) => {
    if (readOnly) return;
    setUpdatingId(batchId);
    // Optimistic UI: um lote ativo por setor (os outros setores não mudam)
    await queryClient.cancelQueries({ queryKey: batchesKey });
    queryClient.setQueryData<Batch[]>(batchesKey, (prev = []) => {
      const sector = normalizeSectorName(prev.find((b) => b.id === batchId)?.sector_name);
      return prev.map((b) => (normalizeSectorName(b.sector_name) === sector ? { ...b, is_active: b.id === batchId } : b));
    });

    const { data, error } = await supabase.rpc("activate_batch", { p_batch_id: batchId });
    const result = data as { success?: boolean; error?: string } | null;

    if (error || result?.error) {
      toast({
        title: "Erro ao ativar lote",
        description: result?.error || error?.message,
        variant: "destructive",
      });
      queryClient.invalidateQueries({ queryKey: batchesKey }); // desfaz: recarrega do servidor
    } else {
      toast({ title: "Lote ativado!", description: "Este lote agora está disponível no checkout." });
      // Vitrine, página do evento (preço/lote à venda) e painel refletem o novo lote sem F5
      invalidateEventData(queryClient);
    }
    setUpdatingId(null);
  };

  if (loading) {
    return <p className="text-xs text-muted-foreground">Carregando lotes...</p>;
  }

  if (batches.length === 0) {
    return <p className="text-xs text-muted-foreground">Nenhum lote criado.</p>;
  }

  const formatPrice = (v: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Lotes</p>
      {groupRowsBySector(batches, (b) => b.sector_name).map((group, _i, all) => (
        <div key={group.sector} className="space-y-2">
          {(all.length > 1 || !isDefaultSector(group.sector)) && (
            <p className="pt-1 text-xs font-semibold text-foreground">{group.sector}</p>
          )}
          {group.items.map(({ row: batch }) => (
            <div
              key={batch.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-secondary/60 px-3 py-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground truncate">{batch.name}</span>
                  {batch.is_active && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                      <CheckCircle2 className="h-3 w-3" />
                      Ativo
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatPrice(Number(batch.price))} • {batch.available_quantity} disponíveis
                </p>
              </div>
              {!readOnly && (
                <Switch
                  checked={batch.is_active}
                  disabled={batch.is_active || updatingId === batch.id}
                  onCheckedChange={() => activateBatch(batch.id)}
                  aria-label={`Ativar lote ${batch.name}${isDefaultSector(group.sector) ? "" : ` (${group.sector})`}`}
                />
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

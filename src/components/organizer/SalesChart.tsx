import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { SalesChartSkeleton } from "@/components/organizer/OrganizerSkeletons";
import { queryKeys } from "@/lib/queryClient";

type Period = "7d" | "24h";

interface ChartDataPoint {
  label: string;
  vendas: number;
  receita: number;
}

interface SalesChartProps {
  eventIds?: string[];
  eventsLoading?: boolean;
}

/** Vendas (ingressos e receita) dos últimos 7 dias ou das últimas 24h, por evento do painel. */
async function fetchSalesChart(period: Period, eventIds: string[] | undefined): Promise<ChartDataPoint[]> {
  const now = new Date();
  const dayNames = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  const hourLabels = [
    "00h",
    "03h",
    "06h",
    "09h",
    "12h",
    "15h",
    "18h",
    "21h",
  ];

  // Se o produtor não possui nenhum evento vinculado, retorna gráfico zerado
  if (eventIds && eventIds.length === 0) {
    if (period === "7d") {
      const startDate = new Date(now);
      startDate.setDate(startDate.getDate() - 6);
      const empty7d: ChartDataPoint[] = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(startDate);
        d.setDate(d.getDate() + i);
        empty7d.push({
          label: dayNames[d.getDay()],
          vendas: 0,
          receita: 0,
        });
      }
      return empty7d;
    }
    return hourLabels.map((label) => ({ label, vendas: 0, receita: 0 }));
  }

  if (period === "7d") {
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() - 6);
    startDate.setHours(0, 0, 0, 0);

    const { data: rows, error } = await (supabase.rpc as any)(
      "get_sales_by_day",
      {
        start_date: startDate.toISOString(),
        end_date: new Date(now.getTime() + 86400000).toISOString(),
        p_event_ids: eventIds ?? null,
      },
    );

    if (error) {
      console.error("SalesChart 7d error:", error);
      throw error;
    } else {
      const mapped: ChartDataPoint[] = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(startDate);
        d.setDate(d.getDate() + i);
        const dateStr = d.toISOString().split("T")[0];
        const match = (rows as any[])?.find(
          (r: any) => r.sale_date === dateStr,
        );
        mapped.push({
          label: dayNames[d.getDay()],
          vendas: match ? Number(match.tickets_sold) : 0,
          receita: match ? Number(match.revenue) : 0,
        });
      }
      return mapped;
    }
  } else {
    const startDate = new Date(now);
    startDate.setHours(0, 0, 0, 0);

    const { data: rows, error } = await (supabase.rpc as any)(
      "get_sales_by_hour",
      {
        start_date: startDate.toISOString(),
        end_date: now.toISOString(),
        p_event_ids: eventIds ?? null,
      },
    );

    if (error) {
      console.error("SalesChart 24h error:", error);
      throw error;
    } else {
      const mapped: ChartDataPoint[] = hourLabels.map((label) => {
        const hour = parseInt(label);
        const block =
          (rows as any[])?.filter(
            (r: any) => r.sale_hour >= hour && r.sale_hour < hour + 3,
          ) || [];
        return {
          label,
          vendas: block.reduce(
            (s: number, r: any) => s + Number(r.tickets_sold),
            0,
          ),
          receita: block.reduce(
            (s: number, r: any) => s + Number(r.revenue),
            0,
          ),
        };
      });
      return mapped;
    }
  }
}

const NO_POINTS: ChartDataPoint[] = [];

export function SalesChart({
  eventIds,
  eventsLoading = false,
}: SalesChartProps) {
  const [period, setPeriod] = useState<Period>("7d");
  // Cache por período + eventos: voltar ao painel (ou alternar 24h/7 dias de novo) mostra o
  // gráfico na hora. Ao trocar de período sem cache, o gráfico anterior fica até o novo chegar.
  const { data = NO_POINTS, isLoading } = useQuery({
    queryKey: queryKeys.organizer.sales(period, eventIds),
    queryFn: () => fetchSalesChart(period, eventIds),
    enabled: !eventsLoading,
    placeholderData: keepPreviousData,
  });
  // Esqueleto só na primeira carga (sem nada em cache)
  const loading = eventsLoading || isLoading;

  return (
    <div className="bg-card rounded-2xl shadow-card p-5 md:p-6">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-lg font-bold text-foreground">
          Performance de Vendas
        </h2>
        <div className="flex gap-1 bg-secondary rounded-lg p-1">
          <button
            onClick={() => setPeriod("24h")}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              period === "24h"
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            24h
          </button>
          <button
            onClick={() => setPeriod("7d")}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              period === "7d"
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            7 dias
          </button>
        </div>
      </div>

      <div className="h-64 md:h-72">
        {loading ? (
          <SalesChartSkeleton />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 5, right: 5, left: -20, bottom: 5 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="hsl(var(--border))"
              />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "hsl(var(--card))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "12px",
                  boxShadow: "var(--shadow-elevated)",
                  padding: "12px 16px",
                }}
                labelStyle={{
                  color: "hsl(var(--foreground))",
                  fontWeight: 600,
                  marginBottom: 4,
                }}
                itemStyle={{
                  color: "hsl(var(--muted-foreground))",
                  fontSize: 13,
                }}
                formatter={(value: number, name: string) => {
                  if (name === "receita") {
                    return [
                      new Intl.NumberFormat("pt-BR", {
                        style: "currency",
                        currency: "BRL",
                      }).format(value),
                      "Receita",
                    ];
                  }
                  return [value, "Vendas"];
                }}
              />
              <Line
                type="monotone"
                dataKey="vendas"
                stroke="hsl(var(--primary))"
                strokeWidth={2.5}
                dot={{ r: 4, fill: "hsl(var(--primary))", strokeWidth: 0 }}
                activeDot={{
                  r: 6,
                  fill: "hsl(var(--primary))",
                  strokeWidth: 2,
                  stroke: "hsl(var(--card))",
                }}
              />
              <Line
                type="monotone"
                dataKey="receita"
                stroke="hsl(var(--success))"
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="flex items-center gap-6 mt-4 text-sm">
        <div className="flex items-center gap-2">
          <div className="w-3 h-0.5 rounded-full bg-primary" />
          <span className="text-muted-foreground">Ingressos vendidos</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-3 h-0.5 rounded-full bg-success border-dashed" />
          <span className="text-muted-foreground">Receita</span>
        </div>
      </div>
    </div>
  );
}

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { EventCard } from "@/components/events/EventCard";
import { CategoryFilter } from "@/components/events/CategoryFilter";
import { CategoryFilterSkeleton } from "@/components/events/CategoryFilterSkeleton";
import { EventGridSkeleton } from "@/components/events/EventCardSkeleton";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Event } from "@/types/event";

interface EventCatalogProps {
  events: Event[];
  categories: string[];
  loading: boolean;
  /** Título da lista quando o filtro é "Todos". */
  allTitle?: string;
}

/** Busca + filtro por categoria + grade de eventos (Home e /eventos). */
export function EventCatalog({ events, categories, loading, allTitle = "Eventos em destaque" }: EventCatalogProps) {
  const [selectedCategory, setSelectedCategory] = useState("Todos");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredEvents = useMemo(() => {
    const query = searchQuery.toLowerCase();
    return events.filter((event) => {
      const matchesCategory = selectedCategory === "Todos" || event.category === selectedCategory;
      const matchesSearch = event.title.toLowerCase().includes(query) || event.location.toLowerCase().includes(query);
      return matchesCategory && matchesSearch;
    });
  }, [selectedCategory, searchQuery, events]);

  return (
    <>
      <section className="mb-6">
        <div className="relative">
          <Search aria-hidden="true" className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
          <Input
            type="text"
            aria-label="Buscar eventos"
            placeholder="Buscar eventos, artistas ou locais..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-12 h-12 rounded-xl bg-secondary border-0 text-base placeholder:text-muted-foreground/70"
          />
        </div>
      </section>

      <section className="mb-8">
        {loading ? (
          <CategoryFilterSkeleton />
        ) : (
          <CategoryFilter categories={categories} selected={selectedCategory} onSelect={setSelectedCategory} />
        )}
      </section>

      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-foreground">{selectedCategory === "Todos" ? allTitle : selectedCategory}</h2>
          {loading ? (
            <Skeleton className="h-5 w-20" />
          ) : (
            <span className="text-sm text-muted-foreground">
              {filteredEvents.length} evento
              {filteredEvents.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>

        {loading ? (
          <EventGridSkeleton />
        ) : filteredEvents.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 stagger-children">
            {filteredEvents.map((event) => (
              <EventCard key={event.id} event={event} />
            ))}
          </div>
        ) : (
          <div className="text-center py-16">
            <p className="text-muted-foreground text-lg">Nenhum evento encontrado</p>
            <p className="text-muted-foreground/70 text-sm mt-1">Tente ajustar sua busca ou filtros</p>
          </div>
        )}
      </section>
    </>
  );
}

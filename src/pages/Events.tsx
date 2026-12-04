import { MainLayout } from "@/components/layout/MainLayout";
import { EventCatalog } from "@/components/events/EventCatalog";
import { usePublishedEvents } from "@/hooks/usePublishedEvents";
import { usePageMeta } from "@/hooks/usePageMeta";
import { EVENTS_DESCRIPTION, EVENTS_TITLE, buildEventsListJsonLd } from "@/lib/seo";

/** /eventos — todos os eventos com ingressos à venda (página de descoberta indexável). */
const Events = () => {
  const { events, categories, loading } = usePublishedEvents();
  usePageMeta({
    title: EVENTS_TITLE,
    description: EVENTS_DESCRIPTION,
    url: "/eventos",
    jsonLd: !loading && events.length > 0 ? buildEventsListJsonLd(events) : null,
  });

  return (
    <MainLayout>
      <div className="container py-6">
        <section className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2 break-words">Todos os eventos</h1>
          <p className="text-muted-foreground text-lg">Festas, shows e baladas com ingressos à venda agora</p>
        </section>

        <EventCatalog events={events} categories={categories} loading={loading} allTitle="Próximos eventos" />
      </div>
    </MainLayout>
  );
};

export default Events;

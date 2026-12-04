import { MainLayout } from "@/components/layout/MainLayout";
import { EventCatalog } from "@/components/events/EventCatalog";
import { Testimonials } from "@/components/home/Testimonials";
import { usePublishedEvents } from "@/hooks/usePublishedEvents";
import { usePageMeta } from "@/hooks/usePageMeta";
import { HOME_TITLE, HOME_DESCRIPTION } from "@/lib/seo";

const Index = () => {
  usePageMeta({ title: HOME_TITLE, description: HOME_DESCRIPTION, url: "/" });
  const { events, categories, loading } = usePublishedEvents();

  return (
    <MainLayout>
      <div className="container py-6">
        <section className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2 break-words">
            Descubra eventos
          </h1>
          <p className="text-muted-foreground text-lg">
            Encontre experiências incríveis perto de você
          </p>
        </section>

        <EventCatalog events={events} categories={categories} loading={loading} />

        <Testimonials />
      </div>
    </MainLayout>
  );
};

export default Index;

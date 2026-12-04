import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ORGANIZATION_JSONLD } from "@/lib/seo";

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.resolve(root, file), "utf8");

describe("index.html — meta tags base, Open Graph, Twitter e JSON-LD", () => {
  const html = read("index.html");
  const doc = new DOMParser().parseFromString(html, "text/html");
  const content = (selector: string) => doc.querySelector(selector)?.getAttribute("content");

  it("idioma, título, descrição e canonical", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("pt-BR");
    expect(doc.title).toMatch(/EasyTicket/);
    expect(content('meta[name="description"]')).toMatch(/PIX/);
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://www.easyticket.dev.br/");
  });

  it("Open Graph e Twitter Card completos", () => {
    for (const p of ["og:type", "og:site_name", "og:title", "og:description", "og:url", "og:image"]) {
      expect(content(`meta[property="${p}"]`), p).toBeTruthy();
    }
    expect(content('meta[property="og:locale"]')).toBe("pt_BR");
    expect(content('meta[property="og:url"]')).toBe("https://www.easyticket.dev.br/");
    expect(content('meta[name="twitter:card"]')).toBe("summary_large_image");
    for (const n of ["twitter:title", "twitter:description", "twitter:image"]) {
      expect(content(`meta[name="${n}"]`), n).toBeTruthy();
    }
  });

  it("JSON-LD Organization oficial (Foz do Iguaçu – PR, e-mail e telefone)", () => {
    const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
    expect(scripts).toHaveLength(1);
    const org = JSON.parse(scripts[0].textContent!);
    expect(org).toEqual(ORGANIZATION_JSONLD);
    expect(org).toMatchObject({
      "@type": "Organization",
      email: "contato.easyticket@gmail.com",
      telephone: "+5545920025315",
      address: { addressLocality: "Foz do Iguaçu", addressRegion: "PR", addressCountry: "BR" },
    });
  });
});

describe("public/robots.txt", () => {
  const robots = read("public/robots.txt");
  const lines = robots.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

  it("um único grupo para todos os robôs (grupos específicos ignorariam os Disallow)", () => {
    expect(lines.filter((l) => /^user-agent:/i.test(l))).toEqual(["User-agent: *"]);
    expect(lines).toContain("Allow: /");
  });

  it.each(["/admin", "/dashboard", "/tickets", "/validator", "/auth", "/update-password", "/api/", "/organizer", "/validador", "/profile", "/obrigado"])(
    "bloqueia %s",
    (route) => {
      expect(lines).toContain(`Disallow: ${route}`);
    },
  );

  it("não bloqueia páginas públicas", () => {
    for (const route of ["/eventos", "/event", "/termos", "/privacidade", "/saiba-mais"]) {
      expect(lines).not.toContain(`Disallow: ${route}`);
    }
  });

  it("aponta os sitemaps", () => {
    expect(lines).toContain("Sitemap: https://www.easyticket.dev.br/sitemap.xml");
    expect(lines).toContain("Sitemap: https://www.easyticket.dev.br/sitemap-eventos.xml");
  });
});

describe("public/sitemap.xml", () => {
  const xml = read("public/sitemap.xml");
  const doc = new DOMParser().parseFromString(xml, "application/xml");

  it("é XML válido em UTF-8 no namespace de sitemaps", () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(doc.documentElement.namespaceURI).toBe("http://www.sitemaps.org/schemas/sitemap/0.9");
  });

  it("lista as rotas públicas com lastmod, changefreq e priority", () => {
    const urls = Array.from(doc.getElementsByTagName("url"));
    const locs = urls.map((u) => u.getElementsByTagName("loc")[0]?.textContent);
    expect(locs).toEqual(
      expect.arrayContaining([
        "https://www.easyticket.dev.br/",
        "https://www.easyticket.dev.br/eventos",
        "https://www.easyticket.dev.br/termos",
        "https://www.easyticket.dev.br/privacidade",
      ]),
    );
    for (const url of urls) {
      expect(url.getElementsByTagName("lastmod")[0]?.textContent).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(["always", "hourly", "daily", "weekly", "monthly", "yearly", "never"]).toContain(url.getElementsByTagName("changefreq")[0]?.textContent);
      const priority = Number(url.getElementsByTagName("priority")[0]?.textContent);
      expect(priority).toBeGreaterThanOrEqual(0);
      expect(priority).toBeLessThanOrEqual(1);
    }
  });

  it("não lista rotas privadas", () => {
    expect(xml).not.toMatch(/\/(tickets|organizer|admin|auth|validador|profile)\b/);
  });
});

describe("auditoria de alt nas imagens (src/)", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx$/.test(entry.name) && !entry.name.includes(".test.")) files.push(full);
    }
  };
  walk(path.resolve(root, "src"));
  const imgs = files.flatMap((file) =>
    [...fs.readFileSync(file, "utf8").matchAll(/<img\b[\s\S]*?\/?>/g)].map((m) => ({ file: path.relative(root, file), tag: m[0] })),
  );

  it("encontra as imagens do app", () => {
    expect(imgs.length).toBeGreaterThan(5);
  });

  it("toda <img> tem alt", () => {
    expect(imgs.filter((i) => !/\balt=/.test(i.tag)).map((i) => i.file)).toEqual([]);
  });

  it('imagem decorativa (alt="") também tem aria-hidden="true"', () => {
    const decorative = imgs.filter((i) => /\balt=(""|\{""\})/.test(i.tag));
    expect(decorative.filter((i) => !/aria-hidden="true"/.test(i.tag)).map((i) => i.file)).toEqual([]);
  });

  it("alt de conteúdo não é genérico em inglês", () => {
    expect(imgs.filter((i) => /alt="(image|img|photo|picture|cover preview)"/i.test(i.tag)).map((i) => i.file)).toEqual([]);
  });
});

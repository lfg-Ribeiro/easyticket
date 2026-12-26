# Migração do site para o Cloudflare Pages (Vercel → Cloudflare)

O site (SPA React/Vite) passa a poder rodar no **Cloudflare Pages, plano Free**, com o mesmo
comportamento de hoje na Vercel. **Nada da Vercel foi removido** (`vercel.json` e `api/*.ts`
continuam iguais): a troca é só de DNS e dá para voltar em minutos.

Não muda: Supabase (banco, Auth, Edge Functions), Asaas (o webhook aponta para o Supabase),
Resend, e o domínio oficial `https://www.easyticket.dev.br`.

## O que o repositório já tem para o Cloudflare

| Arquivo | Para quê |
| --- | --- |
| `public/_headers` | Cabeçalhos de segurança em todo o site e cache imutável de 1 ano em `/assets/*` (arquivos com hash do Vite). |
| `public/_redirects` | Só comentários — explica por que **não** há regra `/* /index.html 200` (ver "Decisões"). |
| `functions/event/[[slug]].ts` | `/event/:slug` — rastreadores de prévia (WhatsApp, Facebook, X, Telegram, LinkedIn, Discord, Slack, Google-InspectionTool) recebem o HTML com Open Graph do evento; navegadores seguem para o app (`context.next()`). Equivale à regra do `vercel.json` + `api/event-og.ts`. |
| `functions/sitemap-eventos.xml.ts` | `/sitemap-eventos.xml` com os eventos publicados e futuros (equivale a `api/sitemap-events.ts`). Sem variáveis de ambiente ou com o Supabase fora, devolve um sitemap vazio **válido**. |
| `cloudflare/*.ts` | Código das Functions. Reaproveita as funções puras de `api/event-og.ts` e `api/sitemap-events.ts` (mesmo HTML, mesmo escape, mesma consulta) — nada duplicado. |
| `vite.config.ts` | `VITE_VERCEL_ANALYTICS`: o Vercel Web Analytics só é montado em build feito na Vercel. No Cloudflare nada é carregado — sem 404 nem erro no console. O GA4 (com consentimento LGPD, `easyticket_cookie_consent_v1`) funciona em qualquer host. |

O Cloudflare gera sozinho o `_routes.json` a partir da pasta `functions/`: só `/event/*` e
`/sitemap-eventos.xml` passam pelas Functions; todo o resto é arquivo estático (grátis e
ilimitado). Isso foi conferido com `wrangler pages functions build` (wrangler 4).

## 1. Criar o projeto

1. <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → aba **Pages** →
   **Connect to Git** → escolha o repositório do GitHub.
2. **Production branch:** `main`.
3. **Build settings:**

   | Campo | Valor |
   | --- | --- |
   | Framework preset | `None` (ou "React (Vite)" com os mesmos valores abaixo) |
   | Build command | `npm ci && npm run build` |
   | Build output directory | `dist` |
   | Root directory | *(vazio — raiz do repositório)* |

4. **Variáveis** (Settings → **Variables and Secrets**) — cadastre em **Production e Preview**:

   | Variável | Valor | Usada por |
   | --- | --- | --- |
   | `NODE_VERSION` | `22` | build |
   | `SKIP_DEPENDENCY_INSTALL` | `1` | build — o comando de build já roda `npm ci` com o `package-lock.json`; sem isso o Cloudflare escolhe o gerenciador sozinho e pode usar o `bun.lockb` antigo |
   | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` | build **e Functions** |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | chave *anon/publishable* do projeto | build **e Functions** |
   | `VITE_GA_MEASUREMENT_ID` | `G-…` (só se usar GA4) | build |

   - O build até acha `VITE_SUPABASE_*` no `.env` do repositório, mas as **Functions não leem o
     `.env`**: sem essas duas variáveis no painel, a prévia do WhatsApp cai no card padrão e o
     `sitemap-eventos.xml` sai vazio (sem quebrar nada).
   - A chave *anon/publishable* é pública (quem protege os dados é o RLS). **Nunca** coloque a
     `service_role` aqui.
   - Não crie `VITE_VERCEL_ANALYTICS`: sem ela, o Vercel Analytics fica desligado fora da Vercel.

5. **Save and Deploy.** O site sobe em `https://<projeto>.pages.dev`.

## 2. Testar no endereço `.pages.dev` (antes de mexer no domínio)

Troque `<projeto>` e `<slug>` (o link personalizado de um evento publicado):

```bash
BASE=https://<projeto>.pages.dev

# rastreador de prévia → HTML com Open Graph do evento
curl -s -A "WhatsApp/2.24" "$BASE/event/<slug>" | grep -E 'og:(title|image)'

# navegador → o app (SPA)
curl -s -A "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0" "$BASE/event/<slug>" | grep -c 'id="root"'

# sitemaps e robots
curl -s "$BASE/sitemap-eventos.xml" | head -n 5
curl -sI "$BASE/sitemap.xml" | grep -i content-type
curl -s "$BASE/robots.txt" | head -n 3

# cabeçalhos de segurança e rota profunda da SPA
curl -sI "$BASE/tickets" | grep -iE 'HTTP/|x-content-type-options|referrer-policy|x-frame-options|permissions-policy'
```

No navegador, com o DevTools aberto: home, página de evento, checkout (até gerar o PIX),
Meus Ingressos e o painel — **Console sem erros** e, na aba Network, **nenhuma** requisição para
`/_vercel/insights`.

> Login no `.pages.dev` só funciona se esse endereço estiver em Supabase → Authentication →
> URL Configuration → *Redirect URLs* (ex.: `https://<projeto>.pages.dev/**`). Adicione para o
> teste e remova depois. Os links do card de compartilhamento apontam sempre para o domínio
> oficial (`www`), de propósito.

## 3. Trocar o domínio `www.easyticket.dev.br`

Um dia antes, baixe o TTL do registro `www` para 300 s (5 min) onde o DNS estiver hoje.

### Caminho A — o DNS continua onde está

1. Pages → projeto → **Custom domains** → **Set up a custom domain** → `www.easyticket.dev.br`.
2. O Cloudflare mostra o destino: um **CNAME** `www` → `<projeto>.pages.dev`. No provedor de DNS,
   troque o CNAME `www` (hoje apontando para a Vercel) por esse destino.
3. Espere o domínio ficar **Active** no painel (certificado emitido) antes de testar.
4. O domínio sem `www` (`easyticket.dev.br`): no Pages, domínio raiz exige a zona DNS no
   Cloudflare. Enquanto não migrar o DNS, mantenha o redirecionamento raiz → `www` que existe hoje.

### Caminho B — levar o DNS para o Cloudflare (plano Free)

1. Cloudflare → **Add a domain** → `easyticket.dev.br` → plano Free. Ele importa os registros.
2. **Antes de trocar os nameservers**, confira registro por registro contra o DNS atual —
   principalmente:
   - e-mail (MX, SPF/TXT) e os registros do **Resend** (SPF/DKIM do domínio de envio, como
     `resend._domainkey` e o subdomínio de envio) — deixe-os como **DNS only** (nuvem cinza);
   - TXT de verificação do Google Search Console e do Meta (domínio verificado do Pixel).
   Registro esquecido aqui = e-mails de ingresso parando ou verificações perdidas.
3. Troque os nameservers no painel onde o domínio está registrado (para `.br`, o registro.br).
4. Pages → **Custom domains**: adicione `www.easyticket.dev.br` e `easyticket.dev.br`.
5. **Rules → Redirect Rules**: `easyticket.dev.br/*` → `https://www.easyticket.dev.br/${1}`
   (301, preservando o caminho e a query string).

## 4. Testes depois da troca (checklist)

- [ ] `http://www.easyticket.dev.br` redireciona para `https://` e o domínio raiz vai para `www`.
- [ ] Os comandos da seção 2 com `BASE=https://www.easyticket.dev.br`.
- [ ] `curl -sI https://www.easyticket.dev.br/assets/<arquivo>.js` → `cache-control: public, max-age=31536000, immutable`.
- [ ] Navegador: home, evento (com `?ref=` de um comissário), checkout PIX **e** cartão, Meus
      Ingressos, painel do organizador, validador (câmera abre) — Console sem erros, nenhuma
      chamada a `/_vercel/insights`.
- [ ] Banner de cookies: recusar → nenhuma requisição ao GA4; aceitar → `page_view` chega (se o
      GA4 estiver configurado).
- [ ] Meta Pixel/CAPI num evento com pixel (Meta Pixel Helper ou *Test events* no Events Manager).
- [ ] Prévia: mandar o link de um evento no WhatsApp (card com imagem) e reprocessar no
      [Sharing Debugger do Facebook](https://developers.facebook.com/tools/debug/).
- [ ] Login, cadastro e "esqueci minha senha" (o link do e-mail abre o `www` e funciona).
- [ ] Uma compra real de valor baixo no PIX: a tela pós-compra confirma e o e-mail chega.
- [ ] Google Search Console: enviar `https://www.easyticket.dev.br/sitemap-eventos.xml` e inspecionar a URL de um evento.

## 5. Voltar para a Vercel (rollback)

Mantenha o projeto da Vercel ativo por pelo menos 2 semanas. Para voltar: aponte o CNAME `www`
de novo para a Vercel (`cname.vercel-dns.com`, ou o valor que o painel da Vercel mostrar) — com
TTL de 300 s, volta em ~5 min. Na Vercel o build define `VERCEL=1`, então o Vercel Analytics
religa sozinho.

## Decisões técnicas

- **Sem `/* /index.html 200` no `_redirects`.** Sem um `404.html` na raiz do build, o Pages já
  serve o `index.html` para qualquer caminho sem arquivo (modo SPA). A regra curinga para
  `/index.html` é marcada pelo Cloudflare como **loop infinito**: no Pages ela é ignorada com
  aviso; no Workers ela bloqueia o deploy (erro 10021). Por isso o arquivo só documenta a
  decisão, e um teste garante que não exista `public/404.html` nem a regra curinga.
- **`_headers` não vale para as Functions.** O Cloudflare não aplica o `_headers` às respostas
  geradas pelas Functions; elas repetem os mesmos cabeçalhos no código
  (`cloudflare/pages.ts` → `SECURITY_HEADERS`). Um teste garante que os dois fiquem iguais.
- **Cabeçalhos escolhidos:** `X-Content-Type-Options: nosniff`, `Referrer-Policy:
  strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN` e `Permissions-Policy:
  camera=(self), microphone=(), geolocation=()` — a câmera continua liberada para o validador
  de ingressos.
- **HSTS ficou fora do `_headers`.** Ligue em SSL/TLS → Edge Certificates → HSTS quando o DNS
  estiver no Cloudflare e o HTTPS estiver confirmado em todos os subdomínios: comece com
  `max-age` baixo, sem `includeSubDomains` e sem *preload*, e aumente depois.
- **CSP ficou para depois.** O site carrega Supabase, Asaas, Meta Pixel, GA4, fontes e capas de
  eventos de outros domínios; uma CSP errada quebra o checkout. Próximo passo: inventariar as
  origens e publicar primeiro como `Content-Security-Policy-Report-Only`.
- **Limite das Functions (plano Free):** 100 mil requisições/dia, somadas com Workers da conta.
  Toda visita a `/event/*` conta (navegadores também passam pela Function, que só repassa para o
  app); arquivos estáticos não contam. Se o limite estourar, o padrão do Pages é *fail open*: o
  site segue no ar como estático (navegadores nem percebem; rastreadores veem a SPA sem o card
  do evento e o `sitemap-eventos.xml` sai como página do app até a meia-noite UTC).
- **Mesma lista de rastreadores** nos dois hosts: um teste compara `cloudflare/pages.ts` com o
  `vercel.json`.
- **Métricas de visitas no Cloudflare:** o Vercel Analytics não existe lá. Se quiser algo além do
  GA4, o Cloudflare Web Analytics (sem cookies) pode ser ligado no painel depois.

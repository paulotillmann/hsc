# Portal HSC — Hospital Santa Casa de Araguari

Sistema integrado de gestão hospitalar do **Hospital Santa Casa de Misericórdia de Araguari**, desenvolvido em **React 19 + TypeScript + Vite + Tailwind CSS v4**, com backend **Supabase** (PostgreSQL, Auth, RLS, Storage privado, Realtime, Edge Functions e Vault) e deploy em **Cloudflare Pages** (`https://hscsistemas.org`).

---

## Stack Principal

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, React Router v7, Recharts, Framer Motion, ExcelJS, pdfjs-dist, jsPDF.
- **Backend & Banco:** Supabase (PostgreSQL + RLS por módulo via `public.user_has_module(slug)`, Storage privado com Signed URLs, Edge Functions Deno, `pg_cron` + `pg_net` autenticados via Supabase Vault).
- **Integrações:** Tasy ERP (via n8n), Evolution API (WhatsApp), Bubble.io (via Edge Function `bubble-proxy`) e SMTP/IMAP institucional.

---

## Setup Local

### Pré-requisitos
- Node.js 20+
- npm 10+
- Supabase CLI (`npx supabase`)

### Passos
1. Instale as dependências:
   ```bash
   npm install
   ```
2. Copie o template de variáveis de ambiente e preencha com as chaves públicas do Supabase:
   ```bash
   cp .env.example .env
   ```
3. Inicie o servidor de desenvolvimento (`http://127.0.0.1:3000`):
   ```bash
   npm run dev
   ```

---

## Scripts Disponíveis

| Script | Descrição |
|---|---|
| `npm run dev` | Inicia o servidor Vite local (`127.0.0.1:3000`) |
| `npm run typecheck` | Executa checagem TypeScript (`tsc --noEmit`) |
| `npm run build` | Gera o build de produção com code splitting em `dist/` |
| `npm run deploy` | Gera o build e publica via Wrangler |

---

## Segurança & Governança

- **Segredos:** nunca commitar `.env`, `SERVICE_ROLE_KEY`, tokens Bubble/Evolution/n8n ou senhas SMTP/IMAP. Todos os segredos de backend residem no **Supabase Secrets** e **Supabase Vault**.
- **Storage (LGPD):** buckets com dados sensíveis (`prontuarios-pdfs`, `holerites-pdfs`, `informes-pdfs`, `curriculos`, `atestados-internato`, `tasy-snapshots`) são privados (`public = false`) e acessados exclusivamente via Signed URLs temporárias (`src/lib/storageUrl.ts`).
- **Edge Functions:** todas as funções utilizam a camada compartilhada `supabase/functions/_shared/` (`cors.ts`, `auth.ts`, `sanitize.ts`) com CORS restrito a `https://hscsistemas.org` e validação de JWT + RBAC ou segredo interno em tempo constante.
- **CI/CD:** Pull Requests para `main` executam automaticamente build de produção e varredura de segredos (**Gitleaks**) via `.github/workflows/ci.yml`.

---

## Fluxo Git Recomendado

- Crie branches curtas por feature/fix a partir de `main` (`feat/...`, `fix/...`, `chore/...`).
- Abra **Pull Request** para `main` aguardando os checks do GitHub Actions ficarem verdes.
- Marque releases com tags semânticas (`git tag -a v2.18.47 -m "Release 2.18.47"`).

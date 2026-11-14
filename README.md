# Helix AFK website

Official marketing and documentation site for Helix AFK.

**Status:** milestone 0, the foundation. The homepage currently shows a temporary design-system
preview (`noindex`) until the real sections land in milestone 1.

## Stack

- [Astro 7](https://astro.build) with TypeScript in strict mode
- Tailwind CSS 4 through the Vite plugin
- MDX for documentation and legal pages
- Self-hosted DM Serif Display, DM Sans and Cascadia Code (Fontsource, no third-party requests)
- Deployed on Cloudflare Pages as static output

## Local development

Node 24 and pnpm 12 are expected. `corepack enable` will provide the right pnpm version.

```sh
pnpm install
pnpm dev        # http://localhost:4321
pnpm build      # typecheck + production build
pnpm preview    # serve the built output
```

| Script              | Purpose                                                |
| ------------------- | ------------------------------------------------------ |
| `pnpm dev`          | Local dev server                                       |
| `pnpm build`        | `astro check` then `astro build`                       |
| `pnpm check`        | Type and content diagnostics only                      |
| `pnpm format`       | Prettier write                                         |
| `pnpm format:check` | Prettier check (used by CI)                            |
| `pnpm brand`        | Regenerate `public/brand` from `assets/helix-logo.png` |

## Structure

```
src/
  components/     Nav, Footer, Button, Container, Eyebrow
  layouts/        BaseLayout (head, fonts, skip link)
  pages/          Routes; index.astro is the temporary milestone 0 page
  styles/         tokens.css (raw palette, type, spacing) and global.css
public/
  brand/          Logo sizes and the Open Graph card
  .well-known/    security.txt
assets/           Brand source artwork
scripts/          Asset generation
```

## Design tokens

`src/styles/tokens.css` holds the palette once. `src/styles/global.css` exposes it to Tailwind with
`@theme inline`, so `bg-rose`, `text-ink` and friends are generated from the same values.

Contrast is checked against the cream canvas (`#FFF9F6`), not assumed:

| Token          | Ratio          | Use                               |
| -------------- | -------------- | --------------------------------- |
| `--ink`        | 12.9:1 on rose | Headlines                         |
| `--body-text`  | 6.4:1          | Body copy                         |
| `--muted-text` | 5.1:1          | Small text and metadata           |
| `--muted`      | 3.5:1          | Decorative text only              |
| `--accent`     | 3.8:1          | Fills and icons, never small text |
| `--berry`      | 6.2:1          | Links and small accent text       |

## Security baseline

- Strict transport, nosniff, referrer, permissions, COOP and CORP headers ship in `public/_headers`
  and are applied by Cloudflare Pages on every response.
- The CSP is enforced: scripts and fonts are first-party only, and inline styles stay allowed because
  Astro emits them for the design tokens.
- No third-party scripts, fonts or analytics requests.
- CI runs formatting, typecheck, build, `pnpm audit --prod --audit-level high`, a verified secret
  scan and dependency review on pull requests.
- `security.txt` lives at `/.well-known/security.txt`; the mailbox and domain are placeholders until
  launch details are confirmed.

## Deployment

Cloudflare Pages builds `pnpm build` and serves `dist/`.

| Setting           | Value                                |
| ----------------- | ------------------------------------ |
| Framework preset  | Astro                                |
| Build command     | `pnpm build`                         |
| Build output      | `dist`                               |
| Node version      | `24` (`NODE_VERSION=24`, see .nvmrc) |
| Production branch | `main`                               |

Security and cache headers live in `public/_headers`, which Astro copies into `dist/_headers` at build
time, so the same rules apply to every route. Set `SITE_URL` to `https://helixafk.com` in the Pages
environment so canonical URLs, Open Graph tags and the sitemap point at the right host.

## Roadmap

| Milestone | Scope                                           |
| --------- | ----------------------------------------------- |
| 0         | Foundation: tokens, shell, security headers, CI |
| 1         | Homepage (desktop and mobile)                   |
| 2         | Features, pricing, FAQ                          |
| 3         | Documentation home and one article per topic    |
| 4         | Legal documents and contact form                |
| 5         | Security hardening and CSP enforcement          |
| 6         | QA, performance, accessibility and launch       |

## Licence

Site code is licensed under Apache-2.0. Brand assets, product copy and screenshots are not.

# miwu Docs

Astro-powered static documentation site for miwu.

## Commands

```sh
npm install
npm run dev
npm run build
npm run preview
```

Run these commands from the `docs` directory.

## GitHub Pages

Docs are deployed from `.github/workflows/docs.yml` on pushes to `main` that change `docs/**` or the workflow itself. The default public URL is:

```text
https://miwudesk.top/
```

The Astro build reads `ASTRO_SITE` and `ASTRO_BASE`, defaulting to `https://miwudesk.top` and `/`.

## Content

Docs pages are authored in symmetric Chinese and English Markdown under `src/content/docs/`:

- Chinese: `src/content/docs/zh/`
- English: `src/content/docs/en/`
- Navigation & page map: `src/docs-structure.ts`

Frontmatter provides `title`, `pageTitle`, `eyebrow`, and `lead`. Markdown headings generate the right-side table of contents and client-side search index (`search-index-{locale}.json`), and fenced code blocks are compiled with Shiki highlighting.

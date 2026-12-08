# Confluence SEO & Readability Auditor

A Forge app for **Codegeist 2026** (category: **Apps for Business Teams**,
bonus target: **Best app with Atlassian MCP**).

It audits Confluence pages for SEO and readability and exposes the audit
through a `rovo:mcp` module with 5 tools:

- `audit-page` — score a page 0–100 with per-dimension findings and
  prioritised fix recommendations
- `audit-space` — audit a space's pages in small paginated chunks
- `get-page-structure` — heading tree (H1–H6), word count, media and links
- `list-space-pages` — list pages in a space with basic metadata
- `get-audit-history` — past scores for a page, so trends can be seen

The audit is fully deterministic — **no LLM is used**: an ADF walker,
manual Flesch readability, external-link HEAD checks, and a 7-dimension
score. Audit history is stored in KVS, and a UI Kit dashboard is exposed
via a Confluence content action ("Audit this page") and a global page.

## Deploy

```bash
forge login                 # Atlassian account with a dev site
forge register              # replaces the placeholder app.id in manifest.yml
forge deploy
forge install               # pick your dev site
forge lint
npm test                    # 11/11
```

> `manifest.yml` ships with a placeholder `app.id`
> (`ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000`).
> Run `forge register` after `forge login` to get the real app id —
> do not deploy with the placeholder. No `license` field is set on
> purpose: an app with a license cannot be shared via installation link
> (needed for judging).

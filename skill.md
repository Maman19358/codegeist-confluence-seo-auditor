# Confluence SEO & Readability Auditor — agent skill

Use this skill when a user asks an AI assistant to review, audit, or improve
a Confluence page or space for SEO and readability.

## What the app provides

A Forge app that exposes five MCP tools (via the `rovo:mcp` module) plus a
Confluence UI ("Audit this page" content action and a global dashboard).
All audits are deterministic — no LLM is used. Scores are 0–100.

## Tools

### `audit-page` — audit one page
Inputs: `pageId` (required), `checkLinks` (optional boolean, default true).
Returns: overall `score` (0–100) and `grade` (Excellent / Good / Needs work /
Poor), per-dimension scores, `findings` (severity error/warn/info + message +
recommendation), `recommendations` (deduplicated, prioritised), and `stats`
(word count, headings, links broken/total, media, Flesch Reading Ease,
Flesch-Kincaid grade).

### `audit-space` — audit a space in chunks
Inputs: `spaceId` (required), `limit` (default 10, max 25), `cursor`.
Returns per-page summaries (score, grade, top 3 findings) plus `nextCursor`.
Audit one chunk per call; never request a whole space at once.

### `get-page-structure` — outline only
Inputs: `pageId` (required).
Returns: heading tree (H1–H6), word count, media count, link list. Use this
before a full audit to understand the page, or when the user only wants an
outline.

### `list-space-pages` — pick audit targets
Inputs: `spaceId` (required), `limit` (default 25).
Returns: pages with id, title, last-modified date.

### `get-audit-history` — score trends
Inputs: `pageId` (required).
Returns: past scores with timestamps. Use it to tell the user whether a page
is improving or getting worse over time. Every `audit-page` call — and every
page successfully audited by `audit-space` — is recorded automatically
(max 20 entries per page, oldest first); each entry is
`{ score, grade, checkedAt }`.

## How to audit well

1. Start with `list-space-pages` to pick targets, or `get-page-structure`
   for a single page.
2. Run `audit-page` for the full report. If the user only wants a quick
   overview, `get-page-structure` is enough.
3. Present the score first, then the error findings, then the warnings.
   Quote the recommendation for each finding — do not invent new advice.
4. For a space, run `audit-space` chunk by chunk and summarise the weakest
   pages first.
5. After the user fixes issues, re-run `audit-page` and compare with
   `get-audit-history` to confirm the improvement.

## Scoring dimensions (weights)

- Heading structure (20%): exactly one H1, no skipped levels, no empty headings.
- Title & length (15%): title about 50–60 characters; body 300+ words.
- Links (20%): no broken links, no generic anchor text ("click here"),
  no duplicate destinations.
- Readability (15%): Flesch Reading Ease 60+ reads well; Flesch-Kincaid
  grade above 16 is too hard for a general audience.
- Media (10%): every image needs alt text; captions help.
- Page health (20%): updated within the last 12 months, linked from other
  pages (not orphan), unique title in the space, has labels.

## Limits

- Link checking is capped at 50 external links per audit; extra links are
  reported as unchecked, never as OK.
- Link checks use HEAD requests; a server that rejects HEAD is retried
  with GET once.
- Orphan status is reported as unknown when incoming-link data is not
  available — never claim a page is orphaned without evidence.

// Confluence UI (UI Kit, classic @forge/ui).
// - contentAction ("Audit this page"): audits the current page on open.
// - globalPage (dashboard): shows usage instructions (no page in context).
// Backend calls go through the `ui-resolver` function module via invoke().

import ForgeUI, { render, Fragment, Text, Heading, Button, useState, useEffect } from '@forge/ui';
import { invoke, view } from '@forge/bridge';

function pageIdFromContext(ctx) {
  if (!ctx) return null;
  if (ctx.contentId) return String(ctx.contentId);
  if (ctx.extension && ctx.extension.content && ctx.extension.content.id) {
    return String(ctx.extension.content.id);
  }
  return null;
}

const App = () => {
  const [pageId, setPageId] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const runAudit = (id) => {
    setLoading(true);
    setError(null);
    invoke('auditCurrentPage', { pageId: id })
      .then((r) => {
        setReport(r);
        setLoading(false);
      })
      .catch((e) => {
        setError(e.message || String(e));
        setLoading(false);
      });
  };

  useEffect(() => {
    view.getContext()
      .then((ctx) => {
        const id = pageIdFromContext(ctx);
        setPageId(id);
        if (id) runAudit(id);
        else setLoading(false);
      })
      .catch((e) => {
        setError(e.message || String(e));
        setLoading(false);
      });
  }, []);

  if (loading) {
    return (
      <Fragment>
        <Text>Running the audit…</Text>
      </Fragment>
    );
  }

  if (error) {
    return (
      <Fragment>
        <Heading size="medium">Audit failed</Heading>
        <Text>{error}</Text>
        {pageId && <Button text="Try again" onClick={() => runAudit(pageId)} />}
      </Fragment>
    );
  }

  if (!pageId) {
    return (
      <Fragment>
        <Heading size="medium">Confluence SEO Audit</Heading>
        <Text>
          Open any Confluence page and choose “Audit this page” from the page
          menu to get a 0–100 SEO and readability score with fix
          recommendations. The same audit tools are also available to AI
          assistants through the Confluence Audit MCP server.
        </Text>
      </Fragment>
    );
  }

  if (!report) {
    return (
      <Fragment>
        <Text>No audit result yet.</Text>
      </Fragment>
    );
  }

  return (
    <Fragment>
      <Heading size="medium">
        Score: {report.score} / 100 ({report.grade})
      </Heading>
      <Text>{report.title}</Text>
      <Text>
        Words: {report.stats.wordCount} · Headings: {report.stats.headings} ·
        Links: {report.stats.links.total} ({report.stats.links.broken} broken)
        · Images: {report.stats.media}
      </Text>
      {report.findings
        .filter((f) => f.severity !== 'info')
        .slice(0, 10)
        .map((f, i) => (
          <Text key={i}>
            [{f.severity.toUpperCase()}] {f.message} — {f.recommendation}
          </Text>
        ))}
      <Button text="Re-audit this page" onClick={() => runAudit(pageId)} />
    </Fragment>
  );
};

export const run = render(<App />);

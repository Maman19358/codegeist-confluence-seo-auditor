// Confluence UI (UI Kit 2, @forge/react).
// - contentAction ("Audit this page"): audits the current page on open.
// - globalPage (dashboard): instructions + audit-by-page-ID form (no page
//   in context); after an audit it shows the report and its history.
// Backend calls go through the `ui-resolver` function module via invoke().

import React, { useState, useEffect } from 'react';
import ForgeReconciler, {
  Text,
  Heading,
  Button,
  Form,
  Textfield,
  Label,
  HelperMessage,
  useForm,
} from '@forge/react';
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
  const [history, setHistory] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const { register, handleSubmit, getFieldId } = useForm<{ pageId: string }>();

  const runAudit = (id) => {
    setLoading(true);
    setError(null);
    setHistory(null);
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

  const loadHistory = (id) => {
    setHistoryLoading(true);
    setHistoryError(null);
    invoke('getHistory', { pageId: id })
      .then((r: any) => {
        // invoke() returns the resolver body directly, but its type is a
        // union with a { body, metadata } wrapper — unwrap defensively.
        const body = r && typeof r === 'object' && 'body' in r ? r.body : r;
        setHistory((body && body.history) || []);
        setHistoryLoading(false);
      })
      .catch((e) => {
        setHistoryError(e.message || String(e));
        setHistoryLoading(false);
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
      <>
        <Text>Running the audit…</Text>
      </>
    );
  }

  if (error) {
    return (
      <>
        <Heading as="h2">Audit failed</Heading>
        <Text>{error}</Text>
        {pageId && <Button onClick={() => runAudit(pageId)}>Try again</Button>}
      </>
    );
  }

  if (!pageId) {
    return (
      <>
        <Heading as="h2">Confluence SEO Audit</Heading>
        <Text>
          Open any Confluence page and choose “Audit this page” from the page
          menu to get a 0–100 SEO and readability score with fix
          recommendations. The same audit tools are also available to AI
          assistants through the Confluence Audit MCP server.
        </Text>
        <Form
          onSubmit={handleSubmit((data) => {
            const id = String(data.pageId || '').trim();
            if (id) {
              setPageId(id);
              runAudit(id);
            }
          })}
        >
          <Label labelFor={getFieldId('pageId')}>Or audit a page by ID</Label>
          <Textfield
            {...register('pageId', { required: true })}
            placeholder="e.g. 1507329"
          />
          <HelperMessage>
            Find the page ID in the page URL or via the list-space-pages MCP
            tool.
          </HelperMessage>
          <Button type="submit">Audit page</Button>
        </Form>
      </>
    );
  }

  if (!report) {
    return (
      <>
        <Text>No audit result yet.</Text>
      </>
    );
  }

  return (
    <>
      <Heading as="h2">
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
      <Button onClick={() => runAudit(pageId)}>Re-audit this page</Button>
      <Button onClick={() => loadHistory(pageId)}>Show audit history</Button>
      {historyLoading && <Text>Loading history…</Text>}
      {historyError && <Text>Could not load history: {historyError}</Text>}
      {history && history.length === 0 && (
        <Text>No previous audits recorded for this page yet.</Text>
      )}
      {history &&
        history.length > 0 &&
        history
          .slice()
          .reverse()
          .map((h, i) => (
            <Text key={i}>
              {h.checkedAt} — {h.score} / 100 ({h.grade})
            </Text>
          ))}
    </>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

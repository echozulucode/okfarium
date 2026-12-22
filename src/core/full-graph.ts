// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
import { createHash } from 'node:crypto';
import { buildOkfExplorer, normalizeOkfReviewInput, type OkfExplorerSnapshot } from './review-validation.js';
import template from './full-graph.html?raw';

export const GRAPH_SCHEMA = 'okfarium-graph/1' as const;

export function projectGraph(input: unknown) {
  const explorer = buildOkfExplorer(normalizeOkfReviewInput(input));
  return graphFromExplorer(explorer);
}

function graphFromExplorer({ report, pages, links, omittedOccurrences }: OkfExplorerSnapshot) {
  return {
    schemaVersion: GRAPH_SCHEMA,
    name: pages.find(p => p.path === 'index.md')?.title ?? 'OKF snapshot',
    provenance: 'Supplied snapshot · SHA-256 ' + report.snapshot.digest
      + (report.snapshot.declaredRevision ? ' · Caller-declared revision: ' + report.snapshot.declaredRevision : '')
      + (report.conformant ? ' · Structural review passed' : ' · Best-effort graph; review did not establish conformance'),
    version: report.declaredVersion,
    snapshot: report.snapshot,
    asOf: report.asOf,
    conformant: report.conformant,
    pages,
    links,
    omittedOccurrences,
  };
}

export type OkfGraph = ReturnType<typeof projectGraph>;
export class GraphLimitError extends Error {}

export function checkGraphCapacity(graph: OkfGraph) {
  const concepts = graph.pages.filter(p => p.kind === 'concept');
  const topics = new Set(concepts.map(p => p.path.includes('/') ? p.path.split('/')[0] : ''));
  if (graph.omittedOccurrences || concepts.length > 1000 || topics.size > 80 || graph.links.length > 10000) {
    throw new GraphLimitError('Full Graph HTML exceeds its interactive limit (1,000 concepts, 80 topics, or 10,000 link occurrences), or the projection omitted occurrences. Use graph JSON or a smaller snapshot.');
  }
}

const browserTemplate = template.replace(/\r\n?/g, '\n');
// Hash the fixed program before inserting any graph data. The JSON payload
// has its own attributed script tag and is never part of the program.
const programParts = browserTemplate.split('<script>');
const programEnd = programParts[1]?.indexOf('</script>') ?? -1;
if (programParts.length !== 2 || programEnd <= 0) {
  throw new Error('Expected one inline program in the Full Graph template.');
}
const scriptHash = createHash('sha256').update(programParts[1].slice(0, programEnd), 'utf8').digest('base64');

export function renderFullGraph(graph: OkfGraph): string {
  checkGraphCapacity(graph);
  // JSON is non-executable but remains in an HTML raw-text context. Do not
  // permit anything from the snapshot to introduce markup or a second script.
  const payload = JSON.stringify(graph).replace(/</g, '\\u003c');
  return browserTemplate.replace('__HASH__', () => scriptHash).replace('__PAYLOAD__', () => payload);
}

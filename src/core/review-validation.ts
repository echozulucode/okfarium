// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
import { createHash } from 'node:crypto';
import { parseDocument, isMap, LineCounter } from 'yaml';
import { parse } from './codec/codec.js';
import { extractItemLinks } from './codec/wikilinks.js';
import { resolveBundleLinks } from './links.js';
import { resolveOkfPath } from './review-path.js';
import { isAttestedComputation, validateAttestedComputation, hasComputationSection } from './attested.js';

export interface ReviewFile { path: string; content: string }
export interface OkfReviewSnapshot { digest: string; fileCount: number; declaredRevision?: string }
export type ReviewSeverity = 'error' | 'warning' | 'info';
export type ReviewCategory = 'conformance' | 'advisory' | 'policy' | 'compatibility';
export interface OkfReviewDiagnostic {
  ruleId: string; severity: ReviewSeverity; category: ReviewCategory;
  path: string; field?: string; line?: number; message: string; remediation: string;
}
export interface OkfReviewInput {
  files: ReviewFile[]; asOf: string; declaredRevision?: string;
  offset?: number; limit?: number; expectedSnapshot?: string;
}
export const OKF_REVIEW_SPEC = Object.freeze({
  version: '0.2', profile: 'okfarium-reviewed-okf-0.2/1',
  sha256: '5a3311d270bebb16d558010e75064f5b75323f284992641732b1c8097511f948',
  url: 'https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md',
});
export const OKF_03_REVIEW_SPEC = Object.freeze({
  version: '0.3', profile: 'okfarium-reviewed-okf-0.3/1',
  sha256: 'a1fcc51be23fce5c1e4e198f0a71af6046a5286503959caa4009311f74fac3f1',
  url: 'https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md',
});
const UNSUPPORTED_SPEC = Object.freeze({ version: null, profile: 'okfarium-unsupported-okf/1', sha256: null, url: null });
export interface OkfExplorerPage { path: string; title: string; type: string; kind: 'concept' | 'index'; }
export interface OkfExplorerLink {
  from: string; to: string; kind: 'contents' | 'reference' | 'evidence' | 'replacement';
  line: number; field?: string; excerpt: string; excerptTruncated: boolean; sourceSha256: string;
}
export interface OkfExplorerSnapshot {
  report: OkfReviewReport;
  pages: OkfExplorerPage[];
  links: OkfExplorerLink[];
  omittedOccurrences: number;
}
type ExplorerProjection = Omit<OkfExplorerSnapshot, 'report'>;
const MAX_EXPLORER_OCCURRENCES = 25_000;

export interface OkfReviewReport {
  scope: 'supplied-snapshot'; schemaVersion: 'okf-review/1'; spec: typeof OKF_REVIEW_SPEC | typeof OKF_03_REVIEW_SPEC | typeof UNSUPPORTED_SPEC; snapshot: OkfReviewSnapshot;
  asOf: string; conformant: boolean; declaredVersion: string | null;
  counts: Record<ReviewSeverity | ReviewCategory, number>;
  countsByRule: Record<string, number>;
  summary: string; diagnostics: OkfReviewDiagnostic[];
  pagination: { offset: number; limit: number; total: number; nextOffset: number | null };
  limitations: string[];
}
export class OkfReviewInputError extends Error {
  constructor(message: string, public readonly code: 'invalid_input' | 'snapshot_conflict' = 'invalid_input') { super(message); this.name = 'OkfReviewInputError'; }
}
export const OKF_REVIEW_LIMITS = Object.freeze({ files: 10000, fileBytes: 2 * 1024 * 1024, totalBytes: 32 * 1024 * 1024, pathLength: 512, revisionLength: 256, pageSize: 1000 });
export function normalizeOkfReviewInput(value: unknown): OkfReviewInput {
  if (!record(value) || Object.keys(value).some(k => !['files', 'asOf', 'declaredRevision', 'offset', 'limit', 'expectedSnapshot'].includes(k))) throw new OkfReviewInputError('Unknown review input field or invalid input object.');
  if (typeof value.asOf !== 'string' || value.asOf.length > 64 || !(dateOnly(value.asOf) || timestamp(value.asOf))) throw new OkfReviewInputError('asOf requires a valid YYYY-MM-DD or explicit-offset ISO datetime.');
  checkedFiles(value.files as ReviewFile[]);
  if (value.declaredRevision !== undefined && (!nonempty(value.declaredRevision) || value.declaredRevision.length > OKF_REVIEW_LIMITS.revisionLength)) throw new OkfReviewInputError('declaredRevision must be a non-empty string of at most 256 characters.');
  if (value.expectedSnapshot !== undefined && (typeof value.expectedSnapshot !== 'string' || !/^[a-f0-9]{64}$/.test(value.expectedSnapshot))) throw new OkfReviewInputError('expectedSnapshot must be a lowercase SHA-256 digest.');
  const offset = value.offset ?? 0, limit = value.limit ?? 100;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > OKF_REVIEW_LIMITS.pageSize) throw new OkfReviewInputError('offset must be nonnegative and limit must be 1..1000.');
  return value as unknown as OkfReviewInput;
}
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
function checkedFiles(files: ReviewFile[]): ReviewFile[] {
  if (!Array.isArray(files) || files.length > OKF_REVIEW_LIMITS.files) throw new OkfReviewInputError('files must be an array of at most 10000 entries.');
  let totalBytes = 0;
  const names = new Set<string>();
  for (const file of files) {
    if (!record(file) || Object.keys(file).some(k => k !== 'path' && k !== 'content') || typeof file.path !== 'string' || typeof file.content !== 'string') throw new OkfReviewInputError('Each file requires only string path and content.');
    const size = Buffer.byteLength(file.content, 'utf8'); totalBytes += size;
    if (size > OKF_REVIEW_LIMITS.fileBytes || totalBytes > OKF_REVIEW_LIMITS.totalBytes) throw new OkfReviewInputError('Review input exceeds file or total byte limit.');
    const path = file.path;
    if (!path || path.length > OKF_REVIEW_LIMITS.pathLength || path !== path.normalize('NFC') || /[\\\u0000-\u001f\u007f:]/.test(path)
      || path.split('/').some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) {
      throw new OkfReviewInputError(`Unsafe or non-canonical bundle path: ${path.slice(0, 120)}`);
    }
    const key = path.toLowerCase();
    if (names.has(key)) throw new OkfReviewInputError(`Duplicate or case-colliding bundle path: ${path}`);
    names.add(key);
  }
  return [...files].sort((a, b) => compare(a.path, b.path));
}
/** Snapshot hashes exact supplied strings, not Git state or unseen files. No I/O. */
export function snapshotOkfReview(files: ReviewFile[], declaredRevision?: string): OkfReviewSnapshot {
  if (declaredRevision !== undefined && (!nonempty(declaredRevision) || declaredRevision.length > OKF_REVIEW_LIMITS.revisionLength)) throw new OkfReviewInputError('declaredRevision must be a non-empty string.');
  const sorted = checkedFiles(files);
  return {
    digest: createHash('sha256').update(JSON.stringify(sorted.map(f => [f.path, f.content]))).digest('hex'),
    fileCount: sorted.length,
    ...(declaredRevision === undefined ? {} : { declaredRevision }),
  };
}
function dateOnly(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && dateOnly(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
}
function actor(value: unknown, modern: boolean): boolean {
  return typeof value === 'string' && (modern
    ? /^(?:[a-z][a-z\d+.-]*:\S+|[^\s/]+\/[^\s/]+)$/i
    : /^(?:human:[^\s:]+|process:[^\s:]+|[^\s/]+\/[^\s/]+)$/).test(value);
}
const openingFence = /^---\r?\n/;
const endingFence = /^---(?=\r?$)/m;
function declaredOkfVersion(files: ReviewFile[]): string | null {
  const root = files.find(f => f.path === 'index.md')?.content.replace(/^\uFEFF/, '') ?? '';
  const opening = openingFence.exec(root);
  if (!opening) return null;
  const tail = root.slice(opening[0].length), end = endingFence.exec(tail);
  if (!end) return null; // Main pass reports the malformed block with a source location.
  const doc = parseDocument(tail.slice(0, end.index), { schema: 'core', uniqueKeys: true });
  const value = doc.get('okf_version');
  return nonempty(value) || typeof value === 'number' ? String(value) : null;
}

/** Read-only structural review. Optional-family and project findings never change minimum conformance. */
export function validateOkfReview(input: OkfReviewInput): OkfReviewReport {
  return runReview(input);
}

/** Project the same exact snapshot references used by validation, without file or network access. */
export function buildOkfExplorer(input: OkfReviewInput): OkfExplorerSnapshot {
  const projection: ExplorerProjection = { pages: [], links: [], omittedOccurrences: 0 };
  const report = runReview(input, projection);
  const known = new Set(projection.pages.map(page => page.path));
  projection.links = projection.links.filter(link => known.has(link.to));
  return { report, ...projection };
}

function runReview(input: OkfReviewInput, explorer?: ExplorerProjection): OkfReviewReport {
  input = normalizeOkfReviewInput(input);
  if (!record(input) || !(dateOnly(input.asOf) || timestamp(input.asOf))) throw new OkfReviewInputError('asOf requires a valid YYYY-MM-DD or explicit-offset ISO datetime.');
  const files = checkedFiles(input.files);
  const snapshot = snapshotOkfReview(files, input.declaredRevision);
  if (input.expectedSnapshot !== undefined && input.expectedSnapshot !== snapshot.digest) throw new OkfReviewInputError('Snapshot conflict: content changed; restart review pagination.', 'snapshot_conflict');
  const offset = input.offset ?? 0, limit = input.limit ?? 100;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new OkfReviewInputError('offset must be nonnegative and limit must be 1..1000.');
  const diagnostics: OkfReviewDiagnostic[] = [];
  const add = (path: string, ruleId: string, category: ReviewCategory, message: string, remediation: string, field?: string, line?: number) => {
    diagnostics.push({ path, ruleId, category, severity: category === 'conformance' ? 'error' : 'warning', message: message.length > 600 ? message.slice(0, 597) + '...' : message, remediation,
      ...(field === undefined ? {} : { field }), ...(line === undefined ? {} : { line }) });
  };
  const declaredVersion = declaredOkfVersion(files);
  const spec = declaredVersion === '0.3' ? OKF_03_REVIEW_SPEC :
    declaredVersion === '0.2' || declaredVersion === null ? OKF_REVIEW_SPEC : UNSUPPORTED_SPEC;
  const modern = spec !== OKF_REVIEW_SPEC;
  const safeFiles: ReviewFile[] = [];
  let concepts = 0;
  const aliases = new Map<string, string>();
  const inScope = (path: string) => spec !== OKF_03_REVIEW_SPEC || !path.split('/').some(part => part.startsWith('.'));
  const paths = new Set(files.filter(f => inScope(f.path)).map(f => f.path));
  // Standard portable IDs take precedence over optional producer aliases.
  for (const f of files) if (paths.has(f.path) && f.path.endsWith('.md') && !/(^|\/)(index|log)\.md$/.test(f.path)) aliases.set(f.path.slice(0, -3), f.path);
  for (const file of files) {
    if (!paths.has(file.path)) continue;
    if (!file.path.endsWith('.md')) { safeFiles.push(file); continue; }
    const path = file.path;
    const base = path.split('/').at(-1)!;
    const reserved = base === 'index.md' || base === 'log.md';
    const raw = file.content.replace(/^\uFEFF/, '');
    const opening = openingFence.exec(raw);
    let fm: Record<string, unknown> = {}, body = raw, bodyLine = 1;
    let fieldLine = (_field: string) => 1;
    if (opening) {
      const end = endingFence.exec(raw.slice(opening[0].length));
      if (!end) {
        add(path, 'okf.frontmatter.unclosed', 'conformance', 'Frontmatter has no closing delimiter.', 'Add a closing --- line after the YAML mapping.', undefined, 1);
        continue;
      }
      const yamlText = raw.slice(opening[0].length, opening[0].length + end.index);
      body = raw.slice(opening[0].length + end.index + end[0].length).replace(/^\r?\n/, '');
      bodyLine = raw.slice(0, raw.length - body.length).split('\n').length;
      const lineCounter = new LineCounter();
      const doc = parseDocument(yamlText, { lineCounter, uniqueKeys: true, version: '1.2' });
      if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) {
        const issue = doc.errors[0] ?? doc.warnings[0];
        add(path, 'okf.frontmatter.invalid', 'conformance', issue ? `Invalid YAML: ${issue.message}` : 'Frontmatter must be a YAML mapping.', 'Correct YAML syntax, duplicate keys or unsupported tags; use a mapping.', undefined, issue?.linePos?.[0] ? issue.linePos[0].line + 1 : 2);
        continue;
      }
      try { fm = doc.toJS({ maxAliasCount: 100 }) as Record<string, unknown>; }
      catch { add(path, 'okf.frontmatter.alias_limit', 'conformance', 'YAML aliases exceed safe expansion limits.', 'Reduce recursive or excessive alias expansion.', undefined, 2); continue; }
      fieldLine = (field: string) => {
        const keys = field.split(/[.\[\]]+/).filter(Boolean).map(part => /^\d+$/.test(part) ? Number(part) : part);
        const node = doc.getIn(keys, true) ?? doc.get(keys[0]!, true);
        return node && typeof node === 'object' && 'range' in node && Array.isArray(node.range) ? lineCounter.linePos(node.range[0]!).line + 1 : 2;
      };
    } else if (!reserved) {
      add(path, 'okf.frontmatter.missing', modern ? 'advisory' : 'conformance', 'Markdown file without frontmatter is not a concept.', 'Leave editorial files as-is; for a concept, supply a YAML mapping with a non-empty type.', undefined, 1);
      if (!modern) continue;
    }
    if (reserved || nonempty(fm.type)) safeFiles.push(file);
    const parsedBody = parse(body);
    const blocks = parsedBody.ast.children;
    if (reserved) {
      if (base === 'index.md') {
        if (opening && path !== 'index.md') add(path, 'okf.index.frontmatter', 'conformance', 'Nested index files cannot carry frontmatter.', 'Move metadata to a concept or the bundle-root version declaration.', undefined, 1);
        if (opening && path === 'index.md') {
          if (!modern && Object.keys(fm).some(k => k !== 'okf_version')) {
            add(path, 'okf.index.extensions', 'conformance', 'Root index frontmatter contains fields beyond okf_version.', 'For strict OKF exchange, place these fields in a separate concept; retain original content until an explicit migration is approved.', undefined, 2);
            add(path, 'profile.index.extensions', 'compatibility', 'Presentation/start_here/links metadata is an extension outside the reviewed strict index profile.', 'Review export compatibility separately; validation does not modify the index.');
          }
          if (spec === UNSUPPORTED_SPEC) add(path, 'okf.version.unsupported', 'compatibility', `No conformance profile for declared OKF ${declaredVersion}.`, 'Use a validator that supports the declared version; the checks below are best effort.', 'okf_version', fieldLine('okf_version'));
          else if (!nonempty(fm.okf_version) && typeof fm.okf_version !== 'number') add(path, 'okf.index.version', 'conformance', 'Root index frontmatter lacks a scalar version declaration.', 'Declare okf_version: "0.2" or omit the frontmatter.', 'okf_version', 2);
          else if (spec === OKF_03_REVIEW_SPEC && typeof fm.okf_version !== 'string') add(path, 'okf.index.version_quoted', 'advisory', 'Quote the OKF version to preserve it as a string.', 'Use okf_version: "0.3".', 'okf_version', fieldLine('okf_version'));
        }
        if (!blocks.some(b => b.type === 'heading')) add(path, 'okf.index.heading', 'conformance', 'Index has no section heading.', 'Group directory links under Markdown headings.', undefined, bodyLine);
        if (blocks.length && blocks[0]?.type !== 'heading') add(path, 'okf.index.heading_order', 'conformance', 'Index content must begin with a heading.', 'Place the section heading before the directory entries.', undefined, bodyLine);
        if (!blocks.some((b, i) => b.type === 'list' && blocks.slice(0, i).some(before => before.type === 'heading') && extractItemLinks(parse(body.slice(b.position?.start.offset ?? 0, b.position?.end.offset))).some(l => l.type === 'markdown' && !/^[a-z][\w+.-]*:/i.test(l.target)))) add(path, 'okf.index.entries', 'conformance', 'Index has no grouped local link entries.', 'Add a Markdown list of links to the directory contents.', undefined, bodyLine);
      } else {
        if (opening) add(path, 'okf.log.frontmatter', 'conformance', 'Reserved log files cannot carry frontmatter.', 'Keep log metadata in the title and dated sections.', undefined, 1);
        const headings = blocks.filter(b => b.type === 'heading');
        if (blocks[0]?.type !== 'heading' || blocks[0].depth !== 1 || headings.filter(h => h.depth === 1).length !== 1) add(path, 'okf.log.title', 'conformance', 'Log must begin with one H1 title.', 'Start with # Update Log followed by dated H2 sections.', undefined, bodyLine);
        let previous = '9999-99-99';
        const dated = headings.filter(h => h.depth === 2);
        if (!dated.length) add(path, 'okf.log.sections', 'conformance', 'Log has no dated sections.', 'Add an ISO YYYY-MM-DD H2 section and a list of changes.', undefined, bodyLine);
        for (const heading of dated) {
          const label = heading.children.map(c => 'value' in c ? c.value : '').join('');
          const line = bodyLine + (heading.position?.start.line ?? 1) - 1;
          if (!dateOnly(label) || label >= previous) add(path, 'okf.log.date', 'conformance', 'Log dates must be valid YYYY-MM-DD, newest first without duplicates.', 'Correct date headings and order them from newest to oldest.', undefined, line);
          previous = label;
          const index = blocks.indexOf(heading);
          const next = blocks.findIndex((b, i) => i > index && b.type === 'heading');
          if (!blocks.slice(index + 1, next < 0 ? undefined : next).some(b => b.type === 'list')) add(path, 'okf.log.entries', 'conformance', 'Dated log section has no list of changes.', 'Add a prose list describing changes for this date.', undefined, line);
        }
      }
    } else if (opening && (!modern || nonempty(fm.type))) {
      if (nonempty(fm.type)) concepts++;
      const warn = (field: string, rule: string, message: string, remediation: string, category: ReviewCategory = 'advisory') => add(path, rule, category, message, remediation, field, fieldLine(field));
      if (!nonempty(fm.type)) warn('type', 'okf.type.required', 'Concept type must be a non-empty string.', 'Supply a descriptive type; custom type names are allowed.', 'conformance');
      for (const field of ['title', 'description']) if (!nonempty(fm[field])) warn(field, `okf.${field}.recommended`, `Recommended ${field} is absent or empty.`, `Add a concise ${field} when useful.`, 'policy');
      if (fm.status !== undefined && (typeof fm.status !== 'string' || !['draft', 'stable', 'deprecated'].includes(fm.status))) warn('status', 'okf.status.invalid', 'OKF lifecycle uses draft, stable or deprecated; active is not a standard state.', 'Choose an evidenced lifecycle value; do not infer publication approval.');
      if (fm.stale_after !== undefined && (!modern || fm.stale_after !== null && fm.stale_after !== '')) {
        if (!(dateOnly(fm.stale_after) || modern && timestamp(fm.stale_after))) warn('stale_after', 'okf.stale_after.shape', modern ? 'Malformed stale_after; freshness is not established.' : 'Pinned specification uses a valid YYYY-MM-DD stale_after date.', modern ? 'Use an ISO date or explicit-offset timestamp.' : 'Review the declared spec snapshot; newer upstream 0.2 uses timestamp instants.');
        else if (Date.parse(input.asOf) >= Date.parse(fm.stale_after)) warn('stale_after', 'okf.freshness.stale', `Concept is stale as of ${input.asOf}.`, 'Recheck time-sensitive claims against current evidence; do not merely advance the date.');
      }
      if (fm.generated !== undefined && (!record(fm.generated) || !actor(fm.generated.by, modern) || (fm.generated.at !== undefined && !timestamp(fm.generated.at)))) warn('generated', 'okf.generated.shape', 'Generated metadata requires a truthful actor and valid timestamp when supplied.', 'Use {by: actor, at: ISO datetime}; obtain provenance rather than guessing.');
      if (fm.verified !== undefined) {
        const events = Array.isArray(fm.verified) ? fm.verified : [fm.verified];
        if (!events.length || events.some(e => !record(e) || !actor(e.by, modern) || !timestamp(e.at))) warn('verified', 'okf.verified.shape', 'Verification events require actor and timestamp.', 'Record only checks actually performed; a bare mapping is supported.');
        if (spec === OKF_03_REVIEW_SPEC && record(fm.generated)) {
          const generatedAt = fm.generated.at;
          if (timestamp(generatedAt) && events.some(e => record(e) && timestamp(e.at) && Date.parse(e.at) < Date.parse(generatedAt))) {
            warn('verified', 'okf.verified.outdated', 'At least one recorded verification predates the content revision.', 'Keep that review as history and recheck the current content before treating it as verified.');
          }
        }
      }
      if (fm.sources !== undefined) {
        if (!Array.isArray(fm.sources)) warn('sources', 'okf.sources.shape', 'Sources must be a list.', 'Use source entries containing resource and optional id/title.');
        else {
          const ids = new Set<string>();
          fm.sources.forEach((s: unknown, i: number) => {
            if (!record(s) || !nonempty(s.resource)) warn(`sources[${i}].resource`, 'okf.source.resource', 'Source entry needs a non-empty resource.', 'Provide an actual source URL, path or explicit scope descriptor.');
            if (record(s) && s.id !== undefined) {
              if (!nonempty(s.id) || ids.has(s.id)) warn(`sources[${i}].id`, 'okf.source.id', 'Source IDs must be unambiguous when supplied.', 'Use distinct stable IDs and update matching footnotes.');
              else ids.add(s.id);
            }
          });
        }
      }
      const custom = [...(fm.id === undefined ? [] : [fm.id]), ...(Array.isArray(fm.aliases) ? fm.aliases : [])];
      if (fm.aliases !== undefined && !Array.isArray(fm.aliases)) warn('aliases', 'project.alias.shape', 'Optional aliases extension must be a list.', 'Use a list of distinct string aliases.', 'policy');
      for (const id of custom) {
        if (!nonempty(id)) warn('id', 'project.id.shape', 'Optional ID/alias is not a non-empty string.', 'Remove or correct the extension; portable identity remains the file path.', 'policy');
        else if (aliases.has(id) && aliases.get(id) !== path) warn('id', 'project.id.collision', `ID/alias ${id} collides with ${aliases.get(id)}.`, 'Choose an unambiguous alias without replacing the portable path identity.', 'policy');
        else aliases.set(id, path);
      }
      if (isAttestedComputation(fm)) for (const issue of validateAttestedComputation(fm, path, hasComputationSection(body)).issues) warn('runtime', issue.code, issue.message, 'Review the computation contract with its owner; this check never executes code.');
      if (!body.trim()) warn('body', 'review.content.empty', 'Concept body is empty.', 'Add the explanation required by the intended audience; this is readiness guidance.', 'policy');
    } else if (opening) {
      add(path, 'okf.type.required', 'advisory', 'Markdown file without a non-empty type is not a concept.', 'Supply a type if this file is intended to be a concept.', 'type', fieldLine('type'));
    }
    const pageKind = base === 'index.md' ? 'index' : !reserved && nonempty(fm.type) ? 'concept' : null;
    const pageHeading = blocks.find(block => block.type === 'heading');
    const headingTitle = pageHeading?.type === 'heading'
      ? pageHeading.children.map(child => 'value' in child ? child.value : '').join('').trim() : '';
    if (explorer && pageKind) explorer.pages.push({
      path, title: (nonempty(fm.title) ? fm.title : headingTitle || base).slice(0, 200),
      type: pageKind === 'index' ? 'Index' : String(fm.type).slice(0, 100), kind: pageKind,
    });
    let evidenceLines: string[] | undefined, sourceSha256: string | undefined;
    const checkTarget = (value: string, field?: string, line?: number) => {
      const target = resolveOkfPath(path, value, paths, field !== undefined && spec === OKF_REVIEW_SPEC);
      if (target.kind === 'external' || target.kind === 'anchor') return;
      if (explorer && pageKind && target.kind === 'resolved' && line !== undefined
          && target.path.endsWith('.md') && !/(^|\/)log\.md$/.test(target.path)) {
        if (explorer.links.length >= MAX_EXPLORER_OCCURRENCES) explorer.omittedOccurrences++;
        else {
          const contents = pageKind === 'index' || /(^|\/)index\.md$/.test(target.path);
          const text = (evidenceLines ??= raw.split(/\r?\n/))[line - 1] ?? '';
          sourceSha256 ??= createHash('sha256').update(file.content, 'utf8').digest('hex');
          explorer.links.push({
            from: path, to: target.path, kind: contents ? 'contents' : field === 'superseded_by'
              ? 'replacement' : field?.startsWith('sources[') ? 'evidence' : 'reference',
            line, excerpt: text.slice(0, 512), excerptTruncated: text.length > 512, sourceSha256,
            ...(field === undefined ? {} : { field }),
          });
        }
      }
      if (modern && /\s/.test(value.split(/[?#]/)[0]!)) add(path, 'link.unencoded_path', 'advisory', `Local path needs percent encoding: ${value}`, 'Percent-encode spaces in emitted paths. Tolerant preview still checks the target.', field, line);
      if (target.kind === 'encoding') add(path, 'link.encoding', 'advisory', `Malformed link encoding: ${value}`, 'Correct the percent-encoded target.', field, line);
      if (target.kind === 'outside') add(path, 'link.outside_bundle', 'policy', `Link escapes or ambiguously addresses the bundle: ${value}`, 'Use a bundle-contained path or an explicit external URL.', field, line);
      if (target.kind === 'missing') add(path, 'link.unresolved', 'advisory', `Link target is absent from supplied files: ${value}`, 'Correct the link or document its external/missing scope; broken links do not invalidate OKF.', field, line);
      if (target.kind === 'resolved' && target.legacyFallback) add(path, 'link.legacy_fallback', 'compatibility', `Link uses the legacy root fallback: ${value}`, 'Make the bundle-root reference explicit with a leading slash.', field, line);
    };
    for (const link of extractItemLinks(parsedBody)) {
      if (link.type === 'markdown') checkTarget(link.target, undefined, bodyLine + body.slice(0, link.start).split('\n').length - 1);
    }
    const pathFields: Array<[string, unknown, boolean]> = [
      ['resource', fm.resource, false], ['computation', fm.computation, false],
      ...(modern ? [['superseded_by', fm.superseded_by, false] as [string, unknown, boolean]] : []),
      ['executor.resource', record(fm.executor) ? fm.executor.resource : undefined, false],
      ['attester.resource', record(fm.attester) ? fm.attester.resource : undefined, false],
    ];
    if (Array.isArray(fm.sources)) fm.sources.forEach((source: unknown, i: number) => {
      if (record(source)) pathFields.push([`sources[${i}].resource`, source.resource, true]);
    });
    for (const [field, value, allowsScope] of pathFields) {
      if (!nonempty(value)) continue;
      // Sources alone may be population/scope prose rather than followable paths (OKF section 5.1).
      // Explicit relative/root/reference paths and filename-like values remain checkable even with spaces.
      if (allowsScope && /\s/.test(value) && !/^(?:\.{1,2}\/|\/|references\/)/.test(value) && !/\.[a-z0-9]{1,10}(?:[?#].*)?$/i.test(value)) continue;
      checkTarget(value, field, fieldLine(field));
    }
  }
  if (!concepts) add('', 'review.corpus.empty', 'policy', 'No concept documents were supplied.', 'Select a complete bundle with at least one concept before recommending release.');
  // Reuse existing wiki-link resolution only. Review-specific checks above cover all
  // Markdown and frontmatter path fields without changing the permissive legacy resolver.
  for (const issue of resolveBundleLinks({ files: safeFiles })) if (issue.origin === 'wiki-link') add(issue.path, issue.code, 'advisory', issue.message, 'Resolve the reference within supplied scope or record why it cannot be checked.', issue.field);
  diagnostics.sort((a, b) => compare(a.path, b.path) || (a.line ?? 0) - (b.line ?? 0) || compare(a.ruleId, b.ruleId) || compare(a.message, b.message));
  const counts = { error: 0, warning: 0, info: 0, conformance: 0, advisory: 0, policy: 0, compatibility: 0 };
  const countsByRule: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const d of diagnostics) { counts[d.severity]++; counts[d.category]++; countsByRule[d.ruleId] = (countsByRule[d.ruleId] ?? 0) + 1; }
  const conformant = spec !== UNSUPPORTED_SPEC && counts.conformance === 0;
  return {
    scope: 'supplied-snapshot', schemaVersion: 'okf-review/1', spec, snapshot, asOf: input.asOf, conformant, declaredVersion, counts, countsByRule,
    summary: `${files.length} supplied files: ${spec === UNSUPPORTED_SPEC ? 'declared specification is unsupported; no conformance verdict' : conformant ? 'minimum structural checks pass' : `${counts.conformance} conformance issue(s)`}; ${counts.warning} advisory/profile warning(s). This is not factual verification or release approval.`,
    diagnostics: diagnostics.slice(offset, offset + limit), pagination: { offset, limit, total: diagnostics.length, nextOffset: offset + limit < diagnostics.length ? offset + limit : null },
    limitations: [
      'Only supplied file strings are reviewed; completeness, Git revision, external sources, executable examples and human approval are not verified.',
      ...(spec === OKF_REVIEW_SPEC ? ['Pinned local OKF 0.2 snapshot differs from current upstream 0.2 timestamp semantics; spec digest/profile identify the reviewed rules.'] : []),
      'Links to absent files may intentionally refer to another scope; URL availability, anchors and factual support are not checked.',
      'Diagnostic messages are capped at 600 characters; global rule totals include all findings even when the page is limited.',
      'Structural conformance is independent of factual accuracy, source trust, freshness, concept lifecycle and authorization to publish.',
    ],
  };
}

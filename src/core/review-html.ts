// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
import type { OkfReviewDiagnostic, OkfReviewReport } from './review-validation.js';

const CATEGORIES = ['conformance', 'policy', 'advisory', 'compatibility'] as const;
const SHORT_LABEL = { conformance: 'Spec', policy: 'Policy', advisory: 'Advice', compatibility: 'Compat.' };
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export function renderReviewHtml(report: OkfReviewReport): string {
  const folders = new Map<string, OkfReviewDiagnostic[]>();
  for (const issue of report.diagnostics) {
    const folder = issue.path.includes('/') ? issue.path.slice(0, issue.path.lastIndexOf('/')) : '(root)';
    const list = folders.get(folder) ?? [];
    list.push(issue);
    folders.set(folder, list);
  }
  const groups = [...folders].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const fullPage = report.pagination.offset === 0 && report.pagination.nextOffset === null;
  const summary = report.spec.version === null ? 'Unsupported version' : report.conformant ? 'Structural checks pass' : 'Structural checks failed';
  const matrix = groups.map(([folder, issues], i) => '<tr><th scope="row">' + escape(folder) + '</th>' +
    CATEGORIES.map(category => {
      const count = issues.filter(issue => issue.category === category).length;
      return count ? '<td class="' + category + '"><a aria-label="' + count + ' ' + category + ' findings in ' + escape(folder) +
        '" href="#f' + i + '-' + category + '">' + count + '</a></td>' : '<td>0</td>';
    }).join('') + '</tr>').join('');
  const queue = groups.map(([folder, issues], i) => '<section><h3>' + escape(folder) + '</h3>' +
    CATEGORIES.map(category => {
      const matches = issues.filter(issue => issue.category === category);
      return matches.length ? '<h4 id="f' + i + '-' + category + '">' + category + '</h4><ol>' +
        matches.map(issue => '<li><b>' + escape(issue.ruleId) + '</b> <code>' + escape(issue.path || '(bundle)') +
          (issue.line === undefined ? '' : ':' + issue.line) + '</code>' +
          (issue.field ? ' <code>' + escape(issue.field) + '</code>' : '') + '<p>' + escape(issue.message) +
          '</p><p class="muted">Next: ' + escape(issue.remediation) + '</p></li>').join('') + '</ol>' : '';
    }).join('') + '</section>').join('');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'">' +
    '<title>Knowledge · OKF bundle health</title><style>' +
    ':root{color-scheme:light dark;font:16px/1.55 system-ui;background:#101823;color:#e8eef6}*{box-sizing:border-box}' +
    'body{margin:0}main{max-width:70rem;margin:auto;padding:clamp(1rem,4vw,3rem)}h1{font-size:clamp(2rem,6vw,3.4rem);line-height:1.1;margin:.3rem 0}' +
    'h2,h3{margin-bottom:.55rem}h4{text-transform:capitalize;margin-bottom:.45rem}p{margin:.4rem 0}.muted{color:#b7c6d6}' +
    '.eyebrow{letter-spacing:.13em;text-transform:uppercase;color:#9ddbdb;font-size:.8rem}.verdict{font-weight:700;font-size:1.2rem}' +
    '.scroll{overflow:auto}table{border-collapse:collapse;width:100%;margin:.5rem 0 1rem}th,td{text-align:left;padding:.55rem;border:1px solid #394858}' +
    'td:not(:first-child),th:not(:first-child){text-align:center}.conformance{background:#633148}.policy{background:#6a4e2a}' +
    '.advisory{background:#234f58}.compatibility{background:#3f426e}a{color:inherit}a:focus-visible{outline:2px solid white}' +
    '.compact{display:none}@media(max-width:600px){table{table-layout:fixed;font-size:.8rem}th:first-child{width:29%}th,td{padding:.4rem .15rem;overflow-wrap:anywhere}.compact{display:inline}.wide{display:none}}' +
    'code{overflow-wrap:anywhere}li{margin:0 0 .8rem}li p{margin:.15rem 0}h4:target{outline:2px solid #9ddbdb}</style>' +
    '<main><header><p class="eyebrow">Knowledge / supplied snapshot</p><h1>OKF bundle health</h1><p class="verdict">' + summary + '</p>' +
    '<p>' + escape(report.spec.profile) + ' · ' + escape(report.asOf) + ' · ' + report.snapshot.fileCount + ' supplied files</p>' +
    '<p class="muted">Snapshot <code>' + escape(report.snapshot.digest) + '</code>. Structural conformance is not factual verification or release approval.</p></header>' +
    '<h2>Findings by folder</h2><p>' + (fullPage ? 'Select a count to open the corresponding review queue.' :
      'Partial view: showing ' + report.diagnostics.length + ' of ' + report.pagination.total + ' findings, starting at offset ' + report.pagination.offset + '. Counts below apply only to this page.') + '</p>' +
    (matrix ? '<div class="scroll"><table aria-label="Finding counts by folder and category"><thead><tr><th scope="col">Folder</th>' +
      CATEGORIES.map(category => '<th scope="col" aria-label="' + category + '"><span class="wide">' + category +
        '</span><span class="compact" aria-hidden="true">' + SHORT_LABEL[category] + '</span></th>').join('') + '</tr></thead><tbody>' + matrix + '</tbody></table></div>' :
      '<p>No findings on this page.</p>') +
    (queue ? '<h2>Review queue</h2>' + queue : '') + '</main></html>\n';
}

// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
export type OkfPathResolution =
  | { kind: 'external' | 'anchor' | 'encoding' | 'outside' | 'missing' }
  | { kind: 'resolved'; path: string; legacyFallback: boolean };

/** Resolve one reference against the supplied bundle inventory, without I/O or title search. */
export function resolveOkfPath(
  sourcePath: string, reference: string, paths: ReadonlySet<string>, allowLegacyFallback = false,
): OkfPathResolution {
  if (/^[a-z][\w+.-]*:/i.test(reference) || reference.startsWith('//')) return { kind: 'external' };
  const raw = reference.split(/[?#]/)[0]!;
  if (!raw) return { kind: 'anchor' };
  let target: string;
  try { target = decodeURIComponent(raw); }
  catch { return { kind: 'encoding' }; }
  if (/[\\\x00-\x1f\x7f]/.test(target) || target.startsWith('//')) return { kind: 'outside' };
  const resolve = (segments: string[]) => {
    for (const segment of target.split('/')) {
      if (!segment || segment === '.') continue;
      if (segment === '..') {
        if (!segments.length) return null;
        segments.pop();
      } else segments.push(segment);
    }
    const path = segments.join('/');
    const index = path ? path + '/index.md' : 'index.md';
    if (!target.endsWith('/') && paths.has(path)) return path;
    if (paths.has(index)) return index;
    return undefined;
  };
  const absolute = target.startsWith('/');
  const exact = resolve(absolute ? [] : sourcePath.split('/').slice(0, -1));
  if (exact === null) return { kind: 'outside' };
  if (exact) return { kind: 'resolved', path: exact, legacyFallback: false };
  if (allowLegacyFallback && !absolute && !target.startsWith('./') && !target.startsWith('../')) {
    const fallback = resolve([]);
    if (fallback) return { kind: 'resolved', path: fallback, legacyFallback: true };
  }
  return { kind: 'missing' };
}

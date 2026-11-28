// Faster drop-in for make.fun's makefun-diff 1.0.0 (MIT, derived from jsdiff 9.0.0).
//
// run(input) returns exactly makefun-diff 1.0.0's patch of { old, new } as one JSON
// string, but computes it with a lean Myers search instead of the reference's
// path-object history: lines are interned to small integer ids, the common prefix
// and suffix are skipped on ids, the greedy search keeps only the furthest x per
// diagonal in flat Int32Array rows, and the script is rebuilt by walking those rows
// backwards. The tie-break is the house rule, not jsdiff's: when a deletion and an
// insertion reach the same point, the deletion's path is kept.
//
// Lines: a text is cut after every "\n" (the only separator; "\r" is part of its
// line); a last line with no "\n" is a line too; the empty text has no lines. Two
// lines are equal only when they are the same code units, newline or its absence
// included — so a line's id packs its bare part with whether it ended in "\n".

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Op codes for one line of the edit script. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Split a text into lines and intern them. Returns the bare parts (each line
 * without its "\n"), a Uint8Array marking which lines ended in "\n", and the
 * integer id of every line. A line's id is its part's id times two plus one when
 * the line ended in "\n", so "a\n" and "a" never share an id.
 */
function tokenize(text, intern) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const n = last + (parts[last] !== '' ? 1 : 0);
  const ids = new Int32Array(n);
  const nl = new Uint8Array(n);
  for (let i = 0; i < last; i++) {
    let id = intern.get(parts[i]);
    if (id === undefined) {
      id = intern.size;
      intern.set(parts[i], id);
    }
    ids[i] = id * 2 + 1;
    nl[i] = 1;
  }
  if (parts[last] !== '') {
    let id = intern.get(parts[last]);
    if (id === undefined) {
      id = intern.size;
      intern.set(parts[last], id);
    }
    ids[last] = id * 2;
  }
  return { parts, ids, nl, n };
}

/**
 * Myers's greedy search over the middle slices A[0..n) and B[0..m), both
 * Int32Arrays of interned ids. For d = 0, 1, 2, ... edits and each diagonal
 * k = x - y from -d to d in steps of 2, the furthest point a path of d edits
 * reaches on k is one old line past the furthest (d-1)-point on diagonal k - 1
 * (a deletion) or one new line past the furthest (d-1)-point on diagonal k + 1
 * (an insertion), whichever lies further into the old text, and the deletion
 * when both reach the same point; a move past the end of either text is no
 * candidate, and no edge diagonal is pruned. From that point the path follows
 * every run of lines equal in both as far as it goes. The first path to reach
 * both ends is the script.
 *
 * Returns the edit distance D, the final diagonal K and Vs, the furthest x of
 * every diagonal at every depth (Vs[d] indexed by k + d, -1 where no path
 * reached that diagonal).
 */
function myers(A, B, n, m) {
  const maxD = n + m;
  const Vs = new Array(maxD + 1);
  const v0 = new Int32Array(1);
  let x = 0;
  while (x < n && x < m && A[x] === B[x]) x++;
  v0[0] = x;
  Vs[0] = v0;
  if (x === n && x === m) return { D: 0, K: 0, Vs };
  for (let d = 1; d <= maxD; d++) {
    const v = new Int32Array(2 * d + 1);
    const prev = Vs[d - 1];
    // k = -d: only an insertion can reach it, from diagonal -d + 1 (prev[0]).
    {
      const pv = prev[0];
      let xx = -1;
      if (pv >= 0 && pv - (-d + 1) < m) xx = pv;
      if (xx >= 0) {
        let y = xx + d;
        while (xx < n && y < m && A[xx] === B[y]) {
          xx++;
          y++;
        }
        v[0] = xx;
        if (xx === n && y === m) {
          Vs[d] = v;
          return { D: d, K: -d, Vs };
        }
      } else {
        v[0] = -1;
      }
    }
    // Inner diagonals: both neighbours exist in prev; jDel/jIns walk them.
    let jDel = 0;
    let jIns = 2;
    for (let k = -d + 2; k <= d - 2; k += 2, jDel += 2, jIns += 2) {
      const pvD = prev[jDel];
      const pvI = prev[jIns];
      const xDel = pvD >= 0 && pvD < n ? pvD + 1 : -1;
      const xIns = pvI >= 0 && pvI - (k + 1) < m ? pvI : -1;
      if (xDel < 0 && xIns < 0) {
        v[k + d] = -1;
        continue;
      }
      let xx = xDel >= xIns ? xDel : xIns;
      let y = xx - k;
      while (xx < n && y < m && A[xx] === B[y]) {
        xx++;
        y++;
      }
      v[k + d] = xx;
      if (xx === n && y === m) {
        Vs[d] = v;
        return { D: d, K: k, Vs };
      }
    }
    // k = d: only a deletion can reach it, from diagonal d - 1 (prev[2d - 2]).
    {
      const pv = prev[2 * d - 2];
      let xx = -1;
      if (pv >= 0 && pv < n) xx = pv + 1;
      if (xx >= 0) {
        let y = xx - d;
        while (xx < n && y < m && A[xx] === B[y]) {
          xx++;
          y++;
        }
        v[2 * d] = xx;
        if (xx === n && y === m) {
          Vs[d] = v;
          return { D: d, K: d, Vs };
        }
      } else {
        v[2 * d] = -1;
      }
    }
    Vs[d] = v;
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * Walk the stored rows backwards from (n, m) at depth D and rebuild the edit
 * script as runs of one kind, in order: { kind, count } with kind KEEP, DELETE
 * or INSERT. At each depth the move is decided exactly as the forward search
 * decided it (deletion when its candidate reaches at least as far into the old
 * text), and the kept run between the move and the current point is bounded by
 * the previous point, so no kept line is ever claimed twice. Runs are merged
 * while walking, so no per-line op list is ever built.
 */
function backtrack(n, m, D, K, Vs) {
  const rev = [];
  const pushRev = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let x = n;
  let y = m;
  let k = K;
  for (let d = D; d >= 1; d--) {
    const prev = Vs[d - 1];
    const piDel = k + d - 2;
    const piIns = k + d;
    let xDel = -1;
    let xIns = -1;
    if (piDel >= 0 && piDel < prev.length) {
      const pv = prev[piDel];
      if (pv >= 0 && pv < n) xDel = pv + 1;
    }
    if (piIns >= 0 && piIns < prev.length) {
      const pv = prev[piIns];
      if (pv >= 0 && pv - (k + 1) < m) xIns = pv;
    }
    const isDel = xDel >= xIns;
    // The previous point: the end of the (d-1)-snake the move extends.
    let px;
    let py;
    if (isDel) {
      px = xDel - 1;
      py = px - (k - 1);
    } else {
      px = xIns;
      py = px - (k + 1);
    }
    // The kept run from just past the move to (x, y), then the move itself.
    const sx = isDel ? px + 1 : px;
    pushRev(KEEP, x - sx);
    pushRev(isDel ? DELETE : INSERT, 1);
    x = px;
    y = py;
    k = isDel ? k - 1 : k + 1;
  }
  // The depth-0 snake, from (0, 0) to where the walk stopped.
  pushRev(KEEP, x);
  rev.reverse();
  return rev;
}

/** One line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when the line had none. */
function written(op, part, hasNl, out) {
  if (hasNl) out.push(op + part + '\n');
  else out.push(op + part + '\n%\n');
}

/** make.fun's own patch of input.old into input.new, as one JSON string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const a = tokenize(input.old, intern);
  const b = tokenize(input.new, intern);
  const A = a.ids;
  const B = b.ids;
  const n = a.n;
  const m = b.n;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const n2 = n - prefix - suffix;
  const m2 = m - prefix - suffix;
  const { D, K, Vs } = myers(A.subarray(prefix, prefix + n2), B.subarray(prefix, prefix + m2), n2, m2);
  const midRuns = backtrack(n2, m2, D, K, Vs);

  // The runs of the edit script over the whole texts, in order.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  pushRun(KEEP, prefix);
  for (const r of midRuns) pushRun(r.kind, r.count);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const aParts = a.parts;
  const bParts = b.parts;
  const aNl = a.nl;
  const bNl = b.nl;
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written('=', aParts[at], aNl[at] === 1, out);
      for (let i = 0; i < c.dels; i++) written('-', aParts[c.o + i], aNl[c.o + i] === 1, out);
      for (let i = 0; i < c.ins; i++) written('+', bParts[c.p + i], bNl[c.p + i] === 1, out);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written('=', aParts[at], aNl[at] === 1, out);
  }
  return out.join('');
}

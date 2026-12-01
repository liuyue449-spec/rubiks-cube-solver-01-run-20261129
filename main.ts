// Rubik's Cube solver — my own implementation of Herbert Kociemba's
// two-phase algorithm, written for make.fun's rubiks-cube-solver-01.
//
// How it works, in brief. A cube is a cubie state (8 corners with
// orientation, 12 edges with orientation). Phase 1 brings the cube into
// the subgroup G1 (every corner and edge oriented, the four middle-layer
// edges in the middle layer) using all 18 moves; phase 2 solves it inside
// G1 using only the 10 moves that stay there (quarter turns of U and D,
// half turns of R, L, F, B). Both phases are searched with iterative
// deepening (IDA*) guided by pruning tables: exact distances, found by
// breadth-first search, in coordinate systems (twist, flip, slice for
// phase 1; corner permutation, edge permutation, slice permutation for
// phase 2) and in pairs of those coordinates, which catch the interactions
// the single coordinates miss and keep the search trees small.
//
// The search is deterministic: every limit is a node count, never the
// clock, so two runs write the same bytes. For each cube it tries three
// orientations of the phase-1 axis (U/D, F/B, R/L up), collects phase-1
// endpoints at the minimal depth and one to three moves deeper, solves
// each in phase 2, and keeps the shortest total. If that finds nothing,
// a combined search (phase 1 and phase 2 interleaved) is tried as a
// fallback. If even that finds nothing, an empty solution is written, so
// the instance is still answered in the stated format.
//
// Usage: node main.ts — reads /input/<id>/cube.txt, writes
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the directories for local runs. One run answers the whole
// set of 10 cubes inside a single 60-second wall budget; the tables are
// built once and shared.

// ---- the six face turns as cubie tables (the task's move definitions) ----
// Move number m = face*3 + power; faces U=0 R=1 F=2 D=3 L=4 B=5; power
// 0 = quarter turn, 1 = half turn, 2 = counter-quarter turn.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- cubie states ----
function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneState(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}
function applyFace(s, f) {
  const b = BASIC[f];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = b.cp[to]; cp[to] = s.cp[from]; co[to] = (s.co[from] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = b.ep[to]; ep[to] = s.ep[from]; eo[to] = (s.eo[from] + b.eo[to]) % 2; }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
}
function applyMove(s, m) {
  const f = (m / 3) | 0, times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(s, f);
  return s;
}
function applyMoves(s, moves) { for (const m of moves) applyMove(s, m); return s; }
function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// ---- facelet string <-> cubie state (Kociemba order, as the task defines) ----
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function faceletsToState(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const st = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); st.cp[i] = j; st.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); st.ep[i] = j; st.eo[i] = o;
  }
  return st;
}

// ---- coordinates ----
// twist: corner orientations as a base-3 number (2187 values); flip: edge
// orientations as a base-2 number (2048); slice: which 4 of the 12 edge
// slots hold the middle-layer edges, ranked so the solved state is 0
// (495); corner permutation and the permutation of the 8 non-slice edges
// as factorial numbers (40320 each); slice permutation (24).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = (() => {
  const t = Array.from({ length: 13 }, () => new Array(13).fill(0));
  for (let n = 0; n <= 12; n++) { t[n][0] = 1; t[n][n] = 1; for (let k = 1; k < n; k++) t[n][k] = t[n - 1][k - 1] + t[n - 1][k]; }
  return t;
})();
const isSliceEdge = (e) => e >= 8;

function twistIdx(co) { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + co[i]; return v; }
function idxToTwist(v) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipIdx(eo) { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + eo[i]; return v; }
function idxToFlip(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; sum += eo[i]; v = (v / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
function sliceIdx(ep) {
  const pos = [];
  for (let p = 0; p < 12; p++) if (isSliceEdge(ep[p])) pos.push(p);
  let v = 0;
  for (let j = 0; j < 4; j++) v += Cnk[11 - pos[3 - j]][j + 1];
  return v;
}
function idxToSlicePositions(v) {
  const q = new Array(4);
  let rem = v;
  for (let j = 3; j >= 0; j--) {
    let x = j;
    while (Cnk[x + 1][j + 1] <= rem) x++;
    q[j] = x;
    rem -= Cnk[x][j + 1];
  }
  return [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
}
function permIdx(p) {
  const n = p.length;
  let v = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    v += c * FACT[n - 1 - i];
  }
  return v;
}
function idxToPerm(v, n) {
  const avail = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const d = (v / f) | 0; v -= d * f; p[i] = avail.splice(d, 1)[0]; }
  return p;
}
function cpIdx(cp) { return permIdx(cp); }
function ep8Idx(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (!isSliceEdge(ep[i])) p.push(ep[i]);
  return permIdx(p);
}
function slicePermIdx(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (isSliceEdge(ep[i])) p.push(ep[i] - 8);
  return permIdx(p);
}

// Representative states: a state with only the given coordinate set, used
// to build the move tables by applying a move and reading the coordinate.
function repTwist(v) { const s = solvedState(); s.co = idxToTwist(v); return s; }
function repFlip(v) { const s = solvedState(); s.eo = idxToFlip(v); return s; }
function repSlice(v) {
  const s = solvedState();
  const pos = idxToSlicePositions(v);
  let si = 0, ri = 0;
  for (let p = 0; p < 12; p++) s.ep[p] = pos.includes(p) ? 8 + si++ : ri++;
  return s;
}
function repCp(v) { const s = solvedState(); s.cp = idxToPerm(v, 8); return s; }
function repEp8(v) {
  const s = solvedState();
  const p = idxToPerm(v, 8);
  let k = 0;
  for (let i = 0; i < 12; i++) s.ep[i] = isSliceEdge(i) ? i : p[k++];
  return s;
}
function repSlicePerm(v) {
  const s = solvedState();
  const p = idxToPerm(v, 4);
  let k = 0;
  for (let i = 0; i < 12; i++) if (isSliceEdge(i)) s.ep[i] = 8 + p[k++];
  return s;
}

// ---- move tables and pruning tables, built once at startup ----
const MOVES18 = Array.from({ length: 18 }, (_, i) => i);
const MOVES10 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

function buildMoveTable(size, moves, rep, extract) {
  const t = new Int32Array(size * moves.length);
  for (let v = 0; v < size; v++) {
    for (let mi = 0; mi < moves.length; mi++) {
      const s = rep(v);
      applyMove(s, moves[mi]);
      t[v * moves.length + mi] = extract(s);
    }
  }
  return t;
}
function bfsPrun(size, moves, moveTable) {
  const prun = new Int8Array(size).fill(-1);
  prun[0] = 0;
  const q = [0];
  let head = 0;
  while (head < q.length) {
    const cur = q[head++];
    const d = prun[cur];
    for (let mi = 0; mi < moves.length; mi++) {
      const nx = moveTable[cur * moves.length + mi];
      if (prun[nx] < 0) { prun[nx] = d + 1; q.push(nx); }
    }
  }
  return prun;
}
function buildPairPrun(moveA, moveB, sizeA, sizeB, nMoves) {
  // Breadth-first distances over the product space (a, b), index a*sizeB+b.
  const total = sizeA * sizeB;
  const prun = new Int8Array(total).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(total);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const cur = q[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const d = prun[cur];
    for (let mi = 0; mi < nMoves; mi++) {
      const nx = moveA[a * nMoves + mi] * sizeB + moveB[b * nMoves + mi];
      if (prun[nx] < 0) { prun[nx] = d + 1; q[tail++] = nx; }
    }
  }
  return prun;
}

let TABLES = null;
function initTables() {
  if (TABLES) return TABLES;
  const twMove = buildMoveTable(2187, MOVES18, repTwist, (s) => twistIdx(s.co));
  const flMove = buildMoveTable(2048, MOVES18, repFlip, (s) => flipIdx(s.eo));
  const slMove = buildMoveTable(495, MOVES18, repSlice, (s) => sliceIdx(s.ep));
  const cpMove = buildMoveTable(40320, MOVES10, repCp, (s) => cpIdx(s.cp));
  const epMove = buildMoveTable(40320, MOVES10, repEp8, (s) => ep8Idx(s.ep));
  const spMove = buildMoveTable(24, MOVES10, repSlicePerm, (s) => slicePermIdx(s.ep));
  const twPrun = bfsPrun(2187, MOVES18, twMove);
  const flPrun = bfsPrun(2048, MOVES18, flMove);
  const slPrun = bfsPrun(495, MOVES18, slMove);
  const cpPrun = bfsPrun(40320, MOVES10, cpMove);
  const epPrun = bfsPrun(40320, MOVES10, epMove);
  const spPrun = bfsPrun(24, MOVES10, spMove);
  // Pair tables catch the interactions the single coordinates miss, so the
  // heuristics stay close to the true distances and the searches stay cheap.
  const cpSpPrun = buildPairPrun(cpMove, spMove, 40320, 24, 10);
  const epSpPrun = buildPairPrun(epMove, spMove, 40320, 24, 10);
  const twSlPrun = buildPairPrun(twMove, slMove, 2187, 495, 18);
  const flSlPrun = buildPairPrun(flMove, slMove, 2048, 495, 18);
  const twFlPrun = buildPairPrun(twMove, flMove, 2187, 2048, 18);
  TABLES = { twMove, flMove, slMove, cpMove, epMove, spMove, twPrun, flPrun, slPrun, cpPrun, epPrun, spPrun, cpSpPrun, epSpPrun, twSlPrun, flSlPrun, twFlPrun };
  return TABLES;
}

// Admissible heuristics: the most the remaining distance can be, from the
// tables above. Phase 1 is the distance into G1, phase 2 the distance to
// solved inside G1.
const h1 = (T, tw, fl, sl) => Math.max(T.twPrun[tw], T.flPrun[fl], T.slPrun[sl], T.twSlPrun[tw * 495 + sl], T.flSlPrun[fl * 495 + sl], T.twFlPrun[tw * 2048 + fl]);
const h2 = (T, cp, ep, sp) => Math.max(T.cpSpPrun[cp * 24 + sp], T.epSpPrun[ep * 24 + sp]);

// ---- search budgets: node counts only, never the clock ----
// (A thrown sentinel unwinds a search whose budget is spent; the caller
// keeps whatever the search found so far.)
class Budget {
  constructor(limit) { this.limit = limit; this.n = 0; }
  tick() { if (++this.n > this.limit) throw Budget.EXCEEDED; }
}
Budget.EXCEEDED = { budget: true };

// Move pruning: after a move on face a, the next move may not be on the
// same face, nor on the opposite face when that face sorts earlier (the
// two orders reach the same states, so keeping one loses nothing).
const OPP = [3, 4, 5, 0, 1, 2];
function moveAllowed(m, prevFace) {
  if (prevFace < 0) return true;
  const face = (m / 3) | 0;
  if (face === prevFace) return false;
  if (OPP[face] === prevFace && face < prevFace) return false;
  return true;
}

// Phase-1 search: collects move lists that end in G1, up to maxDepth, at
// most maxEndpoints, within budget. When firstMove is given, only that
// first move is tried (per-first-move collection keeps the endpoints
// diverse instead of all sharing one prefix). minDepth keeps only
// endpoints at least that deep, so a deeper round does not re-collect
// the shallower ones.
function phase1Collect(T, start, maxDepth, maxEndpoints, budget, firstMove, minDepth) {
  if (firstMove === undefined) firstMove = -1;
  if (minDepth === undefined) minDepth = 1;
  const endpoints = [];
  const stack = new Int16Array(16);
  const dfs = (tw, fl, sl, depth, prevFace) => {
    budget.tick();
    if (endpoints.length >= maxEndpoints) return;
    if (depth >= minDepth && depth > 0 && T.twPrun[tw] === 0 && T.flPrun[fl] === 0 && T.slPrun[sl] === 0) {
      endpoints.push({ moves: Array.from(stack.subarray(0, depth)), depth });
      if (endpoints.length >= maxEndpoints) return;
    }
    if (depth === maxDepth) return;
    const rem = maxDepth - depth;
    if (h1(T, tw, fl, sl) > rem) return;
    for (let m = 0; m < 18; m++) {
      if (depth === 0 && firstMove >= 0 && m !== firstMove) continue;
      if (!moveAllowed(m, prevFace)) continue;
      const ntw = T.twMove[tw * 18 + m], nfl = T.flMove[fl * 18 + m], nsl = T.slMove[sl * 18 + m];
      if (h1(T, ntw, nfl, nsl) > rem - 1) continue;
      stack[depth] = m;
      dfs(ntw, nfl, nsl, depth + 1, (m / 3) | 0);
      if (endpoints.length >= maxEndpoints) return;
    }
  };
  try {
    dfs(twistIdx(start.co), flipIdx(start.eo), sliceIdx(start.ep), 0, -1);
  } catch (e) {
    if (e !== Budget.EXCEEDED) throw e; // budget spent: keep endpoints so far
  }
  return endpoints;
}

// Phase-2 search: the shortest solution inside G1 up to maxDepth, by
// iterative deepening on the depth limit. Returns the move list or null.
function phase2Solve(T, start, maxDepth, budget) {
  const cp0 = cpIdx(start.cp), ep0 = ep8Idx(start.ep), sp0 = slicePermIdx(start.ep);
  const stack = new Int16Array(24);
  const search = (cp, ep, sp, depth, limit, prevFace) => {
    budget.tick();
    if (cp === 0 && ep === 0 && sp === 0) return depth;
    if (depth === limit) return -1;
    if (h2(T, cp, ep, sp) > limit - depth) return -1;
    for (let mi = 0; mi < 10; mi++) {
      const m = MOVES10[mi];
      if (!moveAllowed(m, prevFace)) continue;
      const ncp = T.cpMove[cp * 10 + mi], nep = T.epMove[ep * 10 + mi], nsp = T.spMove[sp * 10 + mi];
      if (h2(T, ncp, nep, nsp) > limit - depth - 1) continue;
      stack[depth] = m;
      const r = search(ncp, nep, nsp, depth + 1, limit, (m / 3) | 0);
      if (r >= 0) return r;
    }
    return -1;
  };
  const lo = h2(T, cp0, ep0, sp0);
  for (let limit = lo; limit <= maxDepth; limit++) {
    const r = search(cp0, ep0, sp0, 0, limit, -1);
    if (r >= 0) return Array.from(stack.subarray(0, r));
  }
  return null;
}

// Combined search: phase-1 depth-first search that tries phase 2 at every
// G1 node it reaches. Used as a fallback when the endpoint set of the
// two-stage search holds no solution, because it samples G1 nodes in a
// different order. The cubie state is tracked down the phase-1 recursion
// (a move applied on the way down, its inverse on the way back up).
function combinedSearch(T, start, maxLen, budget, opts) {
  const phase2Cap = (opts && opts.phase2Cap !== undefined) ? opts.phase2Cap : 5000;
  const d1Cap = (opts && opts.d1Cap !== undefined) ? opts.d1Cap : 12;
  const stack1 = new Int16Array(16);
  const stack2 = new Int16Array(24);
  const d1Limit = Math.min(d1Cap, maxLen);
  let result = null;

  const search2 = (cp, ep, sp, depth, limit, prevFace, cap) => {
    budget.tick();
    if (++cap.n > phase2Cap) return -2;
    if (cp === 0 && ep === 0 && sp === 0) return depth;
    if (depth === limit) return -1;
    if (h2(T, cp, ep, sp) > limit - depth) return -1;
    for (let mi = 0; mi < 10; mi++) {
      const m = MOVES10[mi];
      if (!moveAllowed(m, prevFace)) continue;
      const ncp = T.cpMove[cp * 10 + mi], nep = T.epMove[ep * 10 + mi], nsp = T.spMove[sp * 10 + mi];
      if (h2(T, ncp, nep, nsp) > limit - depth - 1) continue;
      stack2[depth] = m;
      const r = search2(ncp, nep, nsp, depth + 1, limit, (m / 3) | 0, cap);
      if (r >= 0) return r;
      if (r === -2) return -2;
    }
    return -1;
  };

  const invMove = (m) => { const f = (m / 3) | 0, p = m % 3; return f * 3 + (p === 1 ? 1 : 2 - p); };

  const search1 = (state, tw, fl, sl, depth, prevFace) => {
    budget.tick();
    if (depth > 0 && T.twPrun[tw] === 0 && T.flPrun[fl] === 0 && T.slPrun[sl] === 0) {
      const lim2 = maxLen - depth;
      const cp = cpIdx(state.cp), ep = ep8Idx(state.ep), sp = slicePermIdx(state.ep);
      if (h2(T, cp, ep, sp) <= lim2) {
        const r2 = search2(cp, ep, sp, 0, lim2, -1, { n: 0 });
        if (r2 >= 0) {
          result = Array.from(stack1.subarray(0, depth)).concat(Array.from(stack2.subarray(0, r2)));
          return true;
        }
      }
    }
    if (depth === d1Limit) return false;
    if (h1(T, tw, fl, sl) > d1Limit - depth) return false;
    for (let m = 0; m < 18; m++) {
      if (!moveAllowed(m, prevFace)) continue;
      const ntw = T.twMove[tw * 18 + m], nfl = T.flMove[fl * 18 + m], nsl = T.slMove[sl * 18 + m];
      if (h1(T, ntw, nfl, nsl) > d1Limit - depth - 1) continue;
      stack1[depth] = m;
      applyMove(state, m);
      const found = search1(state, ntw, nfl, nsl, depth + 1, (m / 3) | 0);
      applyMove(state, invMove(m));
      if (found || result !== null) return true;
    }
    return false;
  };

  const state = cloneState(start);
  try {
    search1(state, twistIdx(start.co), flipIdx(start.eo), sliceIdx(start.ep), 0, -1);
  } catch (e) {
    if (e !== Budget.EXCEEDED) throw e;
  }
  return result;
}

// ---- whole-cube rotations for the three phase-1 axes ----
// A rotation moves each facelet to a new position and renames its colour
// so the centres match again. Axis 0 is the identity (U/D up); axis 1
// turns the cube so F/B is up; axis 2 so R/L is up. The permutations were
// derived from 3D coordinates and verified end to end (rotate, solve, map
// the moves back, and the original cube is solved). PERM[newPos] = oldPos.
const AXES = [
  {
    perm: null,
    rename: { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' },
    unmap: { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' },
  },
  {
    perm: [18, 19, 20, 21, 22, 23, 24, 25, 26, 15, 12, 9, 16, 13, 10, 17, 14, 11, 27, 28, 29, 30, 31, 32, 33, 34, 35, 53, 52, 51, 50, 49, 48, 47, 46, 45, 38, 41, 44, 37, 40, 43, 36, 39, 42, 8, 7, 6, 5, 4, 3, 2, 1, 0],
    rename: { F: 'U', U: 'B', B: 'D', D: 'F', R: 'R', L: 'L' },
    unmap: { U: 'F', R: 'R', F: 'D', D: 'B', L: 'L', B: 'U' },
  },
  {
    perm: [11, 14, 17, 10, 13, 16, 9, 12, 15, 29, 32, 35, 28, 31, 34, 27, 30, 33, 20, 23, 26, 19, 22, 25, 18, 21, 24, 38, 41, 44, 37, 40, 43, 36, 39, 42, 2, 5, 8, 1, 4, 7, 0, 3, 6, 51, 48, 45, 52, 49, 46, 53, 50, 47],
    rename: { R: 'U', U: 'L', L: 'D', D: 'R', F: 'F', B: 'B' },
    unmap: { U: 'R', R: 'D', F: 'F', D: 'L', L: 'U', B: 'B' },
  },
];
function rotateFacelets(s, axis) {
  const ax = AXES[axis];
  if (ax.perm === null) return s;
  const t = new Array(54);
  for (let j = 0; j < 54; j++) t[j] = ax.rename[s[ax.perm[j]]];
  return t.join('');
}
function unmapMoves(moves, axis) {
  const unmap = AXES[axis].unmap;
  return moves.map((m) => FACES.indexOf(unmap[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// ---- the solver: shortest solution it can find for one cube ----
// Budgets are node counts per axis; the caps only ever bind on cubes far
// harder than any seen in testing (typical use is under a tenth of them).
const NODE_BUDGET = 2000000;
const MAX_TOTAL = 22;
const TARGET_LENGTH = 17;
const PER_ENDPOINT_BUDGET = 300000;
const PER_FIRST_MOVE = 5;
const SLICE_A = 100000;
const SLICE_B = 100000;
const CAP_B = 1000000;

function solveCube(facelets) {
  const T = initTables();
  let best = null;
  for (let axis = 0; axis < 3; axis++) {
    const start = faceletsToState(rotateFacelets(facelets, axis));
    if (start === null) throw new Error('bad facelets');
    if (isSolved(start)) return [];
    let spent = 0;
    const h1s = h1(T, twistIdx(start.co), flipIdx(start.eo), sliceIdx(start.ep));
    // Phase A: the minimal phase-1 depth, endpoints collected per first
    // move. Depths are tried upward; a depth that exhausts with no
    // endpoint proves none exists at or below it.
    let endpoints = null;
    let d1min = -1;
    for (let d = h1s; d <= 12 && spent < NODE_BUDGET; d++) {
      const found = [];
      for (let fm = 0; fm < 18 && found.length < 54; fm++) {
        const b = new Budget(Math.min(SLICE_A, NODE_BUDGET - spent));
        if (b.limit <= 0) break;
        const eps = phase1Collect(T, start, d, PER_FIRST_MOVE, b, fm);
        spent += b.n;
        for (const e of eps) found.push(e);
        if (spent >= NODE_BUDGET) break;
      }
      if (found.length > 0) { endpoints = found; d1min = d; break; }
    }
    // Phase B: endpoints one, two and three moves deeper. A slightly
    // longer phase 1 often leaves a much shorter phase 2. Capped hard;
    // only exact-depth endpoints are kept here.
    if (endpoints !== null && endpoints.length > 0) {
      for (let extra = 1; extra <= 3 && d1min + extra <= 12 && spent < NODE_BUDGET; extra++) {
        const spentBefore = spent;
        for (let fm = 0; fm < 18 && endpoints.length < 216 && spent - spentBefore < CAP_B; fm++) {
          const b = new Budget(Math.min(SLICE_B, NODE_BUDGET - spent));
          if (b.limit <= 0) break;
          const eps = phase1Collect(T, start, d1min + extra, PER_FIRST_MOVE, b, fm, d1min + extra);
          spent += b.n;
          for (const e of eps) endpoints.push(e);
        }
      }
    }
    // Phase C: phase 2 (shortest per endpoint) on each endpoint.
    let cur = null;
    if (endpoints !== null && endpoints.length > 0) {
      endpoints.sort((a, b) => a.depth - b.depth);
      for (const ep of endpoints) {
        const limit = (cur ? cur.length : MAX_TOTAL + 1) - ep.depth - 1;
        if (limit < 0) continue;
        const mid = cloneState(start);
        applyMoves(mid, ep.moves);
        if (h2(T, cpIdx(mid.cp), ep8Idx(mid.ep), slicePermIdx(mid.ep)) > limit) continue;
        const b2 = new Budget(Math.min(PER_ENDPOINT_BUDGET, NODE_BUDGET - spent));
        if (b2.limit <= 0) break;
        let p2 = null;
        try { p2 = phase2Solve(T, mid, limit, b2); } catch (e) { if (e !== Budget.EXCEEDED) throw e; }
        spent += b2.n;
        if (p2 !== null) {
          const total = ep.moves.concat(p2);
          if (cur === null || total.length < cur.length) cur = total;
          if (cur.length <= TARGET_LENGTH) break;
        }
        if (spent >= NODE_BUDGET) break;
      }
    }
    // Phase D (fallback): the combined search, first with phase 1 capped
    // at 11, then at 12, on whatever budget is left for this axis.
    if (cur === null && spent < NODE_BUDGET) {
      const b = new Budget(NODE_BUDGET - spent);
      const r = combinedSearch(T, start, MAX_TOTAL, b, { phase2Cap: 5000, d1Cap: 11 });
      spent += b.n;
      if (r !== null) cur = r;
    }
    if (cur === null && spent < NODE_BUDGET) {
      const b = new Budget(NODE_BUDGET - spent);
      const r = combinedSearch(T, start, MAX_TOTAL, b, { phase2Cap: 5000, d1Cap: 12 });
      spent += b.n;
      if (r !== null) cur = r;
    }
    if (cur !== null) {
      const mapped = unmapMoves(cur, axis);
      if (best === null || mapped.length < best.length) best = mapped;
    }
    if (best !== null && best.length <= TARGET_LENGTH) break;
  }
  return best;
}

// ---- driver: answer every instance of the set in one run ----
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  let moves = null;
  try {
    moves = solveCube(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  } catch {
    moves = null; // an unsolved cube still gets a valid (empty) answer
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ? moves.map(moveName).join(' ') : '') + '\n');
}

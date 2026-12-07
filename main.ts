// Starlight solver for make.fun rubiks-cube-solver-01: a from-scratch Kociemba
// two-phase solver (Herbert Kociemba's published algorithm), written for this
// entry. One program answers 10 scrambled cubes in a single run.
//
// Usage (as the grader runs it): node main.ts, with the set mounted at
// /input (MAKEFUN_INPUT_DIR overrides) and answers written to /output
// (MAKEFUN_OUTPUT_DIR overrides). Local practice run:
//   mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
//
// Determinism: the search is bounded by node counts only. It never reads the
// wall clock, randomness, or the environment as a source of variation, so two
// executions write the same bytes. Standard library only, nothing installed.
//
// Strategy: for each cube, run the two-phase search in four deterministic
// variants (the cube as given, its inverse, and two whole-cube relabellings
// that make another axis the U/D axis), each with a fixed node budget, and
// keep the shortest solution found. The first solution a plain two-phase
// search returns is rarely the shortest; searching on after it, and from
// other angles, is what beats the house baseline's first-solution answer.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------- the cube
// Cubie model: cp/co are the 8 corners (URF UFL ULB UBR DFR DLF DBL DRB),
// ep/eo the 12 edges (UR UF UL UB DR DF DL DB FR FL BL BR). A quarter turn of
// face f is a fixed permutation of the cubies plus fixed orientation deltas;
// the six tables below are those physical moves, written out directly.

// [cp, co, ep, eo] for U, R, F, D, L, B (each a clockwise quarter turn).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A move number is face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invMove = (m) => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1);

class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// Facelet indices of each corner (3 stickers) and edge (2 stickers), and the
// colour letters of each cubie, in Kociemba's facelet order U,R,F,D,L,B.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------------------------------------------------------------- coordinates
// Kociemba's coordinates for the two-phase search. Each is a single integer
// that names one aspect of the cube, with a get (cube -> index) and a set
// (index -> a cube showing it, other aspects default). The numbering is my
// own; only the mathematics (which states share an index) is the published
// algorithm's.
//
//   twist    2187  corner orientations, base 3 of co[0..6]
//   flip     2048  edge orientations, base 2 of eo[0..10]
//   slice     495  which 4 of the 12 edge slots hold the middle-slice edges
//                   FR FL BL BR (0 when they sit in the slice, as solved)
//   frtobr  11880  slice * 24 + the order of those 4 edges
//   urftodlf 20160 the 6 corners URF..DLF: which 6 of 8 slots, times order
//   urtodf  20160  the 6 edges UR..DF within the U/D faces (phase 2 only)
//   urtoul   1320  the 3 edges UR UF UL: which 3 of 12 slots, times order
//   ubtodf   1320  the 3 edges UB DR DF: which 3 of 12 slots, times order
//   parity      2  corner permutation parity

const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= n; k++) CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const FACT = [1, 1, 2, 6, 24, 120, 720];

// Rank of a sorted k-subset of {0..n-1} in colex order: sum of C(p_i, i+1).
function combRank(pos, k) {
  let r = 0;
  for (let i = 0; i < k; i++) r += CNK[pos[i]][i + 1];
  return r;
}
// Inverse: the k-subset of {0..n-1} with the given colex rank.
function combUnrank(rank, n, k) {
  const pos = new Array(k);
  let x = k - 1;
  for (let i = n - 1; i >= 0 && x >= 0; i--) {
    if (rank >= CNK[i][x + 1]) { pos[x] = i; rank -= CNK[i][x + 1]; x--; }
  }
  return pos;
}
// Lehmer code of an ordering of distinct values (0..n-1 each once).
function lehmerRank(order) {
  const n = order.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (order[j] < order[i]) smaller++;
    r += smaller * FACT[n - 1 - i];
  }
  return r;
}
function lehmerUnrank(rank, values) {
  const pool = values.slice().sort((a, b) => a - b);
  const n = pool.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rank / f) | 0;
    rank -= q * f;
    out[i] = pool.splice(q, 1)[0];
  }
  return out;
}

// Positions holding a set of cubies, in ascending slot order, and the cubies
// sitting there, in the same order.
function slotsOf(perm, lo, hi) {
  const pos = [], who = [];
  for (let i = 0; i < perm.length; i++) if (perm[i] >= lo && perm[i] <= hi) { pos.push(i); who.push(perm[i]); }
  return [pos, who];
}

// Middle-slice combination: mirror the slot numbers so the solved slots
// (8,9,10,11) rank 0. Rank of the 4 slice-edge slots among 12.
function sliceCombOf(ep) {
  const [pos] = slotsOf(ep, 8, 11);
  const mirrored = pos.map((p) => 11 - p).sort((a, b) => a - b);
  return combRank(mirrored, 4);
}
function sliceSlotsOf(comb) {
  const mirrored = combUnrank(comb, 12, 4);
  return mirrored.map((p) => 11 - p).sort((a, b) => a - b);
}

const COORD = {
  twist: {
    get(c) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; },
    set(c, v) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; parity += c.co[i]; v = (v / 3) | 0; }
      c.co[7] = (3 - (parity % 3)) % 3;
      return c;
    },
  },
  flip: {
    get(c) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; },
    set(c, v) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; parity += c.eo[i]; v = (v / 2) | 0; }
      c.eo[11] = (2 - (parity % 2)) % 2;
      return c;
    },
  },
  frtobr: {
    get(c) {
      const [pos, who] = slotsOf(c.ep, 8, 11);
      const mirrored = pos.map((p) => 11 - p).sort((a, b) => a - b);
      const order = pos.map((p) => c.ep[p] - 8);
      return combRank(mirrored, 4) * 24 + lehmerRank(order);
    },
    set(c, v) {
      const comb = (v / 24) | 0, ord = v % 24;
      const pos = sliceSlotsOf(comb);
      const who = lehmerUnrank(ord, [8, 9, 10, 11]);
      for (let i = 0; i < 12; i++) c.ep[i] = -1;
      for (let i = 0; i < 4; i++) c.ep[pos[i]] = who[i];
      return c;
    },
  },
  urftodlf: {
    get(c) {
      const [pos, who] = slotsOf(c.cp, 0, 5);
      return combRank(pos, 6) * 720 + lehmerRank(who);
    },
    set(c, v) {
      const comb = (v / 720) | 0, ord = v % 720;
      const pos = combUnrank(comb, 8, 6);
      const who = lehmerUnrank(ord, [0, 1, 2, 3, 4, 5]);
      for (let i = 0; i < 8; i++) c.cp[i] = -1;
      for (let i = 0; i < 6; i++) c.cp[pos[i]] = who[i];
      return c;
    },
  },
  // Only meaningful inside phase 2's subgroup, where edges 0..5 sit in the
  // eight U/D slots. Outside the subgroup its value is out of range, so the
  // search reads it only on subgroup states.
  urtodf: {
    get(c) {
      const [pos, who] = slotsOf(c.ep, 0, 5);
      return combRank(pos, 6) * 720 + lehmerRank(who);
    },
    set(c, v) {
      const comb = (v / 720) | 0, ord = v % 720;
      const pos = combUnrank(comb, 8, 6);
      const who = lehmerUnrank(ord, [0, 1, 2, 3, 4, 5]);
      for (let i = 0; i < 12; i++) c.ep[i] = -1;
      for (let i = 0; i < 6; i++) c.ep[pos[i]] = who[i];
      return c;
    },
  },
  urtoul: {
    get(c) {
      const [pos, who] = slotsOf(c.ep, 0, 2);
      return combRank(pos, 3) * 6 + lehmerRank(who);
    },
    set(c, v) {
      const comb = (v / 6) | 0, ord = v % 6;
      const pos = combUnrank(comb, 12, 3);
      const who = lehmerUnrank(ord, [0, 1, 2]);
      for (let i = 0; i < 12; i++) c.ep[i] = -1;
      for (let i = 0; i < 3; i++) c.ep[pos[i]] = who[i];
      return c;
    },
  },
  ubtodf: {
    get(c) {
      const [pos, who] = slotsOf(c.ep, 3, 5);
      return combRank(pos, 3) * 6 + lehmerRank(who);
    },
    set(c, v) {
      const comb = (v / 6) | 0, ord = v % 6;
      const pos = combUnrank(comb, 12, 3);
      const who = lehmerUnrank(ord, [3, 4, 5]);
      for (let i = 0; i < 12; i++) c.ep[i] = -1;
      for (let i = 0; i < 3; i++) c.ep[pos[i]] = who[i];
      return c;
    },
  },
};

function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880, N_SLICE = 495;
const N_URFTODLF = 20160, N_URTODF = 20160, N_URTOUL = 1320, N_UBTODF = 1320;

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// A quarter turn flips corner parity, a half turn does not.
const PARITY_MOVE = [new Uint8Array(18), new Uint8Array(18)];
for (let m = 0; m < 18; m++) { PARITY_MOVE[0][m] = m % 3 === 1 ? 0 : 1; PARITY_MOVE[1][m] = m % 3 === 1 ? 1 : 0; }

// Moves allowed after a move of face f: no face twice running, and opposite
// faces only in the order U then D, R then L, F then B.
function nextMoves(moves, last) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(Array.from({ length: 18 }, (_, m) => m), last));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(MOVES2, last));

const T = {};

function moveTable(corners, coord, size, moves) {
  const table = new Int32Array(size * 18).fill(-1);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (const m of moves) {
      const face = BASIC[(m / 3) | 0];
      const powers = m % 3;
      for (let k = 0; k <= powers; k++) cube[apply](face);
      table[i * 18 + m] = COORD[coord].get(cube);
      for (let k = powers; k < 3; k++) cube[apply](face);
    }
  }
  return table;
}

// Breadth-first distances from index 0, over the given moves. `next(i, m)`
// is the neighbour of state i under move m. Queue-based: each state expands
// once, so the build is linear in the table size.
function pruningTable(size, moves, next) {
  const table = new Int8Array(size).fill(-1);
  table[0] = 0;
  const queue = [0];
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (j >= 0 && table[j] < 0) { table[j] = d; queue.push(j); }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return;
  const ALL = Array.from({ length: 18 }, (_, m) => m);
  T.twist = moveTable(true, 'twist', N_TWIST, ALL);
  T.flip = moveTable(false, 'flip', N_FLIP, ALL);
  T.frtobr = moveTable(false, 'frtobr', N_FRTOBR, ALL);
  // Full tables (all 18 moves): startPhase2 replays the phase-1 path through
  // them, and phase-1 moves are not phase-2 moves. The urtodf rows for
  // non-phase-2 moves leave the subgroup and hold values outside the
  // coordinate's range; they are never read, because phase 2 only ever
  // applies phase-2 moves from inside the subgroup.
  T.urftodlf = moveTable(true, 'urftodlf', N_URFTODLF, ALL);
  T.urtodf = moveTable(false, 'urtodf', N_URTODF, ALL);
  T.urtoul = moveTable(false, 'urtoul', N_URTOUL, ALL);
  T.ubtodf = moveTable(false, 'ubtodf', N_UBTODF, ALL);
  // Slice-only table: the slice combination after a move depends on the old
  // combination alone, so take it from the frtobr table with perm part 0.
  T.slice = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) T.slice[s * 18 + m] = (T.frtobr[(s * 24) * 18 + m] / 24) | 0;
  }
  // Merge: the two 3-edge coordinates of a phase-1 state combine into urtodf.
  T.merge = new Int32Array(336 * 336).fill(-1);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.urtoul.set(a, x);
      COORD.ubtodf.set(b, y);
      let clash = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { clash = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      if (!clash) T.merge[x * 336 + y] = COORD.urtodf.get(b);
    }
  }
  // Phase 1: distance to oriented + slice-solved, from (flip, slice) and
  // (twist, slice). Phase 2: distance to solved, from (urtodf, slice perm,
  // parity) and (urftodlf, slice perm, parity).
  T.sliceFlip = pruningTable(N_SLICE * N_FLIP, ALL, (i, m) => {
    const slice = i % N_SLICE, flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.sliceTwist = pruningTable(N_SLICE * N_TWIST, ALL, (i, m) => {
    const slice = i % N_SLICE, twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  // Inside phase 2 the slice edges never leave the slice, so the slice
  // combination stays 0 and frtobr is just its permutation part (0..23);
  // the frtobr table row of a bare permutation is therefore the next one.
  const phase2Next = (table) => (i, m) => {
    const parity = i % 2, rest = (i / 2) | 0;
    const slicePerm = rest % 24, c = (rest / 24) | 0;
    return (table[c * 18 + m] * 24 + T.frtobr[slicePerm * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  };
  T.sliceUrfParity = pruningTable(24 * N_URFTODLF * 2, MOVES2, phase2Next(T.urftodlf));
  T.sliceUrtodfParity = pruningTable(24 * N_URTODF * 2, MOVES2, phase2Next(T.urtodf));
  T.ready = true;
}

// ---------------------------------------------------------------- the search
// Two-phase search with a node budget (deterministic: the count, never the
// clock, decides when to stop). Phase 1 walks to the subgroup H (oriented,
// slice edges home) by iterative deepening; every phase-1 solution found is
// handed to phase 2, which searches inside H for the shortest finish. The
// best total found so far caps both phases, so the search keeps improving
// its answer instead of stopping at the first one.

const NODES_PER_VARIANT = 10000000;
const MAX_LEN = 22;

function twoPhase(cube, budget, maxLen, first) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.frtobr.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.urftodlf.get(cube);
  const urtoul0 = COORD.urtoul.get(cube);
  const ubtodf0 = COORD.ubtodf.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;

  const far = (v) => (v < 0 ? 99 : v);
  const dist1 = (flip, twist, slice) => Math.max(
    far(T.sliceFlip[N_SLICE * flip + slice]),
    far(T.sliceTwist[N_SLICE * twist + slice]));
  const dist2 = (urtodf, urftodlf, frtobr, parity) => Math.max(
    far(T.sliceUrtodfParity[(urtodf * 24 + (frtobr % 24)) * 2 + parity]),
    far(T.sliceUrfParity[(urftodlf * 24 + (frtobr % 24)) * 2 + parity]));

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > budget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        T.urtodf[urtodf * 18 + m], T.urftodlf[urftodlf * 18 + m],
        T.frtobr[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > budget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        T.slice[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, budget) };
}

// ---------------------------------------------------------------- variants
// A whole-cube relabelling: rotate the cube in space, then rename the faces
// so the new string still names its own centres. Solving the relabelled cube
// and mapping the moves back solves the original, often shorter, because the
// two-phase split falls on a different axis. Facelet positions come from the
// cube's geometry: +x = R, +y = U, +z = F, faces read row by row from outside.

function faceletPos(i) {
  const f = (i / 9) | 0, r = ((i % 9) / 3) | 0, c = i % 3;
  switch (f) {
    case 0: return [-1 + c, 1, -1 + r];   // U, F at the bottom of its picture
    case 1: return [1, 1 - r, 1 - c];     // R
    case 2: return [-1 + c, 1 - r, 1];    // F
    case 3: return [-1 + c, -1, 1 - r];   // D, F at the top of its picture
    case 4: return [-1, 1 - r, -1 + c];   // L
    case 5: return [1 - c, 1 - r, -1];    // B
  }
}
const NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const POS = Array.from({ length: 54 }, (_, i) => faceletPos(i));
const pk = (p) => p.join(',');
const POSMAP = new Map(POS.map((p, i) => [pk(p) + '|' + pk(NORMALS[(i / 9) | 0]), i]));

const ROTS = {
  id: ([x, y, z]) => [x, y, z],
  z90: ([x, y, z]) => [y, -x, z],  // U -> R: the R/L axis becomes the U/D axis
  x90: ([x, y, z]) => [x, z, -y],  // F -> U: the F/B axis becomes the U/D axis
};

function rotateFacelets(s, rot) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    perm[POSMAP.get(pk(rot(POS[i])) + '|' + pk(rot(NORMALS[(i / 9) | 0])))] = i;
  }
  const letterMap = {};
  for (let f = 0; f < 6; f++) {
    const rn = rot(NORMALS[f]);
    letterMap[FACES[f]] = FACES[NORMALS.findIndex((m) => m[0] === rn[0] && m[1] === rn[1] && m[2] === rn[2])];
  }
  const out = new Array(54);
  for (let d = 0; d < 54; d++) out[d] = letterMap[s[perm[d]]];
  return out.join('');
}

// A move on face g of the relabelled cube is a move on the face that the
// rotation took g from, in the original labelling.
function faceMap(rot) {
  const inv = {};
  for (let f = 0; f < 6; f++) inv[pk(rot(NORMALS[f]))] = FACES[f];
  const out = {};
  for (let f = 0; f < 6; f++) out[FACES[f]] = inv[pk(NORMALS[f])];
  return out;
}

function invertCube(c) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}

// Solve one cube through every variant, keeping the shortest solution.
// Variants run in a fixed order; a variant only accepts a solution strictly
// shorter than the best so far, and the loop stops early once a solution of
// 17 moves or fewer is in hand (near the bar for these scrambles).
function solveCube(cube) {
  let best = null;
  const variants = ['id', 'inv', 'z90', 'x90'];
  for (const v of variants) {
    if (best && best.length <= 17) break;
    const maxLen = best ? best.length - 1 : MAX_LEN;
    let moves = null;
    if (v === 'inv') {
      const r = twoPhase(invertCube(cube), NODES_PER_VARIANT, maxLen, false);
      if (r.moves) moves = r.moves.map(invMove).reverse();
    } else {
      const rot = ROTS[v];
      const relabelled = Cube.fromFacelets(rotateFacelets(cube.toFacelets(), rot));
      if (!relabelled) continue;
      const r = twoPhase(relabelled, NODES_PER_VARIANT, maxLen, false);
      if (r.moves) {
        const fm = faceMap(rot);
        moves = r.moves.map((m) => FACES.indexOf(fm[FACES[(m / 3) | 0]]) * 3 + (m % 3));
      }
    }
    if (moves && (!best || moves.length < best.length)) best = moves;
  }
  if (!best) {
    // Fallback: a first-solution search with a large budget, so the answer is
    // always a valid solution when one exists at all.
    const r = twoPhase(cube, NODES_PER_VARIANT * 4, MAX_LEN, true);
    best = r.moves || [];
  }
  return best;
}

// ---------------------------------------------------------------- driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(I).sort()) {
  let moves = [];
  try {
    const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solveCube(cube);
  } catch {
    moves = [];
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

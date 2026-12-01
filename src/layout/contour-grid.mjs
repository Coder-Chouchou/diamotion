// Non-uniform Hanan grid solver, component bridging, foreign-intruder escape channels,
// orthogonal convex span closure, and staircase simplification for 90-degree contours.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { round1 } from '../core/model.mjs';
import { boxesOverlap, pointInPolygon } from '../core/geometry.mjs';
import { edgeClashesWithSegments, nudgeClearOfBorders } from './group-hierarchy.mjs';

function dedupeSortedCoords(raw, minGap = 1.0) {
  const sorted = [...raw].filter(Number.isFinite).sort((a, b) => a - b);
  const out = [];
  for (const v of sorted) {
    if (!out.length || v - out[out.length - 1] >= minGap) {
      out.push(round1(v));
    }
  }
  return out;
}

/**
 * Solve the Hanan-grid topology around `paddedMembers` while strictly excluding `expandedForeign`
 * and avoiding parallel clashes with `existingFrameSegs`. Returns the ordered clockwise polygon loop
 * vertices `Array<[x, y]>` or `null`.
 */
export function traceRectilinearContourGrid(
  memberBoxes,
  paddedMembers,
  foreignBoxes,
  expandedForeign,
  existingFrameSegs = []
) {
  let allMinX = Infinity;
  let allMinY = Infinity;
  let allMaxX = -Infinity;
  let allMaxY = -Infinity;
  const rawXs = [];
  const rawYs = [];

  for (const b of [...paddedMembers, ...expandedForeign]) {
    allMinX = Math.min(allMinX, b.x);
    allMinY = Math.min(allMinY, b.y);
    allMaxX = Math.max(allMaxX, b.x + b.w);
    allMaxY = Math.max(allMaxY, b.y + b.h);
    rawXs.push(b.x, b.x + b.w);
    rawYs.push(b.y, b.y + b.h);
  }

  // Multi-lane clash-free outer safety corridor ring (strictly outside all `expandedForeign` walls!)
  const lRing1 = nudgeClearOfBorders(false, allMinX - 18, allMinY - 56, allMaxY + 56, existingFrameSegs, -1, allMinX - 42, allMinX - 10);
  const lRing2 = nudgeClearOfBorders(false, lRing1 - 16, allMinY - 56, allMaxY + 56, existingFrameSegs, -1, lRing1 - 44, lRing1 - 10);
  const rRing1 = nudgeClearOfBorders(false, allMaxX + 18, allMinY - 56, allMaxY + 56, existingFrameSegs, 1, allMaxX + 10, allMaxX + 42);
  const rRing2 = nudgeClearOfBorders(false, rRing1 + 16, allMinY - 56, allMaxY + 56, existingFrameSegs, 1, rRing1 + 10, rRing1 + 44);
  const tRing1 = nudgeClearOfBorders(true, allMinY - 18, allMinX - 56, allMaxX + 56, existingFrameSegs, -1, allMinY - 42, allMinY - 10);
  const tRing2 = nudgeClearOfBorders(true, tRing1 - 16, allMinX - 56, allMaxX + 56, existingFrameSegs, -1, tRing1 - 44, tRing1 - 10);
  const bRing1 = nudgeClearOfBorders(true, allMaxY + 18, allMinX - 56, allMaxX + 56, existingFrameSegs, 1, allMaxY + 10, allMaxY + 42);
  const bRing2 = nudgeClearOfBorders(true, bRing1 + 16, allMinX - 56, allMaxX + 56, existingFrameSegs, 1, bRing1 + 10, bRing1 + 44);
  rawXs.push(lRing2, lRing1, rRing1, rRing2);
  rawYs.push(tRing2, tRing1, bRing1, bRing2);

  const baseXs = dedupeSortedCoords(rawXs, 1.0);
  const baseYs = dedupeSortedCoords(rawYs, 1.0);
  // Add mid-gap split points so corridors can route cleanly with comfortable thickness
  const withMids = arrCoords => {
    const extra = [...arrCoords];
    for (let i = 0; i < arrCoords.length - 1; i++) {
      const span = arrCoords[i + 1] - arrCoords[i];
      if (span >= 24) {
        extra.push(arrCoords[i] + 10, arrCoords[i + 1] - 10);
      } else if (span >= 12) {
        extra.push((arrCoords[i] + arrCoords[i + 1]) / 2);
      }
    }
    return dedupeSortedCoords(extra, 1.0);
  };
  const xs = withMids(baseXs);
  const ys = withMids(baseYs);
  const W = xs.length - 1;
  const H = ys.length - 1;
  if (W < 1 || H < 1) return null;

  // 0 = FREE, 1 = SELECTED, 2 = FORBIDDEN
  const grid = Array.from({ length: H }, () => new Uint8Array(W));
  const ptInRect = (px, py, r) => px > r.x + 1e-3 && px < r.x + r.w - 1e-3 && py > r.y + 1e-3 && py < r.y + r.h - 1e-3;

  for (let iy = 0; iy < H; iy++) {
    const cy = (ys[iy] + ys[iy + 1]) / 2;
    for (let ix = 0; ix < W; ix++) {
      const cx = (xs[ix] + xs[ix + 1]) / 2;
      const inRawMember = memberBoxes.some(mb => ptInRect(cx, cy, { x: mb.x - 3, y: mb.y - 3, w: mb.w + 6, h: mb.h + 6 }));
      if (inRawMember) {
        grid[iy][ix] = 1;
        continue;
      }
      // Guarantee outer safety ring (`ix === 0 || ix === W - 1 || iy === 0 || iy === H - 1`) is NEVER blocked
      const isOuterSafetyRing = ix === 0 || ix === W - 1 || iy === 0 || iy === H - 1;
      if (!isOuterSafetyRing && expandedForeign.some(fb => ptInRect(cx, cy, fb))) {
        grid[iy][ix] = 2;
        continue;
      }
      if (paddedMembers.some(pm => ptInRect(cx, cy, pm))) {
        grid[iy][ix] = 1;
      }
    }
  }

  // Ensure every memberBox has at least one SELECTED cell covering its center
  for (const mb of memberBoxes) {
    const mcx = mb.x + mb.w / 2;
    const mcy = mb.y + mb.h / 2;
    const ix = xs.findIndex((_, idx) => idx < W && mcx >= xs[idx] - 1e-3 && mcx <= xs[idx + 1] + 1e-3);
    const iy = ys.findIndex((_, idx) => idx < H && mcy >= ys[idx] - 1e-3 && mcy <= ys[idx + 1] + 1e-3);
    if (ix >= 0 && iy >= 0) grid[iy][ix] = 1;
  }

  // Connect disconnected SELECTED components via shortest low-bend, border-clash-avoidant rectilinear corridor
  const getComponents = () => {
    const vis = Array.from({ length: H }, () => new Uint8Array(W));
    const comps = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (grid[y][x] !== 1 || vis[y][x]) continue;
        const comp = [];
        const q = [[x, y]];
        vis[y][x] = 1;
        for (let head = 0; head < q.length; head++) {
          const [cx, cy] = q[head];
          comp.push([cx, cy]);
          for (const [dx, dy] of dirs) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx >= 0 && nx < W && ny >= 0 && ny < H && !vis[ny][nx] && grid[ny][nx] === 1) {
              vis[ny][nx] = 1;
              q.push([nx, ny]);
            }
          }
        }
        comps.push(comp);
      }
    }
    return comps;
  };

  const bridgeComponents = () => {
    let comps = getComponents();
    let guard = 0;
    while (comps.length > 1 && guard++ < 64) {
      const srcSet = new Set(comps[0].map(([x, y]) => y * W + x));
      const tgtSet = new Set();
      for (let ci = 1; ci < comps.length; ci++) {
        for (const [x, y] of comps[ci]) tgtSet.add(y * W + x);
      }

      const INF = 1e12;
      const dist = new Float64Array(W * H * 4).fill(INF);
      const prev = new Int32Array(W * H * 4).fill(-1);
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      const heap = [];
      const push = (cost, state) => {
        heap.push([cost, state]);
        let i = heap.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (heap[p][0] <= heap[i][0]) break;
          [heap[p], heap[i]] = [heap[i], heap[p]];
          i = p;
        }
      };
      const pop = () => {
        const top = heap[0];
        const last = heap.pop();
        if (heap.length > 0) {
          heap[0] = last;
          let i = 0;
          while (true) {
            const l = i * 2 + 1;
            const r = l + 1;
            let s = i;
            if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
            if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
            if (s === i) break;
            [heap[i], heap[s]] = [heap[s], heap[i]];
            i = s;
          }
        }
        return top;
      };

      for (const [sx, sy] of comps[0]) {
        for (let d = 0; d < 4; d++) {
          const st = (sy * W + sx) * 4 + d;
          dist[st] = 0;
          push(0, st);
        }
      }

      let hitState = -1;
      while (heap.length > 0) {
        const [c, st] = pop();
        if (c > dist[st]) continue;
        const cell = st >> 2;
        const dPrev = st & 3;
        if (tgtSet.has(cell)) {
          hitState = st;
          break;
        }
        const cx = cell % W;
        const cy = (cell / W) | 0;
        for (let d = 0; d < 4; d++) {
          const nx = cx + dirs[d][0];
          const ny = cy + dirs[d][1];
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          if (grid[ny][nx] >= 2) continue;
          const nCell = ny * W + nx;
          const stepLen = d < 2 ? (xs[nx + 1] - xs[nx]) : (ys[ny + 1] - ys[ny]);
          const bend = (!srcSet.has(cell) && d !== dPrev) ? 35 : 0;
          const thinPen = (d < 2 ? (ys[ny + 1] - ys[ny]) : (xs[nx + 1] - xs[nx])) < 10 ? 25 : 0;
          let clashPen = 0;
          if (d < 2) {
            if (
              edgeClashesWithSegments(true, ys[ny], xs[nx] - 8, xs[nx + 1] + 8, existingFrameSegs, 5, 4) ||
              edgeClashesWithSegments(true, ys[ny + 1], xs[nx] - 8, xs[nx + 1] + 8, existingFrameSegs, 5, 4)
            ) {
              clashPen = 160;
            }
          } else if (
            edgeClashesWithSegments(false, xs[nx], ys[ny] - 8, ys[ny + 1] + 8, existingFrameSegs, 5, 4) ||
            edgeClashesWithSegments(false, xs[nx + 1], ys[ny] - 8, ys[ny + 1] + 8, existingFrameSegs, 5, 4)
          ) {
            clashPen = 160;
          }
          const nc = c + (grid[ny][nx] === 1 ? 0.1 : stepLen + bend + thinPen + clashPen);
          const nSt = nCell * 4 + d;
          if (nc < dist[nSt]) {
            dist[nSt] = nc;
            prev[nSt] = st;
            push(nc, nSt);
          }
        }
      }

      if (hitState < 0) break;
      let cur = hitState;
      while (cur >= 0) {
        const cell = cur >> 2;
        const d = cur & 3;
        const cx = cell % W;
        const cy = (cell / W) | 0;
        grid[cy][cx] = 1;
        // Ensure corridor is at least ~12px thick if adjacent cell is FREE
        if (d < 2 && (ys[cy + 1] - ys[cy]) < 12) {
          if (cy + 1 < H && grid[cy + 1][cx] === 0) grid[cy + 1][cx] = 1;
          else if (cy - 1 >= 0 && grid[cy - 1][cx] === 0) grid[cy - 1][cx] = 1;
        } else if (d >= 2 && (xs[cx + 1] - xs[cx]) < 12) {
          if (cx + 1 < W && grid[cy][cx + 1] === 0) grid[cy][cx + 1] = 1;
          else if (cx - 1 >= 0 && grid[cy][cx - 1] === 0) grid[cy][cx - 1] = 1;
        }
        cur = prev[cur];
      }
      comps = getComponents();
    }
  };

  bridgeComponents();

  // Lock 1-cell escape channels (`grid = 3`) from every `FORBIDDEN` (`grid === 2`) foreign cluster
  // to the outer perimeter so subsequent span closure / hole fill can NEVER close a donut ring around a foreign node!
  const markForeignEscapeChannels = () => {
    const vis2 = Array.from({ length: H }, () => new Uint8Array(W));
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let sy = 0; sy < H; sy++) {
      for (let sx = 0; sx < W; sx++) {
        if (grid[sy][sx] !== 2 || vis2[sy][sx]) continue;
        const cluster = [];
        const cq = [[sx, sy]];
        vis2[sy][sx] = 1;
        let touchesBorder = false;
        for (let h = 0; h < cq.length; h++) {
          const [cx, cy] = cq[h];
          cluster.push([cx, cy]);
          if (cx === 0 || cx === W - 1 || cy === 0 || cy === H - 1) touchesBorder = true;
          for (const [dx, dy] of dirs) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx >= 0 && nx < W && ny >= 0 && ny < H && !vis2[ny][nx] && grid[ny][nx] >= 2) {
              vis2[ny][nx] = 1;
              cq.push([nx, ny]);
            }
          }
        }
        if (touchesBorder) continue;

        const distE = Array.from({ length: H }, () => new Int32Array(W).fill(1e9));
        const prevE = Array.from({ length: H }, () => new Int32Array(W).fill(-1));
        const bq = [];
        for (const [cx, cy] of cluster) {
          distE[cy][cx] = 0;
          bq.push([cx, cy]);
        }
        let goal = null;
        for (let h = 0; h < bq.length; h++) {
          const [cx, cy] = bq[h];
          if (cx === 0 || cx === W - 1 || cy === 0 || cy === H - 1) {
            goal = [cx, cy];
            break;
          }
          for (const [dx, dy] of dirs) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            if (grid[ny][nx] === 1) continue;
            const nd = distE[cy][cx] + 1;
            if (nd < distE[ny][nx]) {
              distE[ny][nx] = nd;
              prevE[ny][nx] = cy * W + cx;
              bq.push([nx, ny]);
            }
          }
        }

        // Fallback if `paddedMembers` completely ringed this foreign cluster: carve 1-cell slit avoiding raw `memberBoxes`
        if (!goal) {
          const inRaw = (ix, iy) => {
            const mcx = (xs[ix] + xs[ix + 1]) / 2;
            const mcy = (ys[iy] + ys[iy + 1]) / 2;
            return memberBoxes.some(mb => ptInRect(mcx, mcy, { x: mb.x - 3, y: mb.y - 3, w: mb.w + 6, h: mb.h + 6 }));
          };
          const dq = [];
          for (const [cx, cy] of cluster) {
            distE[cy][cx] = 0;
            dq.push([0, cx, cy]);
          }
          while (dq.length > 0) {
            dq.sort((a, b) => a[0] - b[0]);
            const [dCur, cx, cy] = dq.shift();
            if (dCur > distE[cy][cx]) continue;
            if (cx === 0 || cx === W - 1 || cy === 0 || cy === H - 1) {
              goal = [cx, cy];
              break;
            }
            for (const [dx, dy] of dirs) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
              if (inRaw(nx, ny)) continue;
              const stepCost = grid[ny][nx] === 1 ? 100 : 1;
              const nd = dCur + stepCost;
              if (nd < distE[ny][nx]) {
                distE[ny][nx] = nd;
                prevE[ny][nx] = cy * W + cx;
                dq.push([nd, nx, ny]);
              }
            }
          }
        }

        if (goal) {
          let [gx, gy] = goal;
          let safety = 0;
          while (gx >= 0 && gy >= 0 && safety++ < W * H) {
            if (grid[gy][gx] !== 2) grid[gy][gx] = 3;
            const p = prevE[gy][gx];
            if (p < 0) break;
            gx = p % W;
            gy = (p / W) | 0;
          }
        }
      }
    }
  };

  markForeignEscapeChannels();
  if (getComponents().length > 1) {
    bridgeComponents();
    markForeignEscapeChannels();
  }

  // Orthogonal convex span closure modulo FORBIDDEN / ESCAPE cells (`grid >= 2`)
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < H; y++) {
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y][x] >= 2) {
          first = -1;
        } else if (grid[y][x] === 1) {
          if (first >= 0) {
            for (let k = first + 1; k < x; k++) grid[y][k] = 1;
          }
          first = x;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y][x] >= 2) {
          first = -1;
        } else if (grid[y][x] === 1) {
          if (first >= 0) {
            for (let k = first + 1; k < y; k++) grid[k][x] = 1;
          }
          first = y;
        }
      }
    }
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W - 1; x++) {
        const vals = [grid[y][x], grid[y][x + 1], grid[y + 1][x], grid[y + 1][x + 1]];
        if (vals.some(v => v >= 2)) continue;
        const ones = vals.filter(v => v === 1).length;
        if (ones === 3) {
          const zx = vals[0] === 0 || vals[2] === 0 ? x : x + 1;
          const zy = vals[0] === 0 || vals[1] === 0 ? y : y + 1;
          const cw = xs[zx + 1] - xs[zx];
          const ch = ys[zy + 1] - ys[zy];
          if (Math.min(cw, ch) <= 44) {
            grid[zy][zx] = 1;
          }
        }
      }
    }
  }

  // Fill any enclosed interior holes unreachable from outside
  const outside = Array.from({ length: H }, () => new Uint8Array(W));
  const oq = [];
  for (let x = 0; x < W; x++) {
    if (grid[0][x] !== 1) { outside[0][x] = 1; oq.push([x, 0]); }
    if (grid[H - 1][x] !== 1) { outside[H - 1][x] = 1; oq.push([x, H - 1]); }
  }
  for (let y = 0; y < H; y++) {
    if (grid[y][0] !== 1 && !outside[y][0]) { outside[y][0] = 1; oq.push([0, y]); }
    if (grid[y][W - 1] !== 1 && !outside[y][W - 1]) { outside[y][W - 1] = 1; oq.push([W - 1, y]); }
  }
  for (let head = 0; head < oq.length; head++) {
    const [cx, cy] = oq[head];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx >= 0 && nx < W && ny >= 0 && ny < H && !outside[ny][nx] && grid[ny][nx] !== 1) {
        outside[ny][nx] = 1;
        oq.push([nx, ny]);
      }
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!outside[y][x] && grid[y][x] === 0) grid[y][x] = 1;
    }
  }

  // Heal any 2x2 diagonal checkerboard saddle pinches via FREE cells and ensure 100% 4-connectedness
  for (let pass = 0; pass < 3; pass++) {
    let healed = false;
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W - 1; x++) {
        const a = grid[y][x] === 1;
        const b = grid[y][x + 1] === 1;
        const c = grid[y + 1][x] === 1;
        const d = grid[y + 1][x + 1] === 1;
        if (a && d && !b && !c) {
          if (grid[y][x + 1] === 0) { grid[y][x + 1] = 1; healed = true; }
          else if (grid[y + 1][x] === 0) { grid[y + 1][x] = 1; healed = true; }
        } else if (!a && !d && b && c) {
          if (grid[y][x] === 0) { grid[y][x] = 1; healed = true; }
          else if (grid[y + 1][x + 1] === 0) { grid[y + 1][x + 1] = 1; healed = true; }
        }
      }
    }
    if (!healed) break;
  }
  bridgeComponents();

  // Extract directed boundary edges on integer grid vertex indices (0..W, 0..H)
  const outEdges = new Map();
  const addEdge = (x0, y0, x1, y1, dir) => {
    const key = `${x0},${y0}`;
    if (!outEdges.has(key)) outEdges.set(key, []);
    outEdges.get(key).push({ x0, y0, x1, y1, dir, used: false });
  };
  const isSel = (x, y) => x >= 0 && x < W && y >= 0 && y < H && grid[y][x] === 1;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!isSel(x, y)) continue;
      if (!isSel(x, y - 1)) addEdge(x, y, x + 1, y, 0);         // E
      if (!isSel(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1, 1); // S
      if (!isSel(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1, 2); // W
      if (!isSel(x - 1, y)) addEdge(x, y + 1, x, y, 3);         // N
    }
  }

  let bestLoop = null;
  let bestPerim = -1;
  for (const list of outEdges.values()) {
    for (const startEdge of list) {
      if (startEdge.used) continue;
      const loop = [];
      let cur = startEdge;
      let perim = 0;
      let steps = 0;
      while (cur && !cur.used && steps++ < (W * H * 4 + 8)) {
        cur.used = true;
        loop.push([xs[cur.x0], ys[cur.y0]]);
        perim += Math.hypot(xs[cur.x1] - xs[cur.x0], ys[cur.y1] - ys[cur.y0]);
        if (cur.x1 === startEdge.x0 && cur.y1 === startEdge.y0) break;
        const nextList = outEdges.get(`${cur.x1},${cur.y1}`) || [];
        const order = [(cur.dir + 3) % 4, cur.dir, (cur.dir + 1) % 4, (cur.dir + 2) % 4];
        let picked = null;
        for (const wd of order) {
          picked = nextList.find(e => !e.used && e.dir === wd);
          if (picked) break;
        }
        cur = picked || null;
      }
      if (loop.length >= 4 && perim > bestPerim) {
        bestPerim = perim;
        bestLoop = loop;
      }
    }
  }

  if (!bestLoop) return null;

  // Collapse tiny (< 42px) staircase micro-jogs along the rectilinear boundary whenever straightening
  // stays strictly clear of `expandedForeign` and still encloses all `memberBoxes`
  const simplifyLoop = rawPts => {
    let pts = rawPts.map(p => [p[0], p[1]]);
    const cleanCollinear = list => {
      const dedup = [];
      for (const p of list) {
        if (!dedup.length || Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 0.4) {
          dedup.push(p);
        }
      }
      if (dedup.length > 1 && Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) <= 0.4) {
        dedup.pop();
      }
      const m = dedup.length;
      if (m < 4) return dedup;
      const out = [];
      for (let i = 0; i < m; i++) {
        const prev = dedup[(i - 1 + m) % m];
        const cur = dedup[i];
        const next = dedup[(i + 1) % m];
        const sameH = Math.abs(cur[1] - prev[1]) <= 0.5 && Math.abs(next[1] - cur[1]) <= 0.5;
        const sameV = Math.abs(cur[0] - prev[0]) <= 0.5 && Math.abs(next[0] - cur[0]) <= 0.5;
        if (!sameH && !sameV) out.push(cur);
      }
      return out;
    };

    const rectHitsForeign = r => expandedForeign.some(fb => boxesOverlap(r, fb, -0.5));
    const loopValidForMembersAndForeign = poly => (
      memberBoxes.every(mb => pointInPolygon(mb.x + mb.w / 2, mb.y + mb.h / 2, poly)) &&
      !foreignBoxes.some(fb => pointInPolygon(fb.x + fb.w / 2, fb.y + fb.h / 2, poly))
    );

    pts = cleanCollinear(pts);
    for (let pass = 0; pass < 6 && pts.length >= 6; pass++) {
      let changed = false;
      for (let i = 0; i < pts.length; i++) {
        const n = pts.length;
        if (n < 6) break;
        const p0 = pts[(i - 1 + n) % n];
        const p1 = pts[i];
        const p2 = pts[(i + 1) % n];
        const p3 = pts[(i + 2) % n];
        const jogLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        if (jogLen > 42) continue;

        const isVertJog = Math.abs(p1[0] - p2[0]) <= 0.5 && Math.abs(p0[1] - p1[1]) <= 0.5 && Math.abs(p2[1] - p3[1]) <= 0.5;
        const isHorizJog = Math.abs(p1[1] - p2[1]) <= 0.5 && Math.abs(p0[0] - p1[0]) <= 0.5 && Math.abs(p2[0] - p3[0]) <= 0.5;
        if (isVertJog) {
          const trySlideA = () => {
            const origY0 = p0[1];
            const origY1 = p1[1];
            const targetY = p2[1];
            const sweep = { x: Math.min(p0[0], p1[0]), y: Math.min(p1[1], targetY), w: Math.abs(p1[0] - p0[0]), h: Math.abs(targetY - p1[1]) };
            const cutsMember = memberBoxes.some(mb => boxesOverlap(sweep, { x: mb.x - 5, y: mb.y - 5, w: mb.w + 10, h: mb.h + 10 }, 0));
            if (cutsMember || rectHitsForeign(sweep) || edgeClashesWithSegments(true, targetY, sweep.x, sweep.x + sweep.w, existingFrameSegs)) return false;
            p0[1] = targetY;
            p1[1] = targetY;
            if (!loopValidForMembersAndForeign(pts)) { p0[1] = origY0; p1[1] = origY1; return false; }
            return true;
          };
          const trySlideB = () => {
            const origY2 = p2[1];
            const origY3 = p3[1];
            const targetY = p1[1];
            const sweep = { x: Math.min(p2[0], p3[0]), y: Math.min(p2[1], targetY), w: Math.abs(p3[0] - p2[0]), h: Math.abs(targetY - p2[1]) };
            const cutsMember = memberBoxes.some(mb => boxesOverlap(sweep, { x: mb.x - 5, y: mb.y - 5, w: mb.w + 10, h: mb.h + 10 }, 0));
            if (cutsMember || rectHitsForeign(sweep) || edgeClashesWithSegments(true, targetY, sweep.x, sweep.x + sweep.w, existingFrameSegs)) return false;
            p2[1] = targetY;
            p3[1] = targetY;
            if (!loopValidForMembersAndForeign(pts)) { p2[1] = origY2; p3[1] = origY3; return false; }
            return true;
          };
          if (trySlideA() || trySlideB()) {
            pts = cleanCollinear(pts);
            changed = true;
            break;
          }
        } else if (isHorizJog) {
          const trySlideA = () => {
            const origX0 = p0[0];
            const origX1 = p1[0];
            const targetX = p2[0];
            const sweep = { x: Math.min(p1[0], targetX), y: Math.min(p0[1], p1[1]), w: Math.abs(targetX - p1[0]), h: Math.abs(p1[1] - p0[1]) };
            const cutsMember = memberBoxes.some(mb => boxesOverlap(sweep, { x: mb.x - 5, y: mb.y - 5, w: mb.w + 10, h: mb.h + 10 }, 0));
            if (cutsMember || rectHitsForeign(sweep) || edgeClashesWithSegments(false, targetX, sweep.y, sweep.y + sweep.h, existingFrameSegs)) return false;
            p0[0] = targetX;
            p1[0] = targetX;
            if (!loopValidForMembersAndForeign(pts)) { p0[0] = origX0; p1[0] = origX1; return false; }
            return true;
          };
          const trySlideB = () => {
            const origX2 = p2[0];
            const origX3 = p3[0];
            const targetX = p1[0];
            const sweep = { x: Math.min(p2[0], targetX), y: Math.min(p2[1], p3[1]), w: Math.abs(targetX - p2[0]), h: Math.abs(p3[1] - p2[1]) };
            const cutsMember = memberBoxes.some(mb => boxesOverlap(sweep, { x: mb.x - 5, y: mb.y - 5, w: mb.w + 10, h: mb.h + 10 }, 0));
            if (cutsMember || rectHitsForeign(sweep) || edgeClashesWithSegments(false, targetX, sweep.y, sweep.y + sweep.h, existingFrameSegs)) return false;
            p2[0] = targetX;
            p3[0] = targetX;
            if (!loopValidForMembersAndForeign(pts)) { p2[0] = origX2; p3[0] = origX3; return false; }
            return true;
          };
          if (trySlideA() || trySlideB()) {
            pts = cleanCollinear(pts);
            changed = true;
            break;
          }
        }
      }
      if (!changed) break;
    }
    return pts;
  };

  bestLoop = simplifyLoop(bestLoop);

  // De-clash any remaining parallel contour segments against `existingFrameSegs` (handles 4+ intersecting overlays A∩B∩C∩D!)
  if (existingFrameSegs.length > 0 && bestLoop.length >= 4) {
    const nudgeSteps = [5, -5, 8, -8, 11, -11, 15, -15, 20, -20, 26, -26, 32, -32, 38, -38, 46, -46];
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      const n = bestLoop.length;
      for (let i = 0; i < n; i++) {
        const p0 = bestLoop[(i - 1 + n) % n];
        const p1 = bestLoop[i];
        const p2 = bestLoop[(i + 1) % n];
        const p3 = bestLoop[(i + 2) % n];
        if (Math.abs(p1[1] - p2[1]) <= 0.5) {
          const x0 = Math.min(p1[0], p2[0]);
          const x1 = Math.max(p1[0], p2[0]);
          if (x1 - x0 > 12 && edgeClashesWithSegments(true, p1[1], x0, x1, existingFrameSegs, 5.5, 14)) {
            for (const d of nudgeSteps) {
              const targetY = round1(p1[1] + d);
              if (Math.sign(targetY - p0[1]) !== Math.sign(p1[1] - p0[1]) || Math.abs(targetY - p0[1]) < 7) continue;
              if (Math.sign(p3[1] - targetY) !== Math.sign(p3[1] - p2[1]) || Math.abs(p3[1] - targetY) < 7) continue;
              const sweep = { x: x0, y: Math.min(p1[1], targetY), w: x1 - x0, h: Math.abs(d) };
              if (foreignBoxes.some(fb => boxesOverlap(sweep, { x: fb.x - 3, y: fb.y - 3, w: fb.w + 6, h: fb.h + 6 }, 0))) continue;
              if (memberBoxes.some(mb => boxesOverlap(sweep, { x: mb.x - 3, y: mb.y - 3, w: mb.w + 6, h: mb.h + 6 }, 0))) continue;
              let selfHit = false;
              for (let k = 0; k < n; k++) {
                if (k === i || k === (i - 1 + n) % n || k === (i + 1) % n) continue;
                const qa = bestLoop[k];
                const qb = bestLoop[(k + 1) % n];
                if (Math.abs(qa[1] - qb[1]) <= 0.5) {
                  const qx0 = Math.min(qa[0], qb[0]);
                  const qx1 = Math.max(qa[0], qb[0]);
                  if (Math.min(x1, qx1) - Math.max(x0, qx0) > 2 && Math.abs(targetY - qa[1]) < 7) {
                    selfHit = true;
                    break;
                  }
                }
              }
              if (selfHit || edgeClashesWithSegments(true, targetY, x0, x1, existingFrameSegs, 5.5, 14)) continue;
              p1[1] = targetY;
              p2[1] = targetY;
              moved = true;
              break;
            }
          }
        } else if (Math.abs(p1[0] - p2[0]) <= 0.5) {
          const y0 = Math.min(p1[1], p2[1]);
          const y1 = Math.max(p1[1], p2[1]);
          if (y1 - y0 > 12 && edgeClashesWithSegments(false, p1[0], y0, y1, existingFrameSegs, 5.5, 14)) {
            for (const d of nudgeSteps) {
              const targetX = round1(p1[0] + d);
              if (Math.sign(targetX - p0[0]) !== Math.sign(p1[0] - p0[0]) || Math.abs(targetX - p0[0]) < 7) continue;
              if (Math.sign(p3[0] - targetX) !== Math.sign(p3[0] - p2[0]) || Math.abs(p3[0] - targetX) < 7) continue;
              const sweep = { x: Math.min(p1[0], targetX), y: y0, w: Math.abs(d), h: y1 - y0 };
              if (foreignBoxes.some(fb => boxesOverlap(sweep, { x: fb.x - 3, y: fb.y - 3, w: fb.w + 6, h: fb.h + 6 }, 0))) continue;
              if (memberBoxes.some(mb => boxesOverlap(sweep, { x: mb.x - 3, y: mb.y - 3, w: mb.w + 6, h: mb.h + 6 }, 0))) continue;
              let selfHit = false;
              for (let k = 0; k < n; k++) {
                if (k === i || k === (i - 1 + n) % n || k === (i + 1) % n) continue;
                const qa = bestLoop[k];
                const qb = bestLoop[(k + 1) % n];
                if (Math.abs(qa[0] - qb[0]) <= 0.5) {
                  const qy0 = Math.min(qa[1], qb[1]);
                  const qy1 = Math.max(qa[1], qb[1]);
                  if (Math.min(y1, qy1) - Math.max(y0, qy0) > 2 && Math.abs(targetX - qa[0]) < 7) {
                    selfHit = true;
                    break;
                  }
                }
              }
              if (selfHit || edgeClashesWithSegments(false, targetX, y0, y1, existingFrameSegs, 5.5, 14)) continue;
              p1[0] = targetX;
              p2[0] = targetX;
              moved = true;
              break;
            }
          }
        }
      }
      if (!moved) break;
    }
  }

  return bestLoop;
}

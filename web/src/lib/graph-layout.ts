// 그래프 배치 계산 — 순수 함수. React를 쓰지 않는다(지시 234).
export type LayoutMode = 'force' | 'radial';

export const LAYOUT_MARGIN = 40;
export const FORCE_ITERATIONS = 200;
export const FORCE_SPREAD = 0.75;
export const CENTER_STRENGTH = 0.02;
export const FORCE_SEPARATION = 0.6;
export const FORCE_SEPARATION_ROUNDS = 50;
export const MIN_DISTANCE = 0.001;
export const RADIAL_MAX_PER_RING = 12;

export function layoutGraph(
  nodeIds: string[],
  edges: Array<{ source: string; target: string }>,
  width: number,
  height: number,
  mode: LayoutMode,
): Record<string, { x: number; y: number }> {
  const cx = width / 2;
  const cy = height / 2;
  if (nodeIds.length === 0) return {};
  if (nodeIds.length === 1) return { [nodeIds[0]]: { x: cx, y: cy } };
  const validEdges = edges.filter(
    (e) => e.source !== e.target && nodeIds.includes(e.source) && nodeIds.includes(e.target),
  );
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  if (mode === 'radial') {
    const degree = new Map<string, number>();
    for (const id of nodeIds) degree.set(id, 0);
    for (const e of validEdges) {
      degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
      degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
    }
    let centerId = nodeIds[0];
    let best = -1;
    for (const id of nodeIds) {
      const d = degree.get(id) ?? 0;
      if (d > best) { best = d; centerId = id; }
    }
    const rest = nodeIds.filter((id) => id !== centerId);
    const maxRadius = Math.min(width, height) / 2 - LAYOUT_MARGIN;
    const ringCount = Math.ceil(rest.length / RADIAL_MAX_PER_RING);
    const spacing = ringCount > 0 ? maxRadius / ringCount : 0;
    const out: Record<string, { x: number; y: number }> = { [centerId]: { x: cx, y: cy } };
    rest.forEach((id, i) => {
      const ring = Math.floor(i / RADIAL_MAX_PER_RING);
      const inRing = i % RADIAL_MAX_PER_RING;
      const countInRing = Math.min(RADIAL_MAX_PER_RING, rest.length - ring * RADIAL_MAX_PER_RING);
      const angle = (inRing / countInRing) * Math.PI * 2;
      const r = (ring + 1) * spacing;
      out[id] = {
        x: clamp(cx + r * Math.cos(angle), LAYOUT_MARGIN, width - LAYOUT_MARGIN),
        y: clamp(cy + r * Math.sin(angle), LAYOUT_MARGIN, height - LAYOUT_MARGIN),
      };
    });
    return out;
  }

  // force: Fruchterman–Reingold 식(k²/d 밀기, d²/k 당기기), 이동량 먼저 전부 계산 후 한꺼번에 이동
  const n = nodeIds.length;
  const area = (width - 2 * LAYOUT_MARGIN) * (height - 2 * LAYOUT_MARGIN);
  const k = FORCE_SPREAD * Math.sqrt(area / n);
  const initRadius = Math.min(width, height) / 2 - LAYOUT_MARGIN;
  const pos: Record<string, { x: number; y: number }> = {};
  nodeIds.forEach((id, i) => {
    const angle = (i / n) * Math.PI * 2;
    pos[id] = { x: cx + initRadius * Math.cos(angle), y: cy + initRadius * Math.sin(angle) };
  });
  const edgeSet = new Set<string>();
  for (const e of validEdges) edgeSet.add(e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`);
  for (let iter = 0; iter < FORCE_ITERATIONS; iter++) {
    // 온도: 처음 min(width,height)/8에서 고르게 줄여 마지막에 1
    const t = (Math.min(width, height) / 8) + (1 - Math.min(width, height) / 8) * (iter / (FORCE_ITERATIONS - 1));
    const disp: Record<string, { x: number; y: number }> = {};
    for (const id of nodeIds) disp[id] = { x: 0, y: 0 };
    for (let i = 0; i < nodeIds.length; i++) {
      for (let j = i + 1; j < nodeIds.length; j++) {
        const a = nodeIds[i]; const b = nodeIds[j];
        let dx = pos[a].x - pos[b].x; let dy = pos[a].y - pos[b].y;
        let d = Math.hypot(dx, dy);
        if (d < MIN_DISTANCE) { const ang = (((i * 31 + j * 17) % 360) * Math.PI) / 180; dx = Math.cos(ang) * MIN_DISTANCE; dy = Math.sin(ang) * MIN_DISTANCE; d = MIN_DISTANCE; }
        const ux = dx / d; const uy = dy / d;
        const repulse = (k * k) / d;
        disp[a].x += ux * repulse; disp[a].y += uy * repulse;
        disp[b].x -= ux * repulse; disp[b].y -= uy * repulse;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (edgeSet.has(key)) {
          const attract = (d * d) / k;
          disp[a].x -= ux * attract; disp[a].y -= uy * attract;
          disp[b].x += ux * attract; disp[b].y += uy * attract;
        }
      }
      disp[nodeIds[i]].x += (cx - pos[nodeIds[i]].x) * CENTER_STRENGTH * k;
      disp[nodeIds[i]].y += (cy - pos[nodeIds[i]].y) * CENTER_STRENGTH * k;
    }
    for (const id of nodeIds) {
      const len = Math.hypot(disp[id].x, disp[id].y);
      if (len > t && len > 0) { disp[id].x = (disp[id].x / len) * t; disp[id].y = (disp[id].y / len) * t; }
      pos[id] = {
        x: clamp(pos[id].x + disp[id].x, LAYOUT_MARGIN, width - LAYOUT_MARGIN),
        y: clamp(pos[id].y + disp[id].y, LAYOUT_MARGIN, height - LAYOUT_MARGIN),
      };
    }
  }
  const minSep = FORCE_SEPARATION * k;
  for (let round = 0; round < FORCE_SEPARATION_ROUNDS; round++) {
    let moved = false;
    for (let i = 0; i < nodeIds.length; i++) {
      for (let j = i + 1; j < nodeIds.length; j++) {
        let dx = pos[nodeIds[i]].x - pos[nodeIds[j]].x;
        let dy = pos[nodeIds[i]].y - pos[nodeIds[j]].y;
        let d = Math.hypot(dx, dy);
        if (d < MIN_DISTANCE) { const ang = (((i * 31 + j * 17) % 360) * Math.PI) / 180; dx = Math.cos(ang) * MIN_DISTANCE; dy = Math.sin(ang) * MIN_DISTANCE; d = MIN_DISTANCE; }
        if (d < minSep) {
          const push = (minSep - d) / 2;
          const ux = dx / d; const uy = dy / d;
          pos[nodeIds[i]].x += ux * push; pos[nodeIds[i]].y += uy * push;
          pos[nodeIds[j]].x -= ux * push; pos[nodeIds[j]].y -= uy * push;
          moved = true;
        }
      }
    }
    for (const id of nodeIds) {
      pos[id] = { x: clamp(pos[id].x, LAYOUT_MARGIN, width - LAYOUT_MARGIN), y: clamp(pos[id].y, LAYOUT_MARGIN, height - LAYOUT_MARGIN) };
    }
    if (!moved) break;
  }
  return pos;
}

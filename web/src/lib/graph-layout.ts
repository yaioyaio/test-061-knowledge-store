// 그래프 배치 계산 — 순수 함수. React를 쓰지 않는다(지시 234).
export type LayoutMode = 'force' | 'radial';

export const LAYOUT_MARGIN = 40;
export const FORCE_ITERATIONS = 150;
export const REPULSION_STRENGTH = 120;
export const ATTRACTION_STRENGTH = 0.02;
export const CENTER_STRENGTH = 0.01;
export const MAX_STEP = 10;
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

  // force: 초기 원 위에 놓고 150회 반복
  const pos: Record<string, { x: number; y: number }> = {};
  const initRadius = Math.min(width, height) / 2 - LAYOUT_MARGIN;
  nodeIds.forEach((id, i) => {
    const angle = (i / nodeIds.length) * Math.PI * 2;
    pos[id] = { x: cx + initRadius * Math.cos(angle), y: cy + initRadius * Math.sin(angle) };
  });
  for (let iter = 0; iter < FORCE_ITERATIONS; iter++) {
    const maxStep = MAX_STEP * (1 - iter / FORCE_ITERATIONS) + MAX_STEP * 0.1;
    for (const id of nodeIds) {
      let dx = 0; let dy = 0;
      for (const other of nodeIds) {
        if (other === id) continue;
        const p = pos[id]; const q = pos[other];
        let ddx = p.x - q.x; let ddy = p.y - q.y;
        let dist = Math.hypot(ddx, ddy);
        if (dist < MIN_DISTANCE) { ddx = MIN_DISTANCE; ddy = 0; dist = MIN_DISTANCE; }
        const repulse = REPULSION_STRENGTH / (dist * dist);
        dx += (ddx / dist) * repulse;
        dy += (ddy / dist) * repulse;
      }
      for (const e of validEdges) {
        if (e.source === id || e.target === id) {
          const otherId = e.source === id ? e.target : e.source;
          dx += (pos[otherId].x - pos[id].x) * ATTRACTION_STRENGTH;
          dy += (pos[otherId].y - pos[id].y) * ATTRACTION_STRENGTH;
        }
      }
      dx += (cx - pos[id].x) * CENTER_STRENGTH;
      dy += (cy - pos[id].y) * CENTER_STRENGTH;
      const stepLen = Math.hypot(dx, dy);
      if (stepLen > maxStep && stepLen > 0) { dx = (dx / stepLen) * maxStep; dy = (dy / stepLen) * maxStep; }
      pos[id] = {
        x: clamp(pos[id].x + dx, LAYOUT_MARGIN, width - LAYOUT_MARGIN),
        y: clamp(pos[id].y + dy, LAYOUT_MARGIN, height - LAYOUT_MARGIN),
      };
    }
  }
  return pos;
}

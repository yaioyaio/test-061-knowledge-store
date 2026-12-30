export function splitNodeLabel(label: string, radius: number): { lines: string[]; fontSize: number } {
  // 지시 356 화면 08 항목 1: 작은 노드도 두 줄 나누기를 탄다 (목업 — 반지름 약
  // 15 에도 4자×2줄). 글자 크기는 목업에 맞춰 4단계로 나눈다.
  const fontSize = radius >= 26 ? 10 : radius >= 20 ? 9 : radius >= 17 ? 8 : 7;
  const perLine = Math.max(2, Math.floor((2 * radius - 2) / fontSize));
  if (label.length <= perLine) return { lines: [label], fontSize };
  const head = label.slice(0, perLine);
  let lastSpace = -1;
  for (let i = 0; i <= perLine && i < label.length; i++) {
    if (label[i] === ' ') lastSpace = i;
  }
  let first: string;
  let rest: string;
  if (lastSpace > 0) {
    first = label.slice(0, lastSpace);
    rest = label.slice(lastSpace + 1);
  } else {
    first = head;
    rest = label.slice(perLine);
  }
  const second = rest.length > perLine ? rest.slice(0, perLine - 1) + '…' : rest;
  return { lines: [first, second], fontSize };
}

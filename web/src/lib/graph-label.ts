export function splitNodeLabel(label: string, radius: number): { lines: string[]; fontSize: number } {
  const fontSize = radius >= 26 ? 10 : radius >= 17 ? 9 : 8;
  const perLine = Math.max(2, Math.floor((2 * radius - 6) / fontSize));
  if (label.length <= perLine) return { lines: [label], fontSize };
  if (radius < 17) return { lines: [label.slice(0, perLine - 1) + '…'], fontSize };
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

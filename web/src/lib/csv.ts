export function toCsv(headers: string[], rows: string[][]): string {
  const cell = (v: string): string => {
    let out = v;
    if (/^[=+\-@]/.test(out)) out = `'${out}`;
    if (/[",\n\r]/.test(out)) out = `"${out.replaceAll('"', '""')}"`;
    return out;
  };
  const lines = [[...headers], ...rows].map((r) => r.map(cell).join(','));
  return `\uFEFF${lines.join('\r\n')}`;
}

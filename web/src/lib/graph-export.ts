export function buildGraphHtml(svgMarkup: string, title: string): string {
  const escaped = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${escaped}</title></head><body style="margin:0;background:#fbfcfe">${svgMarkup}</body></html>`;
}

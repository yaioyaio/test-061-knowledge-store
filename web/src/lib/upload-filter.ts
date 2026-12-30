export const UPLOAD_EXTENSIONS = ['.md', '.markdown', '.txt'] as const;
export function splitUploadFiles<T extends { name: string }>(files: T[]): { accepted: T[]; rejected: T[] } {
  const accepted: T[] = []; const rejected: T[] = [];
  for (const f of files) {
    const dot = f.name.lastIndexOf('.');
    const ext = dot >= 0 ? f.name.slice(dot).toLowerCase() : '';
    (ext && (UPLOAD_EXTENSIONS as readonly string[]).includes(ext) ? accepted : rejected).push(f);
  }
  return { accepted, rejected };
}

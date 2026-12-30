export type BucketEntry = { id: string; name: string };
export function sortBucketEntries(names: Record<string, string>): BucketEntry[] {
  return Object.entries(names).map(([id, name]) => ({ id, name })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
export function bucketsArg(selected: string | null): string[] | undefined {
  return selected === null ? undefined : [selected];
}

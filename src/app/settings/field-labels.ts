/** What the estimate field picker shows: the field's name, with its id when two fields share a name. */
export function fieldLabels(fields: { id: string; name: string }[]): { id: string; name: string; label: string }[] {
  const seen = new Map<string, number>();
  for (const f of fields) seen.set(f.name, (seen.get(f.name) ?? 0) + 1);
  return fields.map((f) => ({ ...f, label: (seen.get(f.name) ?? 0) > 1 ? `${f.name} (${f.id})` : f.name }));
}

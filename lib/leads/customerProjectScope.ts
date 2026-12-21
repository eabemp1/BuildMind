// undefined = client selection not read yet; null = no explicit selection.
export function resolveCustomerProject<T extends { id: string }>(
  projects: readonly T[],
  selectedId: string | null | undefined,
): T | undefined {
  if (selectedId === undefined) return undefined;
  if (selectedId === null) return projects[0];
  return projects.find((project) => project.id === selectedId);
}

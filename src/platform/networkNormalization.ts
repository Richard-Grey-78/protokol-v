export function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

export function uniqueNormalized(values: readonly string[]): readonly string[] {
  const normalized = values
    .map(normalizeAddress)
    .filter(Boolean);

  return [...new Set(normalized)];
}

export function isLoopbackResolver(server: string): boolean {
  const normalized = normalizeAddress(server);
  return normalized === "127.0.0.1" || normalized === "::1";
}

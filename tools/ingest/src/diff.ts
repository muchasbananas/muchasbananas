export interface DiffEntry {
  path: string;
  kind: "added" | "removed" | "changed";
  before?: unknown;
  after?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Computes a structural diff between two JSON-compatible values.
 * Ignores volatile timestamp fields (`readDate`, `knownAt`, `lastUpdated`) when `ignoreVolatile` is true.
 */
export function diffJson(
  before: unknown,
  after: unknown,
  options: { ignoreVolatile?: boolean; prefix?: string } = {},
): DiffEntry[] {
  const { ignoreVolatile = true, prefix = "" } = options;
  const volatileKeys = new Set(["readDate", "knownAt", "lastUpdated"]);
  const entries: DiffEntry[] = [];

  if (Object.is(before, after)) {
    return entries;
  }

  if (isPlainObject(before) && isPlainObject(after)) {
    const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const sortedKeys = [...allKeys].sort();

    for (const key of sortedKeys) {
      if (ignoreVolatile && volatileKeys.has(key)) {
        continue;
      }
      const nextPath = prefix ? `${prefix}.${key}` : key;
      const inBefore = key in before;
      const inAfter = key in after;

      if (!inBefore && inAfter) {
        entries.push({ path: nextPath, kind: "added", after: after[key] });
      } else if (inBefore && !inAfter) {
        entries.push({ path: nextPath, kind: "removed", before: before[key] });
      } else {
        entries.push(...diffJson(before[key], after[key], { ignoreVolatile, prefix: nextPath }));
      }
    }
    return entries;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const same =
      before.length === after.length &&
      before.every((item, i) => diffJson(item, after[i], { ignoreVolatile }).length === 0);
    if (!same) {
      entries.push({ path: prefix || "$", kind: "changed", before, after });
    }
    return entries;
  }

  entries.push({ path: prefix || "$", kind: "changed", before, after });
  return entries;
}

export function formatDiffSummary(targetPath: string, diffs: DiffEntry[]): string {
  if (diffs.length === 0) {
    return `  ${targetPath}: no semantic changes`;
  }
  const preview = diffs.slice(0, 15).map((d) => {
    if (d.kind === "added") return `    + ${d.path}`;
    if (d.kind === "removed") return `    - ${d.path}`;
    return `    ~ ${d.path}: ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`;
  });
  if (diffs.length > 15) {
    preview.push(`    ... and ${diffs.length - 15} more changes`);
  }
  return `  ${targetPath}: ${diffs.length} change(s)\n${preview.join("\n")}`;
}

// ============================================================
// Pure utility functions (no Obsidian API dependency)
// ============================================================

/**
 * Parse YAML frontmatter from file content into a key-value record.
 * Strips surrounding quotes from values.
 */
export function parseFrontmatter(content: string): Record<string, string> {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};

  const result: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    // Strip YAML quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) result[key] = value;
  }
  return result;
}

/**
 * Update a single frontmatter field in file content string.
 * Returns the updated content, or null if no frontmatter block found.
 */
export function updateFrontmatterContent(
  content: string,
  field: string,
  value: string
): string | null {
  const match = content.match(/^(---\r?\n)([\s\S]*?)(\r?\n---)/);
  if (!match) return null;

  const lines = match[2].split("\n");
  let found = false;
  const quotedValue = quoteIfNeeded(value);

  for (let i = 0; i < lines.length; i++) {
    const colonIdx = lines[i].indexOf(":");
    if (colonIdx === -1) continue;
    const lineKey = lines[i].slice(0, colonIdx).trim();
    if (lineKey === field) {
      lines[i] = `${field}: ${quotedValue}`;
      found = true;
      break;
    }
  }

  if (!found) {
    lines.push(`${field}: ${quotedValue}`);
  }

  return match[1] + lines.join("\n") + match[3] + content.slice(match[0].length);
}

/**
 * Quote a YAML value if it contains special characters.
 * Wikilinks (`[[...]]`) must be quoted, otherwise YAML parses `[[X]]`
 * as a nested flow sequence rather than a string.
 */
export function quoteIfNeeded(value: string): string {
  if (
    value.includes(":") ||
    value.includes('"') ||
    value.includes("[") ||
    value.includes("]")
  ) {
    return `"${value.replace(/"/g, '\\"')}"`;
  }
  return value;
}

/**
 * Extract the target note name from a wikilink value.
 * Handles `[[Name]]`, `[[path/Name]]`, `[[Name|alias]]`, `[[Name#heading]]`.
 * Returns the link path (before any alias/heading), or null if not a wikilink.
 */
export function parseWikiLink(value: string): string | null {
  if (!value) return null;
  const match = value.trim().match(/^\[\[(.+?)\]\]$/);
  if (!match) return null;
  let inner = match[1];
  const pipe = inner.indexOf("|");
  if (pipe !== -1) inner = inner.slice(0, pipe);
  const hash = inner.indexOf("#");
  if (hash !== -1) inner = inner.slice(0, hash);
  inner = inner.trim();
  return inner.length > 0 ? inner : null;
}

/**
 * Format a link target as a wikilink string (without YAML quoting).
 */
export function formatWikiLink(target: string): string {
  return `[[${target}]]`;
}

/**
 * Set a block-style YAML list field in frontmatter, replacing any existing
 * value (scalar or block) for that field. When `items` is empty the field is
 * removed entirely. Returns the updated content, or null if no frontmatter
 * block is found.
 */
export function setListField(
  content: string,
  field: string,
  items: string[]
): string | null {
  const match = content.match(/^(---\r?\n)([\s\S]*?)(\r?\n---)/);
  if (!match) return null;

  const lines = match[2].split("\n");
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const colonIdx = line.indexOf(":");
    const key = colonIdx === -1 ? "" : line.slice(0, colonIdx).trim();
    const isTopLevel = !/^\s/.test(line) && !line.startsWith("-");
    if (key === field && isTopLevel) {
      // Skip this line and any following indented block/list lines.
      let j = i + 1;
      while (j < lines.length && /^\s+\S/.test(lines[j])) j++;
      i = j - 1;
      continue;
    }
    out.push(line);
  }

  if (items.length > 0) {
    out.push(`${field}:`);
    for (const item of items) {
      out.push(`  - ${quoteIfNeeded(item)}`);
    }
  }

  return match[1] + out.join("\n") + match[3] + content.slice(match[0].length);
}

/**
 * Remove a single frontmatter field (scalar or block). Returns the updated
 * content, or null if no frontmatter block is found.
 */
export function removeFrontmatterField(
  content: string,
  field: string
): string | null {
  return setListField(content, field, []);
}

/**
 * Build a frontmatter string from the given properties.
 */
export function buildFrontmatter(props: {
  statusField: string;
  status: string;
  categoryField?: string;
  category?: string;
  projectField?: string;
  project?: string;
  createdField: string;
  createdDate: string;
  deadlineField: string;
  deadline?: string;
}): string {
  const lines: string[] = ["---"];
  lines.push(`${props.statusField}: ${quoteIfNeeded(props.status)}`);

  if (props.categoryField && props.category) {
    lines.push(`${props.categoryField}: ${props.category}`);
  }
  if (props.projectField && props.project) {
    lines.push(`${props.projectField}: ${props.project}`);
  }

  lines.push(`${props.createdField}: ${props.createdDate}`);
  lines.push(`${props.deadlineField}: ${props.deadline ?? ""}`);
  lines.push("---");
  lines.push("");
  return lines.join("\n");
}

// ============================================================
// Date / date & time properties
// ============================================================

/** Obsidian property types that get a native picker instead of a text box. */
export type DatePropertyKind = "date" | "datetime";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/;

/**
 * Guess whether a field holds dates from the values already in the vault.
 * Only used as a fallback when Obsidian has no property type assigned to the
 * field: every non-empty value must look like a date (or date & time), so a
 * field holding any free text keeps its plain text input. Returns null when
 * there is nothing to go on.
 */
export function inferDatePropertyKind(
  values: string[]
): DatePropertyKind | null {
  let seen = 0;
  let hasTime = false;
  for (const raw of values) {
    const v = (raw ?? "").trim();
    if (!v || v === "Invalid date") continue;
    seen++;
    if (DATETIME_RE.test(v)) hasTime = true;
    else if (!DATE_RE.test(v)) return null;
  }
  if (seen === 0) return null;
  return hasTime ? "datetime" : "date";
}

/**
 * Decide whether a field should offer a native date picker.
 * Obsidian's own property type wins; a field typed as anything else (text,
 * number, checkbox, ...) always keeps its plain text input. Untyped fields
 * fall back to what their existing values look like, so date fields work
 * without asking the user to assign a type first.
 */
export function pickDatePropertyKind(
  assignedType: string | null,
  existingValues: string[]
): DatePropertyKind | null {
  if (assignedType === "date") return "date";
  if (assignedType === "datetime") return "datetime";
  if (assignedType) return null;
  return inferDatePropertyKind(existingValues);
}

/**
 * Convert a frontmatter value into the format a native `date` /
 * `datetime-local` input accepts. Returns "" when the value cannot be
 * represented (the input would silently drop it anyway).
 */
export function toDateInputValue(
  value: string,
  kind: DatePropertyKind
): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  const dt = v.match(DATETIME_RE);
  if (kind === "date") {
    if (DATE_RE.test(v)) return v;
    return dt ? dt[1] : "";
  }
  if (dt) return `${dt[1]}T${dt[2]}`;
  return DATE_RE.test(v) ? `${v}T00:00` : "";
}

/**
 * Convert a native date input value back to the frontmatter format Obsidian
 * itself writes: `YYYY-MM-DD` for date, `YYYY-MM-DDTHH:mm:ss` for date & time.
 */
export function fromDateInputValue(
  value: string,
  kind: DatePropertyKind
): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  if (kind === "date") return DATE_RE.test(v) ? v : v.slice(0, 10);
  const dt = v.match(DATETIME_RE);
  if (dt) return `${dt[1]}T${dt[2]}${dt[3] ?? ":00"}`;
  return DATE_RE.test(v) ? `${v}T00:00:00` : v;
}

/**
 * Collect all unique frontmatter field names from a file map.
 */
export function collectAllFields(
  fileMap: Map<string, Record<string, string>>
): string[] {
  const fields = new Set<string>();
  for (const fm of fileMap.values()) {
    for (const key of Object.keys(fm)) {
      if (key) fields.add(key);
    }
  }
  return [...fields].sort();
}

/**
 * Resolve column list for a field from file data, respecting saved order.
 * - Filters out "Invalid date" values
 * - If savedOrder is provided, uses that order and appends new values
 * - Otherwise returns sorted unique values
 */
export function resolveAllColumns(
  fileMap: Map<string, Record<string, string>>,
  field: string,
  savedOrder?: string[]
): string[] {
  const valuesFromFiles = new Set<string>();
  for (const fm of fileMap.values()) {
    const v = fm[field];
    if (v && v !== "Invalid date") {
      valuesFromFiles.add(v);
    }
  }

  if (savedOrder && savedOrder.length > 0) {
    const result = savedOrder.filter((c) => valuesFromFiles.has(c));
    for (const v of valuesFromFiles) {
      if (!result.includes(v)) {
        result.push(v);
      }
    }
    return result;
  }

  return [...valuesFromFiles].sort();
}

/** One sample task seeded on first board open. */
export interface SampleTaskSpec {
  title: string;
  body: string;
  status: string;
  project: string;
  due: string;
}

/**
 * Build the full note content for a seeded sample task.
 * - Frontmatter fields mirror the default card display properties
 *   (status / category / project / due / created)
 * - Empty values are written as bare `field:` placeholders
 * - Duplicate field names are skipped (first occurrence wins), so a
 *   createdField colliding with another field never produces two entries
 * - An empty createdField writes no created date line
 */
export function buildSampleTaskContent(
  sample: SampleTaskSpec,
  opts: { category: string; createdField: string; createdDate: string }
): string {
  const props: [string, string][] = [
    ["status", sample.status],
    ["category", opts.category],
    ["project", sample.project],
    ["due", sample.due],
  ];
  if (opts.createdField) props.push([opts.createdField, opts.createdDate]);

  const lines = ["---"];
  const seen = new Set<string>();
  for (const [key, value] of props) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    lines.push(value ? `${key}: ${quoteIfNeeded(value)}` : `${key}:`);
  }
  lines.push("---", "", `# ${sample.title}`, "", sample.body, "");
  return lines.join("\n");
}

/**
 * Check if a column is collapsed for a given field.
 */
export function isColumnHidden(
  hiddenColumns: Record<string, string[]>,
  field: string,
  col: string
): boolean {
  return (hiddenColumns[field] ?? []).includes(col);
}

export type SortOrder = "asc" | "desc";

/**
 * Sort cards by a frontmatter field. Returns a new array.
 * - Numeric values compare numerically; everything else compares as
 *   strings with numeric collation (so "2" < "10" and dates sort naturally)
 * - Cards missing the field always sort last, regardless of order
 * - Ties fall back to the card name (ascending)
 */
export function sortCards<T extends { name: string; fm: Record<string, string> }>(
  cards: T[],
  field: string,
  order: SortOrder
): T[] {
  if (!field) return cards;
  const dir = order === "desc" ? -1 : 1;
  return [...cards].sort((a, b) => {
    const av = a.fm[field] ?? "";
    const bv = b.fm[field] ?? "";
    if (!av && !bv) return a.name.localeCompare(b.name);
    if (!av) return 1;
    if (!bv) return -1;
    const an = Number(av);
    const bn = Number(bv);
    const cmp =
      !Number.isNaN(an) && !Number.isNaN(bn)
        ? an - bn
        : av.localeCompare(bv, undefined, { numeric: true });
    if (cmp !== 0) return cmp > 0 ? dir : -dir;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Assign cards to a column based on their status frontmatter field.
 */
export function getCardsForColumn(
  fileMap: Map<string, Record<string, string>>,
  colName: string,
  statusField: string,
  firstColumn: string
): { path: string; name: string; fm: Record<string, string> }[] {
  const cards: { path: string; name: string; fm: Record<string, string> }[] = [];
  for (const [path, fm] of fileMap) {
    const status = fm[statusField] as string | undefined;
    if (status === colName || (!status && colName === firstColumn)) {
      const segments = path.split("/");
      const name = segments[segments.length - 1].replace(/\.md$/, "");
      cards.push({ path, name, fm });
    }
  }
  return cards;
}

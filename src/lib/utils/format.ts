import { settingsStore } from "#lib/stores/settings.svelte.js";
import { stripRefs } from "./columnId.js";

export { stripRefs, normalizeColumnKey, columnKeysEqual } from "./columnId.js";

/**
 * Parses a string or number into a number.
 * Commas are stripped before conversion.
 */
export function parseNumeric(v: string | number): number {
	if (typeof v === "number") return v;
	const s = String(v).replace(/,/g, "").trim();
	if (s === "") return NaN;
	return Number(s);
}

// toLocaleString with options builds a new formatter on every call
const [upTo2, upTo10] = [2, 10].map(
	(digits) => new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }),
);

/**
 * Formats a number with separators.
 * Uses up to 10 significant decimal digits then strips trailing zeros.
 */
export function formatNumber(n: number): string {
	if (!Number.isFinite(n)) return String(n);
	return upTo10.format(n);
}

/**
 * Formats a calculated number with separators + 2 or 10 decimals.
 */
export function formatReadOnly(
	v: unknown,
	fullPrecision = settingsStore.fullPrecision,
): string {
	if (v === undefined || v === null || v === "") return "-";
	const n = typeof v === "number" ? v : parseNumeric(String(v));
	return Number.isFinite(n)
		? (fullPrecision ? upTo10 : upTo2).format(n)
		: stripRefs(v);
}

/**
 * Formats a value for display in the table,
 * handling undefined/null, numbers, booleans, and strings.
 *
 * Other types are JSON stringified.
 */
export function formatValue(v: unknown): string {
	if (v === undefined || v === null) return "-";
	if (typeof v === "number") return formatNumber(v);
	if (typeof v === "boolean") return v ? "true" : "false";
	if (typeof v === "string") return stripRefs(v);
	return JSON.stringify(v);
}

/**
 * Parses a raw cell value to a number
 */
export function toNumericValue(v: unknown): number | null {
	let n: number;
	if (typeof v === "number") {
		n = v;
	} else if (typeof v === "string") {
		const cleaned = stripRefs(v).replace(/,/g, "").trim();
		n = parseFloat(cleaned);
	} else {
		return null;
	}
	return Number.isFinite(n) ? n : null;
}

/**
 * Same numeric value the cell shows after {@link renderCellHtml}'s formatting
 */
export function toDisplayNumber(v: unknown, readOnly: boolean): number | null {
	if (v === undefined || v === null) return null;
	const s = readOnly ? formatReadOnly(v) : formatValue(v);
	if (s === "-" || s === "") return null;
	const n = parseNumeric(s);
	return Number.isFinite(n) ? n : null;
}

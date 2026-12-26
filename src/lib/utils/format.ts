import { settingsStore } from "#lib/stores/settings.svelte.js";
import { normalizeColumnKey, stripRefs } from "./columnId.js";

export {
	stripRefs,
	normalizeColumnKey,
	findColumnKey,
	getColumn,
	putColumn,
	columnKeysEqual,
} from "./columnId.js";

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

/**
 * Formats a number with separators.
 * Uses up to 10 significant decimal digits then strips trailing zeros.
 */
export function formatNumber(n: number): string {
	if (!Number.isFinite(n)) return String(n);
	return n.toLocaleString("en-US", { maximumFractionDigits: 10 });
}

/**
 * Round formula results to 2dp/10dp before row store / chaining
 */
export function wikiRound(
	n: number,
	fullPrecision = settingsStore.fullPrecision,
): number {
	return Number(n.toFixed(fullPrecision ? 10 : 2));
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
		? n.toLocaleString("en-US", {
				maximumFractionDigits: fullPrecision ? 10 : 2,
			})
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

export const ROF_KEYS = [
	"$FNC-ROFBUG-2019$",
	"$FNC-ROFBUG-2020$",
	"$FNC-ROFBUG-2022$",
	"$FNC-ROFBUG$",
];

/**
 * Returns the Rate of Fire Bug version and columns from the given tokens.
 */
export function getRofBugVer(
	tokens: Record<string, string> | undefined | null,
) {
	let type = "$FNC-ROFBUG-2022$";
	let colsStr = "";

	if (tokens) {
		for (const key of Object.keys(tokens)) {
			if (ROF_KEYS.includes(key)) {
				colsStr = tokens[key];
				type = key;
			}
		}
	}

	return {
		type,
		cols: colsStr
			? colsStr
					.split(";")
					.map((s) => normalizeColumnKey(s))
					.filter(Boolean)
			: [],
	};
}

/**
 * Formats with ROF bug into account
 */
export function applyRofBug(
	seconds: number,
	type: string = "$FNC-ROFBUG-2022$",
): number {
	if (isNaN(seconds) || seconds <= 0) return seconds;

	const norm = type.replace(/^\$?FNC-?/, "").replace(/\$$/, "");
	if (norm === "ROFBUG-2019") {
		return Math.round((seconds + 0.05) * 1000) / 1000;
	}

	if (norm === "ROFBUG-2020") {
		return Math.round((seconds + 0.03) * 1000) / 1000;
	}

	const raw_frames = seconds * 60;
	const frames =
		Math.abs(raw_frames - Math.round(raw_frames)) < 1e-9
			? Math.round(raw_frames) + 1.5
			: Math.ceil(raw_frames) + 1;
	// return frames / 60; // TODO: look into this later
	return Math.round((frames / 60) * 1000) / 1000;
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

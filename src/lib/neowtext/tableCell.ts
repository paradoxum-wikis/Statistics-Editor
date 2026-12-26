import { settingsStore } from "#lib/stores/settings.svelte.js";
import { formatNumber, parseNumeric, stripRefs } from "#lib/utils/format.js";
import {
	formatsWikiNumber,
	formatWikiTemplateNumber,
	wikiTemplateKey,
	wikiTemplateRe,
} from "#lib/wikiTemplates/index.js";

export function parseCellHold(text: string): {
	wrap: string | null;
	inner: string;
} {
	const s = text.trim();
	const m = wikiTemplateRe().exec(s);
	if (!m || m.index !== 0) return { wrap: null, inner: s };
	const name = m[1].trim();
	if (!wikiTemplateKey(name)) return { wrap: null, inner: s };
	return { wrap: name, inner: m[2].trim() + s.slice(m[0].length) };
}

function refSuffix(text: string, variables: Record<string, string>): string {
	const rest = text.match(/^(?:N\/A|-?[\d.,]+)(.+)$/is)?.[1] ?? "";
	const token = rest.match(/^\$[A-Z0-9_-]+\$/i)?.[0];
	const def = token ? (variables[token] ?? "") : rest;
	const isRef = /^<ref\b/i.test(def) && !(token && stripRefs(def).trim());
	return isRef ? rest : "";
}

/** A footnote does not make a cell a formula */
export function isLiteralCell(
	text: string,
	variables: Record<string, string>,
): boolean {
	const { inner } = parseCellHold(text);
	return (
		!/\$[^$]+\$|{{#expr:/i.test(stripRefs(inner)) ||
		refSuffix(inner, variables) !== ""
	);
}

/** A cell with only `$FNC-RECURSION$` copies the row above */
export function cellSource(
	rows: Record<string, string>[],
	rowIdx: number,
	header: string,
	variables: Record<string, string>,
): string {
	for (let i = rowIdx; i >= 0; i--) {
		const text = rows[i][header] ?? "";
		const own = text.replace(/\$[^$\s]+\$/g, (token) =>
			(variables[token] ?? token) === "$FNC-RECURSION$" ? "" : token,
		);
		if (own === text && i < rowIdx) return "";
		if (own === text || own.trim()) return parseCellHold(own).inner;
	}
	return "";
}

export function editedCell(
	old: string,
	typed: string,
	variables: Record<string, string>,
): string {
	const { clearOnEdit, restoreRefOnClearEdit, fullPrecision } = settingsStore;
	const was = parseCellHold(old);
	let { wrap, inner } = parseCellHold(typed);
	const n = inner === "" ? NaN : Number(inner);
	if (clearOnEdit && restoreRefOnClearEdit) wrap ??= was.wrap;

	const note =
		(!clearOnEdit || restoreRefOnClearEdit) && !refSuffix(inner, variables)
			? refSuffix(was.inner, variables)
			: "";
	if (note) inner = (Number.isNaN(n) ? inner : formatNumber(n)) + note;
	else if (!Number.isNaN(n))
		inner = formatsWikiNumber(wrap)
			? formatWikiTemplateNumber(n, fullPrecision)
			: String(n);
	return wrap ? `{{${wrap}|${inner}}}` : inner;
}

export function cellValue(text: string): string | number {
	const { inner } = parseCellHold(text);
	const n = parseNumeric(stripRefs(inner));
	return Number.isNaN(n) ? inner : n;
}

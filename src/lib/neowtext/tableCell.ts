import { formatCellHold } from "#lib/cellInspect.js";
import {
	isCellFormulaSource,
	isEditableRefSuffixCell,
	parseNumeric,
	stripRefs,
} from "#lib/utils/format.js";
import { wikiTemplateKey, wikiTemplateRe } from "#lib/wikiTemplates/index.js";
import { createVariableReplacer, parseTable, type TableData } from "./parser";
import { serializeTable } from "./serializer";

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

/** True unless the text of a cell needs evaluation. A footnote does not. */
export function isLiteralCell(
	text: string,
	variables: Record<string, string>,
): boolean {
	const { inner } = parseCellHold(text);
	return (
		!isCellFormulaSource(inner) || isEditableRefSuffixCell(inner, variables)
	);
}

export function cellValue(text: string): string | number {
	const { inner } = parseCellHold(text);
	const n = parseNumeric(stripRefs(inner));
	return Number.isNaN(n) ? inner : n;
}

export type TableEvalState = {
	name: string;
	headers: string[];
	rawHeaders?: string[];
	rows: Record<string, string | number>[];
	wrapCells: Record<string, string>[];
	wikiCells?: Record<string, string>[];
	recursionCells: string[][];
	recursionOnlyCells: string[][];
	recursionTokens: Record<string, string>[];
	cellFormulaTokens: Record<string, Record<string, string>>;
};

export function cftFromRows(
	rows: Record<string, string | number>[],
): Record<string, Record<string, string>> {
	const cft: Record<string, Record<string, string>> = {};
	for (let i = 0; i < rows.length; i++) {
		const rec: Record<string, string> = {};
		for (const [k, v] of Object.entries(rows[i])) {
			if (isCellFormulaSource(v)) rec[k] = v;
		}
		if (Object.keys(rec).length) cft[String(i)] = rec;
	}
	return cft;
}

export function rewriteCell(
	state: TableEvalState,
	rowIdx: number,
	header: string,
	text: string,
	tokens: Record<string, string>,
): Omit<TableData, "index"> {
	const sources = state.rows.map((row, i) => {
		const out: Record<string, string | number> = {
			...row,
			...(state.cellFormulaTokens[String(i)] ?? {}),
		};
		for (const h of state.headers) {
			if (h === "Level") continue;
			out[h] =
				state.wikiCells?.[i]?.[h] ??
				formatCellHold(
					out[h],
					state.wrapCells[i]?.[h] ?? null,
					state.recursionCells[i]?.includes(h) === true,
					state.recursionOnlyCells[i]?.includes(h) === true,
					state.recursionTokens[i]?.[h] ?? "",
				);
		}
		return out;
	});
	sources[rowIdx][header] = text;
	const parsed = parseTable(
		serializeTable({
			Headers: state.headers,
			RawHeaders: state.rawHeaders,
			RawRows: sources,
			Name: state.name,
		}),
		createVariableReplacer(tokens),
	);
	if (!parsed) throw new Error("rewriteCell: parseTable failed");
	return parsed;
}

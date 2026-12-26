import type { EditCell } from "#lib/utils/globalModifier.js";
import { settingsStore } from "#lib/stores/settings.svelte.js";
import {
	formatsWikiNumber,
	formatWikiTemplateNumber,
} from "#lib/wikiTemplates/index.js";

interface TableRow extends Record<string, string | number | boolean | object> {}

interface SkinDataJSON {
	Headers: string[];
	RawHeaders?: string[];
	RawRows: TableRow[];
	MoneyCells?: string[][];
	RecursionCells?: string[][];
	RecursionOnlyCells?: string[][];
	RecursionTokens?: Record<string, string>[];
	WrapCells?: Record<string, string>[];
	WikiCells?: Record<string, string>[];
	Name?: string;
}

function normalizeCellLineBreaks(value: string): string {
	return value.replace(/\r?\n/g, "<br/>");
}

function serializeRow(
	row: TableRow,
	headers: string[],
	recursionHeaders: string[],
	recursionOnlyHeaders: string[],
	recursionTokens: Record<string, string>,
	wraps: Record<string, string>,
	wiki: Record<string, string>,
	edit?: EditCell,
): string {
	const parts: string[] = [];

	for (const header of headers) {
		if (wiki[header] !== undefined) {
			parts.push(normalizeCellLineBreaks(wiki[header]));
			continue;
		}
		let val = row[header];

		if (val === undefined || val === null) {
			val = "";
		}

		if (typeof val === "object") {
			val = JSON.stringify(val);
		}

		let strVal = normalizeCellLineBreaks(String(val));

		if (recursionOnlyHeaders.includes(header)) {
			parts.push(recursionTokens[header]);
			continue;
		}

		const wrap = wraps[header];
		if (wrap) {
			if (formatsWikiNumber(wrap)) {
				const s = String(val).trim();
				const full = settingsStore.fullPrecision;
				const formatted =
					typeof val === "number"
						? formatWikiTemplateNumber(val, full)
						: s === ""
							? ""
							: /[.,]/.test(s)
								? s
								: Number.isFinite(+s)
									? formatWikiTemplateNumber(+s, full)
									: s;
				strVal = normalizeCellLineBreaks(formatted);
			}
			strVal = `{{${wrap}|${strVal}}}`;
		}

		if (recursionHeaders.includes(header)) strVal += recursionTokens[header];

		parts.push(strVal);
	}

	const cells = edit ? parts.map((text, i) => edit(text, headers[i])) : parts;
	return `| ${cells.join(" || ")}`;
}

export function serializeTable(data: SkinDataJSON, edit?: EditCell): string {
	const {
		Headers,
		RawHeaders,
		RawRows,
		RecursionCells = [],
		RecursionOnlyCells = [],
		RecursionTokens = [],
		WrapCells = [],
		WikiCells = [],
		Name = "",
	} = data;
	if (!Headers || !RawRows) return "";

	const lines: string[] = [];

	lines.push(`{| class="wikitable stats-table"`);

	if (Name) {
		lines.push(`! colspan="${Headers.length}" |${Name}`);
		lines.push("|-");
	}

	lines.push(`! ${(RawHeaders?.length ? RawHeaders : Headers).join(" !! ")}`);

	RawRows.forEach((row, i) => {
		lines.push("|-");
		lines.push(
			serializeRow(
				row,
				Headers,
				RecursionCells[i] ?? [],
				RecursionOnlyCells[i] ?? [],
				RecursionTokens[i] ?? {},
				WrapCells[i] ?? {},
				WikiCells[i] ?? {},
				edit,
			),
		);
	});

	lines.push("|}");

	return lines.join("\n");
}

export function serializeVariables(variables: Record<string, string>): string {
	const lines: string[] = [];
	lines.push("<var>");

	for (const [key, val] of Object.entries(variables)) {
		lines.push(`${key} = ${val}`);
	}

	lines.push("</var>");
	return lines.join("\n");
}

import { normalizeColumnKey } from "#lib/utils/columnId.js";
import { blank, stripDirectives } from "./directives";
import { parseCellHold } from "./tableCell";

export interface TableData {
	index: number;
	name: string;
	headers: string[];
	rawHeaders: string[];
	rows: Record<string, string>[];
	branchSuffix?: string;
}

export interface ParsedWikitext {
	variables: Record<string, string>;
	tabs: Record<string, TableData[]>;
}

/**
 * Factory that precompiles a single regex to replace all vars in one pass.
 */
export function createVariableReplacer(variables: Record<string, string>) {
	const keys = Object.keys(variables).sort((a, b) => b.length - a.length);
	if (keys.length === 0) return (text: string) => text;

	const escapedKeys = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
	const regex = new RegExp(escapedKeys.join("|"), "g");

	return (text: string) => text.replace(regex, (match) => variables[match]);
}

/** Neowbunto has to find the same ones since tables are matched by position */
export function findTables(text: string) {
	return [
		...text
			.replace(/<var>[\s\S]*?<\/var>/g, blank)
			// |}} closes {{Foo|}} and not the table
			.matchAll(/\{(?=\|)[\s\S]*?\|\}(?!\})/g),
	];
}

/**
 * Parses wikitext content into variables and tabbed tables.
 */
export function parseWikitext(content: string): ParsedWikitext {
	const variables: Record<string, string> = {};
	const tabs: Record<string, TableData[]> = {};
	let text = stripDirectives(content.replace(/\r\n/g, "\n"));

	if (!/<var\b/i.test(text) && /<\/var>/i.test(text)) {
		const closeIdx = text.search(/<\/var>/i);
		const beforeClose = closeIdx >= 0 ? text.slice(0, closeIdx) : "";
		if (/\$[^=\n]+\$\s*=/.test(beforeClose)) {
			text = `<var>\n${text}`;
		}
	}

	const blockVariableRegex = /<var\b[^>]*>([\s\S]*?)<\/var>/gi;
	let blockMatch;
	while ((blockMatch = blockVariableRegex.exec(text)) !== null) {
		const blockContent = blockMatch[1];
		const lines = blockContent.split("\n");
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			const trimmed = line.trim();
			if (!trimmed) continue;
			const parts = trimmed.split("=");
			if (parts.length < 2) continue;
			const key = parts[0].trim();
			let value = parts.slice(1).join("=").trim();

			if (
				(value.startsWith('"') && !value.endsWith('"')) ||
				(value.startsWith("'") && !value.endsWith("'"))
			) {
				const quoteChar = value[0];
				let collected = value.substring(1);
				let foundClosing = false;
				while (i + 1 < lines.length) {
					i++;
					const nextLine = lines[i];

					collected += "\n" + nextLine;
					if (nextLine.trim().endsWith(quoteChar)) {
						const lastIdx = collected.lastIndexOf(quoteChar);
						if (lastIdx !== -1) collected = collected.substring(0, lastIdx);
						foundClosing = true;
						break;
					}
				}
				value = foundClosing ? collected : quoteChar + collected;
			} else if (
				(value.startsWith('"') && value.endsWith('"')) ||
				(value.startsWith("'") && value.endsWith("'"))
			) {
				if (value.indexOf(value[0], 1) === value.length - 1) {
					value = value.substring(1, value.length - 1);
				}
			}

			variables[key] = value.trim();
		}
	}

	// @se-diff keys hold header names with every variable expanded
	const expanded = { ...variables };
	const applyVariables = createVariableReplacer(expanded);
	for (let pass = 0; pass < 4; pass++) {
		for (const key in expanded) expanded[key] = applyVariables(expanded[key]);
	}

	const tabberMatch = text.match(
		/(?:<div[^>]*class=["'][^"']*mobile-tabber[^"']*["'][^>]*>\s*)?<tabber>([\s\S]*?)<\/tabber>/di,
	);
	const luaTabberMatch = extractLuaTabber(text);

	const allTables = findTables(text);
	const addTab = (tabName: string, start: number, end: number) => {
		const tables: TableData[] = [];
		allTables.forEach((match, index) => {
			if (match.index < start || match.index >= end) return;
			const table = parseTable(match[0], applyVariables);
			if (table) tables.push({ index, ...table });
		});
		if (tables.length > 0) tabs[tabName] = tables;
	};

	if (luaTabberMatch.length > 0) {
		for (const { tabName, start, end } of luaTabberMatch)
			addTab(applyVariables(tabName), start, end);
	} else if (tabberMatch) {
		let start = tabberMatch.indices![1]![0];
		for (const part of tabberMatch[1].split("|-|")) {
			const end = start + part.length;
			const splitIndex = part.indexOf("=");
			if (splitIndex !== -1) {
				const tabName = applyVariables(part.substring(0, splitIndex).trim());
				addTab(tabName, start + splitIndex, end);
			}
			start = end + "|-|".length;
		}
	} else {
		addTab("Regular", 0, text.length);
	}

	return { variables, tabs };
}

function extractLuaTabber(
	text: string,
): Array<{ tabName: string; start: number; end: number }> {
	const mobileMatch =
		/<div[^>]*class=["'][^"']*mobile-tabber[^"']*["'][^>]*>/i.exec(text);
	const searchStart = mobileMatch
		? mobileMatch.index + mobileMatch[0].length
		: 0;
	const tabberStart = text.slice(searchStart).search(/\{\{\s*Tabber\b/i);
	if (tabberStart === -1) return [];

	const absoluteStart = searchStart + tabberStart;
	const template = extractBalancedTemplate(text, absoluteStart);
	if (!template) return [];

	const nameEnd = /Tabber/i.exec(template)!.index + "Tabber".length;
	const lines = template.slice(nameEnd, -2).split("\n");
	const result: Array<{ tabName: string; start: number; end: number }> = [];

	let currentTabName: string | null = null;
	let tabStart = 0;
	let offset = absoluteStart + nameEnd;

	const pushCurrentTab = () => {
		if (currentTabName)
			result.push({ tabName: currentTabName, start: tabStart, end: offset });
	};

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const trimmed = line.trim();
		let nextLine = "";
		for (let j = i + 1; j < lines.length; j++) {
			if (lines[j].trim()) {
				nextLine = lines[j].trim();
				break;
			}
		}

		const value = trimmed.startsWith("|") ? trimmed.slice(1).trim() : "";
		const isTabName =
			value !== "" &&
			!value.includes("=") &&
			!value.startsWith("-") &&
			!value.startsWith("<") &&
			!value.startsWith("{|") &&
			!value.includes("||") &&
			nextLine.startsWith("|") &&
			!nextLine.startsWith("|-");

		if (isTabName) {
			pushCurrentTab();
			currentTabName = value;
			tabStart = offset + line.length + 1;
		}
		offset += line.length + 1;
	}

	pushCurrentTab();
	return result;
}

function extractBalancedTemplate(
	text: string,
	startIndex: number,
): string | null {
	let depth = 0;
	for (let i = startIndex; i < text.length - 1; i++) {
		const pair = text.slice(i, i + 2);
		if (pair === "{{") {
			depth++;
			i++;
			continue;
		}
		if (pair === "}}") {
			depth--;
			i++;
			if (depth === 0) return text.slice(startIndex, i + 1);
		}
	}
	return null;
}

/**
 * Extracts the table name from a colspan header row.
 * Looks for `! colspan="N" |Table Name` patterns.
 */
function extractTableName(lines: string[]): string {
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed.startsWith("!")) continue;

		const colspanMatch = trimmed.match(/!\s*colspan\s*=\s*"?\d+"?\s*\|(.+)/i);
		if (colspanMatch) return colspanMatch[1].trim();
	}
	return "";
}

/**
 * Parses a single table block (from {| to |}) into headers and rows.
 */
export function parseTable(
	tableContent: string,
	applyVariables: (text: string) => string,
): Omit<TableData, "index"> | null {
	const lines = tableContent.split("\n");
	const name = extractTableName(lines);
	const headers: string[] = [];
	const rawHeaders: string[] = [];
	const rows: Record<string, string>[] = [];
	let row: Record<string, string> = {};
	let colIdx = 0;

	const flushRow = () => {
		if (Object.keys(row).length > 0) rows.push(row);
		row = {};
		colIdx = 0;
	};

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (line.startsWith("{|") || line.startsWith("|}")) continue;

		if (line.startsWith("|-")) {
			flushRow();
		} else if (line.startsWith("!")) {
			if (/colspan/i.test(line)) continue;
			for (const part of line.substring(1).split(/!!|\|\|/)) {
				rawHeaders.push(part.trim());
				const { inner } = parseCellHold(applyVariables(part));
				headers.push(normalizeColumnKey(inner.replace(/<br\s*\/?>/gi, "\n")));
			}
		} else if (line.startsWith("|")) {
			for (const part of line.substring(1).split("||")) {
				const header = headers[colIdx++];
				if (header) row[header] = part.trim();
			}
		}
	}
	flushRow();
	if (headers.length === 0) return null;

	return { name, headers, rawHeaders, rows };
}

export function duplicateTableHeaders(headers: readonly string[]): string[] {
	const seen = new Set<string>();
	const duplicates = new Set<string>();
	for (const header of headers) {
		if (seen.has(header)) duplicates.add(header);
		else seen.add(header);
	}
	return [...duplicates];
}

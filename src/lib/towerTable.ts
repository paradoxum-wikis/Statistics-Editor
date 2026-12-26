import { mkCellKey, stripDirectives } from "#lib/neowtext/directives.js";
import {
	evaluate,
	type EnginePage,
	type EngineTable,
} from "#lib/neowtext/engine/index.js";
import { patchWikitext } from "#lib/neowtext/patcher.js";
import { cellValue } from "#lib/neowtext/tableCell.js";
import type { EditCell } from "#lib/utils/globalModifier.js";
import { settingsStore } from "#lib/stores/settings.svelte.js";
import {
	formatNumber,
	getColumn,
	isCellFormulaSource,
	isEditableRefSuffixCell,
	normalizeColumnKey,
	stripRefs,
	toDisplayNumber,
} from "#lib/utils/format.js";
import type SkinData from "#lib/towerComponents/skinData.js";
import type Tower from "#lib/towerComponents/tower.js";

export type TableRow = Record<string, string | number>;

export interface TableConfig {
	skinName: string;
	tableIdx: number;
	/** Position among all tables of the page */
	index: number;
	sourceExtraTableIndex?: number;
	variantPrefix?: string;
	tableName: string;
	headers: string[];
	rawHeaders?: string[];
	rows: TableRow[];
	moneyCells: string[][];
	recursionCells?: string[][];
	recursionOnlyCells?: string[][];
	recursionTokens?: Record<string, string>[];
	wrapCells?: Record<string, string>[];
	wikiCells?: Record<string, string>[];
	skinData: SkinData | null;
	formulaTokens?: Record<string, string>;
	cellFormulaTokens?: Record<string, Record<string, string>>;
	isPvp?: boolean;
	branchSuffix?: string;
}

export type ActiveSkinTables = {
	skin: SkinData;
	orderedTables: TableConfig[];
};

export type DeltaInfo = {
	delta: number | null;
	className: string;
	cellClass: string;
};

const INVERSE_STATS = new Set([
	"cooldown",
	"firerate",
	"cost",
	"total price",
	"total cost",
	"cost efficiency",
	"price",
	"rev-up time",
	"bomb cooldown",
	"burn tick",
	"knife cooldown",
	"spawnrate",
	"deadzone range",
	"rocket firerate",
	"reload time",
	"spread",
	"recoil",
	"swingrate",
	"parry cooldown",
	"max cost efficiency",
	"spin time",
	"income per second",
	"income efficiency",
	"missile cooldown",
	"shield recharge speed",
	"tower selection cooldown",
	"charge time",
	"aim time",
	"cannon firerate",
	"build time",
	"tick",
	"base spread",
	"throw cooldown",
	"spool-up time",
	"min cost efficiency",
	"lowest firerate",
	"highest firerate",
	"aftershock delay",
	"confusion cooldown",
	"missle reload",
	"charge-up",
]);

export function towerPage(
	tower: Tower,
	digits: 2 | 10 = 2,
	edit?: EditCell,
): EnginePage {
	const text = stripDirectives(
		patchWikitext(tower.sourceWikitext!, tower, edit),
	).replace(/\r\n/g, "\n");
	const key = digits + text;
	let page = tower.pages.get(key);
	if (!page) {
		// one plain page and one as shown
		if (tower.pages.size > 1) tower.pages.clear();
		page = evaluate(text, digits);
		tower.pages.set(key, page);
	}
	return page;
}

export function shownPage(tower: Tower, edit?: EditCell): EnginePage {
	return towerPage(tower, settingsStore.fullPrecision ? 10 : 2, edit);
}

export function formulaErrors(text: string): string[] {
	return evaluate(stripDirectives(text)).warnings.map((warning) =>
		warning.replace("'''Neowbunto''': ", ""),
	);
}

/** `edit` changes results only here so other formulas keep reading the plain ones */
export function shownCells(
	config: TableConfig,
	{ rows, rof }: EngineTable,
	showRof: boolean,
	edit?: EditCell,
): string[][] {
	const cells = (showRof && rof) || rows;
	if (!edit) return cells;
	return cells.map((row, r) =>
		row.map((text, c) => {
			const header = config.headers[c] ?? "";
			return isCellEditable(config, header, r) ? text : edit(text, header);
		}),
	);
}

export function tableRows(headers: string[], cells: string[][]): TableRow[] {
	return cells.map((row) =>
		Object.fromEntries(headers.map((h, c) => [h, cellValue(row[c] ?? "")])),
	);
}

function formulaTokens(config: TableConfig): Record<string, string> {
	return config.skinData?.formulaTokens ?? config.formulaTokens ?? {};
}

function cellFormulaTokens(
	config: TableConfig,
): Record<string, Record<string, string>> | undefined {
	return config.skinData?.cellFormulaTokens ?? config.cellFormulaTokens;
}

export function buildActiveSkinTables(
	tower: Tower | null,
	skinName: string,
): ActiveSkinTables | null {
	if (!tower) return null;
	const skin = tower.getSkin(skinName);
	if (!skin) return null;

	const primary = buildTableConfigForSkin(tower, skinName, 0, -1);
	if (!primary) return null;

	const orderedTables = [
		primary,
		...(skin.extraTables?.map((_, i) =>
			buildTableConfigForSkin(tower, skinName, i + 1, i),
		) ?? []),
	].filter((v): v is TableConfig => v !== null);

	const primaryIdx = Number.isFinite(skin.primaryTableIndex)
		? Math.max(0, skin.primaryTableIndex)
		: 0;
	if (primaryIdx > 0 && primaryIdx < orderedTables.length) {
		const [primaryTable] = orderedTables.splice(0, 1);
		orderedTables.splice(primaryIdx, 0, primaryTable);
	}

	return { skin, orderedTables };
}

export function buildTableConfigForSkin(
	tower: Tower,
	skinName: string,
	tableIdx: number,
	sourceExtraTableIndex: number,
): TableConfig | null {
	const skin = tower.getSkin(skinName);
	if (!skin) return null;

	if (tableIdx === 0) {
		const headers =
			skin.headers.length > 0 ? skin.headers : skin.levels.attributes;
		const rawHeaders =
			skin.rawHeaders?.length === headers.length ? skin.rawHeaders : headers;
		return {
			skinName,
			tableIdx,
			index: skin.tableIndex,
			sourceExtraTableIndex: -1,
			variantPrefix: skin.variantPrefix,
			tableName: skin.tableName,
			headers,
			rawHeaders,
			rows: skin.rawRows,
			moneyCells: skin.moneyCells,
			recursionCells: skin.recursionCells,
			recursionOnlyCells: skin.recursionOnlyCells,
			recursionTokens: skin.recursionTokens,
			wrapCells: skin.wrapCells,
			wikiCells: skin.wikiCells,
			skinData: skin,
			branchSuffix: undefined,
		};
	}

	const extra = skin.extraTables?.[sourceExtraTableIndex];
	if (!extra) return null;
	return {
		skinName,
		tableIdx,
		index: extra.index,
		sourceExtraTableIndex,
		variantPrefix: skin.variantPrefix,
		tableName: extra.name,
		headers: extra.headers,
		rawHeaders: extra.rawHeaders,
		rows: [...extra.rows],
		moneyCells: extra.moneyCells,
		recursionCells: extra.recursionCells,
		recursionOnlyCells: extra.recursionOnlyCells,
		recursionTokens: extra.recursionTokens,
		wrapCells: extra.wrapCells,
		wikiCells: extra.wikiCells,
		skinData: null,
		cellFormulaTokens: extra.cellFormulaTokens,
		formulaTokens: skin.formulaTokens,
		isPvp: skin.isPvp,
		branchSuffix: extra.branchSuffix,
	};
}

function getCellFormulaToken(
	config: TableConfig,
	rowIdx: number,
	header: string,
): string | undefined {
	const tokens = cellFormulaTokens(config)?.[String(rowIdx)] ?? {};
	const cellTok = getColumn(tokens, header);
	return typeof cellTok === "string" ? cellTok : undefined;
}

export function getEditableCellRawValue(
	config: TableConfig,
	rowIdx: number,
	header: string,
): string | number | undefined {
	const formula = getCellFormulaToken(config, rowIdx, header);
	if (formula) return formula;
	return config.rows[rowIdx]?.[header];
}

/**
 * Expanded formula text for a read-only cell hover tip.
 * Null if not a formula.
 */
export function formulaSourceTip(
	formula: string | number | undefined,
	tokens: Record<string, string>,
): string | null {
	if (typeof formula !== "string") return null;
	let s = stripRefs(formula).trim();
	if (!s) return null;
	if (!/\$[^$]+\$/.test(s) && !/{{#expr:/i.test(s)) return null;

	for (let i = 0; i < 5; i++) {
		const next = s.replace(/\$[A-Z0-9_-]+\$/gi, (tok) => {
			const def = tokens[tok];
			if (typeof def !== "string") return tok;
			// drop pure-ref aliases
			// keep unknown tokens as-is
			if (/<ref\b/i.test(def) && !stripRefs(def).trim()) return "";
			const body = stripRefs(def).trim();
			return body || tok;
		});
		if (next === s) break;
		s = next;
	}
	s = s.trim();
	return s || null;
}

export function formatDelta(delta: number): string {
	return `${delta > 0 ? "+" : ""}${formatNumber(delta)}`;
}

function getDeltaClasses(header: string, delta: number) {
	if (delta === 0) return { text: "", cell: "" };
	const inv = INVERSE_STATS.has(normalizeColumnKey(header).toLowerCase());
	const isGood = inv ? delta < 0 : delta > 0;
	return {
		text: isGood ? "text-green-500" : "text-red-500",
		cell: isGood ? "diff-positive" : "diff-negative",
	};
}

export function getDeltaForCell(
	baseline: Record<string, unknown>,
	currentValue: string | number | undefined,
	skinName: string,
	tableIdx: number,
	levelIndex: number,
	header: string,
	cellReadOnly: boolean,
): DeltaInfo {
	const baseN = toDisplayNumber(
		baseline[mkCellKey(skinName, tableIdx, levelIndex, header)],
		cellReadOnly,
	);
	const currentN = toDisplayNumber(currentValue, cellReadOnly);

	if (baseN == null || currentN == null)
		return { delta: null, className: "", cellClass: "" };

	const delta = currentN - baseN;
	const classes = getDeltaClasses(header, delta);
	return {
		delta: Math.abs(delta) < 1e-9 ? 0 : delta,
		className: classes.text,
		cellClass: classes.cell,
	};
}

export function isCellEditable(
	config: TableConfig,
	header: string,
	rowIdx: number,
): boolean {
	const formula = getCellFormulaToken(config, rowIdx, header);
	if (typeof formula !== "string") return true;
	const tokens = formulaTokens(config);
	if (isEditableRefSuffixCell(formula, tokens)) return true;
	return !isCellFormulaSource(formula);
}

type TextPart = { text: string; key?: undefined };
type RefPart = { key: string; content?: string };

const REF = /<ref\b([^>]*?)(?:\/>|>([\s\S]*?)<\/ref>)/gi;

export function splitRefs(cell: string): (TextPart | RefPart)[] {
	const parts: (TextPart | RefPart)[] = [];
	let last = 0;
	for (const { 0: ref, 1: attrs, 2: content, index } of cell.matchAll(REF)) {
		if (index > last) parts.push({ text: cell.slice(last, index) });
		const name = attrs.match(/name\s*=\s*["']?([^"'\s>]+)/i)?.[1];
		parts.push({
			key: name ? `n:${name}` : `c:${content?.trim()}`,
			content: content?.trim(),
		});
		last = index + ref.length;
	}
	if (last < cell.length) parts.push({ text: cell.slice(last) });
	return parts;
}

export type Note = { num: number; content: string };

/** `<ref name="x"/>` may use a note that is written out in another tab */
export function collectNotes(
	tables: { table: EngineTable; cells: string[][] }[],
	page: EnginePage,
): Map<string, Note> {
	const refs = (table: EngineTable, cells: string[][]) =>
		[table.title, ...table.headers, ...cells.flat()]
			.filter((text) => text.includes("<ref"))
			.flatMap(splitRefs)
			.filter((part) => part.key !== undefined);

	const contents = new Map(
		page.tables
			.flatMap((table) => refs(table, table.rows))
			.filter((ref) => ref.content)
			.map((ref) => [ref.key, ref.content!]),
	);
	const notes = new Map<string, Note>();
	for (const { table, cells } of tables) {
		for (const { key, content = contents.get(key) } of refs(table, cells)) {
			if (content && !notes.has(key))
				notes.set(key, { num: notes.size + 1, content });
		}
	}
	return notes;
}

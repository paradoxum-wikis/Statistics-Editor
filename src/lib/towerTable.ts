import { mkCellKey, stripDirectives } from "#lib/neowtext/directives.js";
import {
	evaluate,
	type EnginePage,
	type EngineTable,
} from "#lib/neowtext/engine/index.js";
import { patchWikitext } from "#lib/neowtext/patcher.js";
import type { TableData } from "#lib/neowtext/parser.js";
import { cellValue, isLiteralCell } from "#lib/neowtext/tableCell.js";
import type { EditCell } from "#lib/utils/globalModifier.js";
import { settingsStore } from "#lib/stores/settings.svelte.js";
import {
	formatNumber,
	normalizeColumnKey,
	stripRefs,
	toDisplayNumber,
} from "#lib/utils/format.js";
import type SkinData from "#lib/towerComponents/skinData.js";
import type Tower from "#lib/towerComponents/tower.js";

export type TableRow = Record<string, string | number>;

export type TableConfig = {
	skin: SkinData;
	table: TableData;
	tableIdx: number;
};

/** New objects so that Svelte sees edited cells */
export function skinTables(skin: SkinData): TableConfig[] {
	return skin.tables
		.map((table, tableIdx) => ({ skin, table, tableIdx }))
		.sort((a, b) => a.table.index - b.table.index);
}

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
		patchWikitext(tower.sourceWikitext, tower, edit),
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
	return evaluate(stripDirectives(text)).warnings.map(({ message }) =>
		message.replace("'''Neowbunto''': ", ""),
	);
}

/** `edit` changes results only here so other formulas keep reading the plain ones */
export function shownCells(
	{ skin, table }: TableConfig,
	{ rows, rof }: EngineTable,
	showRof: boolean,
	edit?: EditCell,
): string[][] {
	const cells = (showRof && rof) || rows;
	if (!edit) return cells;
	return cells.map((row, r) =>
		row.map((text, c) => {
			const header = table.headers[c] ?? "";
			return isLiteralCell(table.rows[r][header] ?? "", skin.tower.variables)
				? text
				: edit(text, header);
		}),
	);
}

export function tableRows(headers: string[], cells: string[][]): TableRow[] {
	return cells.map((row) =>
		Object.fromEntries(headers.map((h, c) => [h, cellValue(row[c] ?? "")])),
	);
}

/**
 * Expanded formula text for a read-only cell hover tip.
 * Null if not a formula.
 */
export function formulaSourceTip(
	formula: string,
	tokens: Record<string, string>,
): string | null {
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

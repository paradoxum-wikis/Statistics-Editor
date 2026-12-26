import type Tower from "#lib/towerComponents/tower.js";
import { blankSeIgnore } from "./directives";
import { findTables, type TableData } from "./parser";
import { isLiteralCell } from "./tableCell";
import type { EditCell } from "#lib/utils/globalModifier.js";
import { serializeTable, serializeVariables } from "./serializer";
import {
	getCostValue,
	getDefaultFncKey,
	getEffectiveCostKey,
	getFncValue,
} from "./functions";
import { parseSchema, upgradeSlot } from "./functions";

/**
 * Updates the given source wikitext with data from the Tower instance.
 * Replaces <var> blocks and specific skin tables while preserving other content.
 */
export function patchWikitext(
	sourceWikitext: string,
	tower: Tower,
	edit?: EditCell,
): string {
	const serialized: string[] = [];

	for (const skinName of tower.skinNames) {
		const skin = tower.getSkin(skinName);
		if (!skin) continue;

		const tokens = skin.cellFormulaTokens;
		const editLiteral: EditCell | undefined =
			edit &&
			((text, header) =>
				isLiteralCell(text, skin.formulaTokens) ? edit(text, header) : text);

		const rowsForSerialization = tokens
			? skin.rawRows.map((row, i) => {
					const levelKey = row["Level"]?.toString() ?? "";
					const formulas = tokens[i] ?? (levelKey && tokens[levelKey]);
					return formulas ? { ...row, ...formulas } : row;
				})
			: skin.rawRows;

		serialized[skin.tableIndex] = serializeTable(
			{
				Headers: skin.headers,
				RawHeaders: skin.rawHeaders,
				RawRows: rowsForSerialization,
				MoneyCells: skin.moneyCells,
				RecursionCells: skin.recursionCells,
				RecursionOnlyCells: skin.recursionOnlyCells,
				RecursionTokens: skin.recursionTokens,
				WrapCells: skin.wrapCells,
				WikiCells: skin.wikiCells,
				Name: skin.tableName || "",
			},
			editLiteral,
		);

		for (const extraTable of skin.extraTables)
			serialized[extraTable.index] = serializeExtraTable(
				extraTable,
				editLiteral,
			);
	}

	let text = "";
	let end = 0;
	findTables(blankSeIgnore(sourceWikitext)).forEach((match, index) => {
		if (serialized[index] === undefined) return;
		text += sourceWikitext.slice(end, match.index) + serialized[index];
		end = match.index + match[0].length;
	});

	return patchVariableBlock(
		text + sourceWikitext.slice(end),
		buildVariablesMap(tower),
	);
}

/**
 * Reconstructs the variables map from formula tokens and some funcs.
 *
 * Non-base tabs must not copy unprefixed keys as every tab holds a full `<var>`
 * clone, and later tabs would otherwise overwrite `$COST$`.
 */
function buildVariablesMap(tower: Tower): Record<string, string> {
	const variables: Record<string, string> = {};

	const baseSkinName =
		tower.skinNames.find((n) => !tower.getSkin(n)?.isPvp) || tower.skinNames[0];
	const baseSkin = tower.getSkin(baseSkinName);
	const baseSkinJson = tower.json[tower.name]?.[baseSkinName];

	const preserveTokens = (skin: any, variantOnly = false) => {
		if (!skin?.formulaTokens) return;
		const p = skin.variantPrefix?.toUpperCase();
		for (const [key, val] of Object.entries(skin.formulaTokens)) {
			if (
				/^\$(?:FNC|FSE)-(?:[A-Z0-9]+-)?(?:DETECTION|UPGRADE|UPGRADEICON)(?:-[A-Z])?\$$/.test(
					key,
				)
			)
				continue;
			if (variantOnly) {
				if (!p) continue;
				const inner = key.slice(1, -1).toUpperCase();
				if (
					inner !== p &&
					!inner.startsWith(`${p}-`) &&
					!inner.startsWith(`FNC-${p}-`) &&
					!inner.startsWith(`FSE-${p}-`)
				)
					continue;
			}
			variables[key] = val as string;
		}
	};

	preserveTokens(baseSkin);

	const tokens = baseSkin?.formulaTokens ?? {};
	const meta = getFncValue(tokens, "META") ?? getFncValue(tokens, "CATEGORY");
	if (meta !== undefined) variables["$FSE-META$"] = meta;
	delete variables["$FSE-CATEGORY$"];

	const schema = parseSchema(
		getFncValue(baseSkin?.formulaTokens ?? {}, "SCHEMA"),
	);

	const extractFncArrays = (skinJson: any) => {
		const costs: string[] = [skinJson.Defaults?.Price?.toString() ?? "0"];
		for (const up of skinJson.Upgrades) costs.push(up.Cost?.toString() ?? "0");

		// slots without a row keep what was loaded
		const patchList = (suffix: string, field: "Title" | "Image") => {
			const loaded = skinJson.FormulaTokens[getDefaultFncKey(suffix)]
				.split(";")
				.map((s: string) => s.trim());
			const list = [...loaded];
			for (const up of skinJson.Upgrades) {
				const slot = upgradeSlot(up, schema) - 1;
				const value = up[field] ?? "";
				if (slot >= 0 && value !== (loaded[slot] ?? "")) list[slot] = value;
			}
			return list.join("; ").replace(/[;\s]+$/, "");
		};

		return {
			costStr: costs.join("; "),
			upgradeStr: patchList("UPGRADE", "Title"),
			iconStr: patchList("UPGRADEICON", "Image"),
			detStr: getFncValue(
				skinJson.FormulaTokens,
				"DETECTION",
				skinJson.VariantPrefix,
			)!.trimEnd(),
		};
	};

	const hasDetections = (detStr: string) =>
		detStr.split(";").some((s) => s.trim() !== "");

	const baseFnc = baseSkinJson ? extractFncArrays(baseSkinJson) : null;
	if (baseFnc) {
		if (hasDetections(baseFnc.detStr))
			variables[getDefaultFncKey("DETECTION")] = baseFnc.detStr;
		if (baseFnc.upgradeStr)
			variables[getDefaultFncKey("UPGRADE")] = baseFnc.upgradeStr;
		if (baseFnc.iconStr)
			variables[getDefaultFncKey("UPGRADEICON")] = baseFnc.iconStr;
	}

	for (const skinName of tower.skinNames) {
		if (skinName === baseSkinName) continue;

		const skin = tower.getSkin(skinName);
		if (!skin) continue;

		preserveTokens(skin, true);

		const skinJson = tower.json[tower.name]?.[skinName];
		if (!skinJson) continue;

		const variant = extractFncArrays(skinJson);
		const prefix =
			skin.variantPrefix || skinName.trim().replace(/[^a-zA-Z0-9]+/g, "");
		if (!prefix || !baseFnc) continue;

		if (skin.isPvp && getCostValue(skin.formulaTokens) !== undefined) {
			const costKey = getEffectiveCostKey(skin.formulaTokens, prefix);
			if (
				variant.costStr !== baseFnc.costStr &&
				variables[costKey] === undefined
			)
				variables[costKey] = variant.costStr;
		}

		if (variant.detStr !== baseFnc.detStr && hasDetections(variant.detStr))
			variables[getDefaultFncKey("DETECTION", prefix)] = variant.detStr;

		if (variant.upgradeStr !== baseFnc.upgradeStr)
			variables[getDefaultFncKey("UPGRADE", prefix)] = variant.upgradeStr;

		if (variant.iconStr !== baseFnc.iconStr)
			variables[getDefaultFncKey("UPGRADEICON", prefix)] = variant.iconStr;
	}

	return variables;
}

function patchVariableBlock(
	text: string,
	variables: Record<string, string>,
): string {
	const startTag = "<var>";
	const endTag = "</var>";
	const startIndex = text.indexOf(startTag);
	const endIndex = text.indexOf(endTag);

	if (startIndex === -1 || endIndex === -1) {
		return serializeVariables(variables) + "\n\n" + text;
	}

	const oldBlock = text.substring(startIndex + startTag.length, endIndex);
	const orderedVars: Record<string, string> = {};

	for (const [, key] of oldBlock.matchAll(/^\s*([^=\s]+)\s*=/gm)) {
		if (key in variables) {
			orderedVars[key] = variables[key];
		} else if (key === "$FSE-CATEGORY$" && "$FSE-META$" in variables) {
			orderedVars["$FSE-META$"] = variables["$FSE-META$"];
		} else if (key.startsWith("$FNC-")) {
			const fse = "$FSE-" + key.slice(5);
			if (fse in variables) orderedVars[fse] = variables[fse];
		}
	}

	Object.assign(orderedVars, variables);
	const newBlock = serializeVariables(orderedVars);
	return (
		text.substring(0, startIndex) +
		newBlock +
		text.substring(endIndex + endTag.length)
	);
}

function serializeExtraTable(
	table: TableData & {
		cellFormulaTokens?: Record<string, Record<string, string>>;
	},
	edit?: EditCell,
): string {
	const tokens = table.cellFormulaTokens;

	if (!tokens) {
		return serializeTable(
			{
				Headers: table.headers,
				RawHeaders: table.rawHeaders,
				RawRows: table.rows,
				MoneyCells: table.moneyCells,
				RecursionCells: table.recursionCells,
				RecursionOnlyCells: table.recursionOnlyCells,
				RecursionTokens: table.recursionTokens,
				WrapCells: table.wrapCells,
				WikiCells: table.wikiCells,
				Name: table.name || "",
			},
			edit,
		);
	}

	const rows = table.rows.map((row, i) => {
		const levelKey = row["Level"]?.toString() ?? "";
		const formulas = tokens[i] ?? (levelKey && tokens[levelKey]);
		return formulas ? { ...row, ...formulas } : row;
	});

	return serializeTable(
		{
			Headers: table.headers,
			RawHeaders: table.rawHeaders,
			RawRows: rows,
			MoneyCells: table.moneyCells,
			RecursionCells: table.recursionCells,
			RecursionOnlyCells: table.recursionOnlyCells,
			RecursionTokens: table.recursionTokens,
			WrapCells: table.wrapCells,
			WikiCells: table.wikiCells,
			Name: table.name || "",
		},
		edit,
	);
}

import type { EditCell } from "#lib/utils/globalModifier.js";
import type SkinData from "#lib/towerComponents/skinData.js";
import type Tower from "#lib/towerComponents/tower.js";
import { blankSeIgnore } from "./directives";
import { findTables } from "./parser";
import { serializeTable, serializeVariables } from "./serializer";
import { isLiteralCell } from "./tableCell";
import { getDefaultFncKey, getFncValue } from "./functions";

/**
 * Updates the given source wikitext with data from the Tower instance.
 * Replaces <var> blocks and specific skin tables while preserving other content.
 */
export function patchWikitext(
	sourceWikitext: string,
	tower: Tower,
	edit?: EditCell,
): string {
	const editLiteral: EditCell | undefined =
		edit &&
		((text, header) =>
			isLiteralCell(text, tower.variables) ? edit(text, header) : text);

	const serialized: string[] = [];
	for (const skin of Object.values(tower.skins)) {
		for (const table of skin.tables)
			serialized[table.index] = serializeTable(table, editLiteral);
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

const LIST_KEY =
	/^\$(?:FNC|FSE)-(?:[A-Z0-9]+-)?(?:DETECTION|UPGRADE|UPGRADEICON)(?:-[A-Z])?\$$/;

function buildVariablesMap(tower: Tower): Record<string, string> {
	const variables = Object.fromEntries(
		Object.entries(tower.variables).filter(([key]) => !LIST_KEY.test(key)),
	);

	const meta =
		getFncValue(variables, "META") ?? getFncValue(variables, "CATEGORY");
	if (meta !== undefined) variables["$FSE-META$"] = meta;
	delete variables["$FSE-CATEGORY$"];

	const skins = Object.values(tower.skins);
	const base = skins.find((skin) => !skin.isPvp) ?? skins[0];
	const lists = (skin: SkinData) => ({
		DETECTION: skin.detectionText.trimEnd(),
		UPGRADE: skin.titles.join("; ").replace(/[;\s]+$/, ""),
		UPGRADEICON: skin.images.join("; ").replace(/[;\s]+$/, ""),
	});
	const shared = lists(base);

	for (const skin of [base, ...skins.filter((skin) => skin !== base)]) {
		const prefix = skin === base ? undefined : skin.variantPrefix;
		if (prefix === "") continue;
		for (const [suffix, text] of Object.entries(lists(skin))) {
			if (!/[^;\s]/.test(text)) continue;
			if (prefix && text === shared[suffix as keyof typeof shared]) continue;
			variables[getDefaultFncKey(suffix, prefix)] = text;
		}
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

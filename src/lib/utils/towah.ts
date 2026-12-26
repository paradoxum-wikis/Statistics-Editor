import type Tower from "#lib/towerComponents/tower.js";
import type SkinData from "#lib/towerComponents/skinData.js";
import { mkCellKey } from "#lib/neowtext/directives.js";
import {
	buildActiveSkinTables,
	tableRows,
	towerPage,
} from "#lib/towerTable.js";
import { toDisplayNumber } from "#lib/utils/format.js";

/**
 * Returns the skins that should be updated when the user edits a value.
 * - If the current skin is PVP, only that skin is targeted.
 * - Otherwise, all non PVP skins are targeted.
 */
export function getTargetSkins(
	tower: Tower,
	currentSkin: SkinData,
): SkinData[] {
	if (currentSkin.isPvp) {
		return [currentSkin];
	}
	return tower.skinNames
		.map((name) => tower.getSkin(name))
		.filter((skin): skin is SkinData => !!skin && !skin.isPvp);
}

export function collectCompareValues(tower: Tower): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	if (!tower.skinNames.length) return out;
	const page = towerPage(tower);
	for (const skinName of tower.skinNames) {
		for (const config of buildActiveSkinTables(tower, skinName)!
			.orderedTables) {
			const rows = tableRows(config.headers, page.tables[config.index].rows);
			rows.forEach((row, r) => {
				for (const header of config.headers)
					out[mkCellKey(skinName, config.tableIdx, r, header)] =
						header === "Level" ? r : row[header];
			});
		}
	}
	return out;
}

export function changedValues(
	baseline: Record<string, unknown>,
	current: Record<string, unknown>,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(baseline)) {
		const was = toDisplayNumber(value, false);
		const is = toDisplayNumber(current[key], false);
		if (was != null && is != null && Math.abs(is - was) >= 1e-9)
			out[key] = value;
	}
	return out;
}

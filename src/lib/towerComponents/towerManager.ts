import Tower from "./tower";
import { towerNames } from "./towers";
import { fetchTowerWiki } from "#lib/services/fetchTowerWiki.js";
import { parseWikitext, duplicateTableHeaders } from "#lib/neowtext/parser.js";
import { patchWikitext } from "#lib/neowtext/patcher.js";
import {
	clearProfileWikiOverrides,
	clearTowerWikiOverrides,
	clearWikiOverride,
	loadEffectiveWikitext,
	setWikiOverride,
} from "#lib/neowtext/wikiSource.js";
import { settingsStore } from "#lib/stores/settings.svelte.js";
import {
	getCustomTowers,
	isCustomTower,
	removeCustomTower,
} from "./customTowers";
import {
	embedSeDirectives,
	extractDirectives,
	stripSeMeta,
} from "#lib/neowtext/directives.js";

const wikitextFiles = import.meta.glob("./towers/*.wiki", {
	query: "?raw",
	import: "default",
});

const wikiFileByLower = new Map(
	Object.keys(wikitextFiles).map((path) => {
		const base = path.slice("./towers/".length, -".wiki".length);
		return [base.toLowerCase(), path] as const;
	}),
);

export default class TowerManager {
	towerNames: string[] = [];
	towers: { [name: string]: Tower } = {};

	constructor(
		public dataKey: string | null,
		private debug: () => boolean = () => false,
	) {}

	static getProfiles(): string[] {
		if (typeof localStorage === "undefined") return ["Default"];
		try {
			const profiles = JSON.parse(
				localStorage.getItem("tds_profiles") || '["Default"]',
			);
			return Array.isArray(profiles) ? profiles : ["Default"];
		} catch (e) {
			if (settingsStore.debugMode) console.error("[TowerManager] profiles", e);
			return ["Default"];
		}
	}

	static addProfile(name: string): void {
		if (typeof localStorage === "undefined") return;
		const profiles = this.getProfiles();
		if (!profiles.includes(name)) {
			localStorage.setItem("tds_profiles", JSON.stringify([...profiles, name]));
		}
	}

	static deleteProfile(name: string): void {
		if (typeof localStorage === "undefined" || name === "Default") return;
		const profiles = this.getProfiles().filter((p) => p !== name);
		localStorage.setItem("tds_profiles", JSON.stringify(profiles));
		clearProfileWikiOverrides(name);
	}

	static resetProfile(name: string): void {
		if (typeof localStorage === "undefined") return;
		clearProfileWikiOverrides(name);
	}

	/**
	 * Generates the wikitext for the given tower without saving it
	 * to storage or updating the source overrider.
	 * Useful for "unsaved changes" previews.
	 */
	generateWikitext(tower: Tower): string | null {
		const src = tower.sourceWikitext;
		if (!src) return null;
		try {
			return patchWikitext(stripSeMeta(src), tower);
		} catch (err) {
			console.error(
				`[TowerManager] Failed to generate wikitext for ${tower.name}:`,
				err,
			);
			return null;
		}
	}

	saveTower(
		tower: Tower,
		diffBaseline: Record<string, unknown> = {},
		memo = "",
	): string | null {
		if (this.debug())
			console.log(`[TowerManager] saveTower called for ${tower.name}`);
		const profile = this.dataKey;
		if (!profile) return null;

		const src = tower.sourceWikitext;
		if (!src) return null;

		const patched = patchWikitext(stripSeMeta(src), tower);
		if (!patched) return null;

		const withDirectives = embedSeDirectives(patched, {
			memo,
			baseline: diffBaseline,
		});
		if (this.debug())
			console.log(
				`[TowerManager] Patched wikitext length: ${withDirectives.length}`,
			);
		setWikiOverride(profile, tower.name, withDirectives);
		Object.assign(tower, {
			sourceWikitext: withDirectives,
			wikitextSource: "override",
			diffBaseline,
			editorMemo: memo,
		});
		return withDirectives;
	}

	clearCache(name: string): void {
		name = name.trim().toLowerCase();
		if (this.debug()) console.log(`[TowerManager] clearing cache for ${name}`);
		if (this.towers[name]) delete this.towers[name];
	}

	resetTower(name: string): void {
		if (!this.dataKey) return;
		name = name.trim().toLowerCase();

		clearWikiOverride(this.dataKey ?? "Default", name);
		this.clearCache(name);
	}

	deleteTower(name: string): void {
		name = name.trim().toLowerCase();
		if (!isCustomTower(name)) return;

		removeCustomTower(name);
		clearTowerWikiOverrides(name);
		this.clearCache(name);
		this.towerNames = this.towerNames.filter((n) => n.toLowerCase() !== name);
	}

	async getTower(
		name: string,
		opts?: { wikitext?: string; ephemeral?: boolean },
	): Promise<Tower | null> {
		const requested = name.trim();
		if (!requested) return null;
		const lower = requested.toLowerCase();
		const ephemeral = opts?.ephemeral === true;
		if (!ephemeral && this.towers[lower]) {
			if (this.debug())
				console.log(`[TowerManager] Returning cached tower for ${requested}`);
			return this.towers[lower];
		}

		if (this.debug())
			console.log(`[TowerManager] Loading tower ${requested} (no cache)`);

		const wikiPath = wikiFileByLower.get(lower);
		const wikitextLoader = wikiPath ? wikitextFiles[wikiPath] : undefined;
		const custom = isCustomTower(requested);
		if (!wikitextLoader && !custom && opts?.wikitext === undefined) return null;

		name = wikiPath
			? wikiPath.slice("./towers/".length, -".wiki".length)
			: (getCustomTowers().find((n) => n.toLowerCase() === lower) ?? requested);

		let currentSource = "";
		let currentText = "";
		let factoryDrift = false;
		let tower = new Tower(name);

		const countVarBlocks = (source: string): number =>
			(source.match(/<var\b[^>]*>[\s\S]*?<\/var>/gi) || []).length;

		try {
			const loadBase = async () => {
				if (custom) return "";

				try {
					if (wikitextLoader) {
						const loaded = await wikitextLoader();
						if (loaded) return loaded as string;
					}
				} catch (e) {
					console.warn("[TowerManager] Loader failed:", e);
				}

				try {
					const wikiText = await fetchTowerWiki(name);
					if (wikiText) {
						if (this.debug())
							console.log(
								`[TowerManager] Fetched wikitext from TDS Wiki for ${name} as fallback`,
							);
						return wikiText;
					}
				} catch (err) {
					console.warn(
						`[TowerManager] Failed to fetch from TDS Wiki for ${name}:`,
						err,
					);
				}

				return "";
			};

			if (opts?.wikitext !== undefined) {
				currentSource = "override";
				currentText = opts.wikitext;
			} else {
				const loaded = await loadEffectiveWikitext(
					this.dataKey ?? "Default",
					name,
					loadBase,
				);
				currentSource = loaded.source;
				currentText = loaded.text;
				factoryDrift = loaded.factoryDrift === true;
			}
			const parsed = parseWikitext(currentText);
			if (this.debug()) {
				console.log(`[TowerManager] Using wikitext source: ${currentSource}`);
				console.log("[TowerManager] Wikitext diagnostics:", {
					hasVarOpenTag: /<var\b/i.test(currentText),
					hasVarCloseTag: /<\/var>/i.test(currentText),
					varBlockCount: countVarBlocks(currentText),
					preview: currentText.slice(0, 300),
				});
				console.log("[TowerManager] Parsed Variables:", parsed.variables);
			}

			tower = new Tower(name, parsed.variables, parsed.tabs);
			tower.sourceIssues = Object.entries(parsed.tabs).flatMap(
				([tabName, tables]) =>
					tables.flatMap((table) => {
						const duplicates = duplicateTableHeaders(table.headers);
						if (!duplicates.length) return [];
						const where = table.name ? `${tabName} / ${table.name}` : tabName;
						return [
							`Duplicate column header${duplicates.length > 1 ? "s" : ""} in ${where}: ${duplicates
								.map((h) => `"${h}"`)
								.join(", ")}`,
						];
					}),
			);
		} catch (err) {
			console.error("Failed to load wikitext for", name, ":", err);
		}

		const { baseline: diffBaseline, memo } = extractDirectives(currentText);
		if (this.debug())
			console.log(
				`[TowerManager] Loaded effective wikitext from ${currentSource}, length: ${currentText.length}, se-diff cells: ${Object.keys(diffBaseline).length}, se-memo chars: ${memo.length}`,
			);
		Object.assign(tower, {
			sourceWikitext: currentText,
			wikitextSource: currentSource,
			factoryDrift,
			diffBaseline,
			editorMemo: memo,
		});
		if (!ephemeral) this.towers[lower] = tower;
		return tower;
	}

	async getTowerNames(refresh = false): Promise<string[]> {
		if (!refresh && this.towerNames.length) return this.towerNames;
		const custom = getCustomTowers();
		return (this.towerNames = [...new Set([...towerNames, ...custom])].sort());
	}
}

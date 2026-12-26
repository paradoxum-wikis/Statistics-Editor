import type { EnginePage } from "#lib/neowtext/engine/index.js";
import type { TableData } from "#lib/neowtext/parser.js";
import SkinData from "./skinData";

class Tower {
	skins: Record<string, SkinData> = {};
	sourceIssues: string[] = [];
	sourceWikitext = "";
	pages = new Map<string, EnginePage>();

	constructor(
		public name: string,
		public variables: Record<string, string> = {},
		tabs: Record<string, TableData[]> = {},
	) {
		for (const [tab, tables] of Object.entries(tabs))
			this.skins[tab] = new SkinData(this, tab, tables);
	}

	get skinNames(): string[] {
		return Object.keys(this.skins);
	}

	get isMalformed(): boolean {
		return !this.skinNames.length || this.sourceIssues.length > 0;
	}

	getSkin(skinName: string): SkinData | undefined {
		return this.skins[skinName];
	}

	/** A new object so that Svelte sees the change */
	setVariable(key: string, value: string) {
		this.variables = { ...this.variables, [key]: value };
	}
}

export default Tower;

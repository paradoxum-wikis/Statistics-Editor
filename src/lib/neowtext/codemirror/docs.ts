import {
	deprecatedFn,
	FNC_NAMES,
	FSE_NAMES,
	type DollarRef,
	type SeDirective,
} from "./tokens";

const HELP_PAGE = "https://tds.wiki/w/Help:Neowtext";

const FNC: Record<string, string> = {
	COST: "An array of upgrade costs for each level starting from Level 0 (e.g., 8250; 3250; 7500). Declaring this shows the Costs sidebar in the Statistics Editor. $FNC-TOTALPRICE$ sums it.",
	BRANCH:
		"An array of table names to indicate which table corresponds to which upgrade branch, depending on the branch's declaration order on the schema.",
	INDEX:
		"By default, tables are indexed by their first column. Override that column; supports numbers, ranges (1-3), and inclusive or (1/3A).",
	RECURSION:
		"Copy-down: stores the cell's other content and injects it into later cells in the column that contain $FNC-RECURSION$. The chain breaks at the first cell without the tag.",
	ROFBUG: `Specifies which columns should calculate with the current Rate of Fire bug in mind.
• ROFBUG: The latest Rate of Fire bug, currently pinned as Modern.
• ROFBUG-2019: Pre-Overhaul Rate of Fire bug.
• ROFBUG-2020: Overhaul Rate of Fire bug.
• ROFBUG-2022: Modern Rate of Fire bug.
Later declarations take priority.`,
	SCHEMA:
		"Overrides the default order of any functions that use a level schema, such as UPGRADE. Use N for the trunk.",
	STRICT:
		"Keeps the name of a variable that fails as a formula instead of showing its text. Applies to the whole page whatever its value is.",
	TOTALPRICE:
		"Sums $FNC-COST$ from level 0 up to the current level. Supports @N and @N@branch pins; trunk is assumed if no branch is given.",
};

const FSE: Record<string, string> = {
	CATEGORY: `Category on the Statistics Editor home page (e.g., Golden Perks). "Custom" if empty.`,
	DETECTION:
		"A 3-item array of levels where the tower gains Hidden, Lead, and Flying. Empty is a passthrough; -1 means never. Each SCHEMA split path adds 3 more slots. All values start at -1.",
	META: 'Category and image on the Statistics Editor home page (e.g., Evolved; File:DefaultOperator0.png). "Custom" if empty.',
	UPGRADE: `An array of upgrade titles starting from Level 1 (e.g., Radar; Stronger Ammunition; Dual Turret).
Respects SCHEMA.`,
	UPGRADEICON: `An array of image filenames or Roblox asset IDs for upgrade icons starting from Level 1 (e.g., File:Radar.png; File:Turret3.png).
Respects SCHEMA.`,
};

const TOTAL = `For any variable: $FNC-TOTAL-NAME$ sums $NAME$ from level 0 up to the current level. Works with a semicolon array or a formula / #expr. Supports @N and @N@branch pins.`;

const DOT =
	"Pull a column from a specific table (Table.Column). Untitled tables inherit the Regular title in the same position. Supports @N and @N@branch pins.";

const VAR = `Declare in a <var> block as $Name$ = value. A name without the dollar syntax will be treated as a table column if it matches one.
A semicolon-separated list of numbers is an array. Bare $Name$ is the element at the current level with respect to SCHEMA. $Name@N$ pins a level; $Name@N@branch$ pins a branch. A non-numeric semicolon list renders as the whole text unless pinned.`;

export function helpHash(ref: DollarRef): string {
	if (ref.kind === "var" && ref.base.includes(".")) return "Dot_Notation";
	if (ref.kind === "fnc") {
		const name = ref.name!.toUpperCase();
		if (name.startsWith("TOTAL-") && name !== "TOTALPRICE") return "TOTAL";
		if (name.startsWith("ROFBUG")) return "ROFBUG";
		if (FNC_NAMES.has(name) || deprecatedFn(ref)) return name;
		return "FNC";
	}
	if (ref.kind === "fse") {
		return FSE_NAMES.has(ref.name!.toUpperCase())
			? ref.name!.toUpperCase()
			: "FSE";
	}
	return "Variables";
}

export function helpLink(hash: string): string {
	return `${HELP_PAGE}#${hash}`;
}

export function describeRef(ref: DollarRef): string {
	if (ref.empty) return "Empty $...$.";
	if (ref.pinError) return ref.pinError;
	if ((ref.kind === "fnc" || ref.kind === "fse") && ref.name) {
		const upper = ref.name.toUpperCase();
		if (
			ref.kind === "fnc" &&
			upper.startsWith("TOTAL-") &&
			upper !== "TOTALPRICE"
		) {
			return TOTAL;
		}
		if (ref.kind === "fnc" && upper.startsWith("ROFBUG")) return FNC.ROFBUG;
		const text =
			ref.kind === "fse"
				? FSE[upper]
				: (FNC[upper] ?? (deprecatedFn(ref) ? FSE[upper] : undefined));
		if (!text) return `Unknown ${ref.prefix}.`;
		return ref.tab
			? `${text}\nTab-scoped; inherits the unprefixed value if unset.`
			: text;
	}
	if (ref.kind === "var" && ref.base.includes(".")) return DOT;
	return VAR;
}

export function kindLabel(ref: DollarRef): string {
	const extra =
		(ref.tab ? ` · ${ref.tab}` : "") +
		(ref.pinLevel !== undefined
			? ` · @${ref.pinLevel}${ref.pinBranch ? `@${ref.pinBranch}` : ""}`
			: "");
	if (ref.kind === "fnc") return "Function" + extra;
	if (ref.kind === "fse") return "Function Statistics Editor" + extra;
	if (ref.kind === "var" && ref.base.includes("."))
		return "Dot Notation" + extra;
	return "Variable";
}

const IGNORE = `Skips a region so the Statistics Editor does not parse it. The wiki still renders whatever is inside.
• @se-ignore: opening
• @/se-ignore: closing
• @se-ignore/: self-closing, this one line`;

const DIR: Record<"se-diff" | "se-memo", string> = {
	"se-diff":
		"Stores a JSON snapshot of changed cells so the editor can show a difference against a saved baseline.",
	"se-memo":
		"Stores the editor memo as JSON in the source. Adjacent @se-memo comments are concatenated if the payload is large.",
};

export function describeDirective(dir: SeDirective): string {
	if (dir.name === "se-diff" || dir.name === "se-memo") return DIR[dir.name];
	return IGNORE;
}

export function directiveHelpHash(dir: SeDirective): string {
	if (dir.name === "se-diff") return "diff";
	if (dir.name === "se-memo") return "memo";
	return "ignore";
}

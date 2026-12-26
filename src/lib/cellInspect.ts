import { formulaSourceTip } from "#lib/towerTable.js";
import { parseRef } from "#lib/neowtext/codemirror/tokens.js";
import { getFncValue } from "#lib/neowtext/functions/index.js";
import { getCostKeys } from "#lib/neowtext/functions/keys.js";
import {
	buildBranchMap,
	getSchemaIndex,
	isNumericArrayBody,
	parseLevelBranch,
	parseLevelNumber,
	parseSchema,
	resolveBranchSpec,
	schemaIndexToLevel,
} from "#lib/neowtext/functions/schema.js";
import { normalizeColumnKey, stripRefs } from "#lib/utils/format.js";

export type CellVarKind = "array" | "scalar" | "formula" | "ref";

export type CellVar = {
	token: string;
	def: string;
	kind: CellVarKind;
	parts?: string[];
	slotLabels?: string[];
	slot?: number;
	pin?: string;
};

export type CellInspection = {
	vars: CellVar[];
	inputs: string[];
};

function slotLabelAt(schema: string[] | null, idx: number): string {
	if (idx < 0) return "?";
	const { level, branch } = schemaIndexToLevel(schema, idx);
	return idx === 0 ? "Base" : `Upg ${level}${schema ? branch : ""}`;
}

function arraySlotIndex(
	tokens: Record<string, string>,
	levelVal: string,
	variantPrefix?: string,
): { schema: string[] | null; idx: number } {
	const schema = parseSchema(getFncValue(tokens, "SCHEMA"));
	const branch = resolveBranchSpec(
		parseLevelBranch(levelVal),
		buildBranchMap(tokens, variantPrefix),
	);
	return {
		schema,
		idx: getSchemaIndex(schema, parseLevelNumber(levelVal), branch),
	};
}

function classifyVar(
	token: string,
	def: string,
	tokens: Record<string, string>,
	levelVal: string,
	variantPrefix?: string,
): CellVar {
	const stripped = stripRefs(def).trim();
	if (/<ref\b/i.test(def) && !stripped) return { token, def, kind: "ref" };

	if (stripped.includes(";") && isNumericArrayBody(stripped)) {
		const { schema, idx } = arraySlotIndex(tokens, levelVal, variantPrefix);
		const parts = stripped.split(";").map((s) => s.trim());
		return {
			token,
			def,
			kind: "array",
			parts,
			slotLabels: parts.map((_, i) => slotLabelAt(schema, i)),
			slot: idx >= 0 && idx < parts.length ? idx : undefined,
		};
	}

	if (/^-?[\d.,]+$/.test(stripped)) return { token, def, kind: "scalar" };

	return { token, def, kind: "formula" };
}

const VAR_RE = /\$([^$]+)\$/g;

function escapeRe(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseOcc(inner: string): {
	token: string;
	pin?: string;
	levelVal?: string;
} {
	const m = inner.match(/^([^@]+)(?:@(\d+)(?:@(.+))?)?$/);
	if (!m) return { token: `$${inner.split("@")[0]}$` };
	if (m[2] === undefined) return { token: `$${m[1]}$` };
	const pin = m[3] ? `@${m[2]}@${m[3]}` : `@${m[2]}`;
	return { token: `$${m[1]}$`, pin, levelVal: `${m[2]}${m[3] ?? ""}` };
}

function followSpecial(
	token: string,
	tokens: Record<string, string>,
	variantPrefix?: string,
): string | undefined {
	const ref = parseRef(0, token.length, token.slice(1, -1));
	if (ref.kind !== "fnc" && ref.kind !== "fse") return;
	const rest = ref.name!;
	if (/^TOTALPRICE$/i.test(rest) || /^TOTAL-COST$/i.test(rest))
		return getCostKeys(variantPrefix).find((k) => tokens[k] !== undefined);
	const total = rest.match(/^TOTAL-(.+)$/i);
	if (!total) return;
	const name = total[1];
	return [
		variantPrefix && `$${variantPrefix}-${name}$`,
		`$${name}$`,
		`$FNC-${name}$`,
		variantPrefix && `$FNC-${variantPrefix}-${name}$`,
	].find((k): k is string => !!k && tokens[k] !== undefined);
}

function collectVars(
	text: string,
	tokens: Record<string, string>,
	levelVal: string,
	variantPrefix?: string,
): CellVar[] {
	const vars: CellVar[] = [];
	const seen = new Set<string>();
	const visit = (src: string, depth: number, allowPin: boolean) => {
		if (depth > 6) return;
		for (const m of src.matchAll(VAR_RE)) {
			const occ = parseOcc(m[1]);
			let token = occ.token;
			let slotLevel = levelVal;
			let pin = allowPin ? occ.pin : undefined;
			if (typeof tokens[token] !== "string") {
				const mapped = followSpecial(token, tokens, variantPrefix);
				if (!mapped) continue;
				token = mapped;
				pin = undefined;
				slotLevel = levelVal;
			} else if (pin && occ.levelVal) {
				slotLevel = occ.levelVal;
			}
			if (seen.has(token) || typeof tokens[token] !== "string") continue;
			seen.add(token);
			const v = classifyVar(
				token,
				tokens[token],
				tokens,
				slotLevel,
				variantPrefix,
			);
			if (pin) v.pin = pin;
			vars.push(v);
			if (v.kind === "formula") visit(v.def, depth + 1, false);
		}
	};
	visit(text, 0, true);
	return vars;
}

const QUALIFIED_NAME_RE = /\b[A-Za-z][A-Za-z0-9_ ]*\.[A-Za-z0-9_ ]+/g;

/**
 * Column headers referenced by an expanded formula, longest-first greedy
 * so e.g. "Total Cost" wins over "Cost".
 */
export function collectInputs(text: string, headers: string[]): string[] {
	const cleaned = text.replace(QUALIFIED_NAME_RE, " ");
	const spans: [number, number][] = [];
	const found = new Map<string, number>();

	for (const header of headers) {
		const name = normalizeColumnKey(header);
		if (!name || name.toLowerCase() === "level") continue;
		const re = new RegExp(`\\b${escapeRe(name)}\\b`, "gi");
		for (const m of cleaned.matchAll(re)) {
			const start = m.index!;
			const end = start + m[0].length;
			if (spans.some(([a, b]) => start < b && a < end)) continue;
			spans.push([start, end]);
			if (!found.has(name)) found.set(name, start);
		}
	}

	return [...found.keys()].sort((a, b) => found.get(a)! - found.get(b)!);
}

export function inspectCell(
	source: string,
	tokens: Record<string, string>,
	headers: string[],
	levelVal: string,
	variantPrefix?: string,
): CellInspection {
	return {
		vars: collectVars(source, tokens, levelVal, variantPrefix),
		inputs: collectInputs(formulaSourceTip(source, tokens) ?? "", headers),
	};
}

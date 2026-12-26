import type Tower from "./tower";
import type { TableData } from "#lib/neowtext/parser.js";
import { normalizeColumnKey } from "#lib/utils/format.js";
import {
	buildBranchMap,
	type DetectionFlags,
	type DetectionType,
	effectiveDetectionStart,
	extractDetectionGains,
	gainsToDetectArray,
	getDefaultFncKey,
	getEffectiveFncKey,
	getFncValue,
	getSchemaIndex,
	parseDetectionArray,
	parseSchema,
	rowLevel,
	schemaBranches,
	serializeDetectionFlags,
} from "#lib/neowtext/functions/index.js";

export type LevelRow = {
	level: string;
	slot: number;
	tableIdx: number;
	rowIdx: number;
};

class SkinData {
	isPvp: boolean;
	variantPrefix: string;
	/** The Level table comes first since @se-diff keys count from it */
	tables: TableData[];
	base?: LevelRow;
	upgrades: LevelRow[] = [];
	/** The base has no slot so upgrade 1 comes first */
	titles: string[];
	images: string[];
	detections: DetectionFlags[];
	detectionText: string;

	constructor(
		public tower: Tower,
		public name: string,
		tables: TableData[],
	) {
		this.isPvp = /pvp/i.test(name);
		this.variantPrefix = name.replace(/[^a-zA-Z0-9]+/g, "");

		const main = tables.find((t) => t.headers.includes("Level")) ?? tables[0];
		this.tables = [main, ...tables.filter((t) => t !== main)];

		const schema = this.getSchema();
		const branches = buildBranchMap(tower.variables, this.variantPrefix);
		for (const [tableIdx, table] of this.tables.entries()) {
			const branch = tableIdx ? branches[normalizeColumnKey(table.name)] : "";
			if (branch === undefined) continue;
			table.branchSuffix = branch;

			for (const [rowIdx, row] of table.rows.entries()) {
				const level = rowLevel(row);
				if (branch && !(level > 0)) continue;
				const at = {
					level: `${row.Level ?? rowIdx}${branch}`,
					slot: Number.isNaN(level)
						? -1
						: getSchemaIndex(schema, level, branch),
					tableIdx,
					rowIdx,
				};
				if (level === 0) this.base = at;
				else this.upgrades.push(at);
			}
		}

		this.titles = this.#list("UPGRADE");
		this.images = this.#list("UPGRADEICON");
		const detections = this.#list("DETECTION");
		this.detections = parseDetectionArray(
			detections,
			schema,
			schema?.length ?? 1 + Math.max(0, ...this.upgrades.map((u) => u.slot)),
		);
		this.detectionText =
			tower.variables[getDefaultFncKey("DETECTION", this.variantPrefix)] ??
			detections.join("; ");
	}

	#list(suffix: string): string[] {
		const [own, shared] = [this.variantPrefix, undefined].map((prefix) =>
			(getFncValue(this.tower.variables, suffix, prefix) || "")
				.split(";")
				.map((part) => part.trim()),
		);
		return Array.from(
			{ length: Math.max(own.length, shared.length) },
			(_, i) => own[i] || shared[i] || "",
		);
	}

	setCost(slot: number, value: number): void {
		const { variables } = this.tower;
		const prefix = this.isPvp ? this.variantPrefix : undefined;
		const costs = (getFncValue(variables, "COST", prefix) || "")
			.split(";")
			.map((part) => part.trim());
		costs[slot] = String(value);
		this.tower.setVariable(
			prefix
				? getDefaultFncKey("COST", prefix)
				: getEffectiveFncKey(variables, "COST"),
			costs.join("; "),
		);
	}

	getSchema(): string[] | null {
		return parseSchema(getFncValue(this.tower.variables, "SCHEMA"));
	}

	getDetectionGains(): Record<string, Partial<Record<DetectionType, number>>> {
		return extractDetectionGains(this.detections, this.getSchema());
	}

	getEffectiveDetectionStart(
		type: DetectionType,
		branch: string,
	): number | null {
		return effectiveDetectionStart(
			this.detections,
			this.getSchema(),
			branch,
			type,
		);
	}

	setDetectionStart(
		type: DetectionType,
		branch: string,
		startLevel: number | null,
	) {
		const schema = this.getSchema();
		const gains = this.getDetectionGains();
		const own = gains[branch || schemaBranches(schema)[0]];
		if (startLevel === null) delete own[type];
		else own[type] = startLevel;

		// unmapped levels (like wrong letter) are dropped by parseDetectionArray
		this.detections = parseDetectionArray(
			gainsToDetectArray(gains, schema).split(";"),
			schema,
			this.detections.length,
		);
		this.detectionText = serializeDetectionFlags(this.detections, schema);
	}
}
export default SkinData;

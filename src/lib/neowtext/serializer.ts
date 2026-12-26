import type { EditCell } from "#lib/utils/globalModifier.js";
import type { TableData } from "./parser";

export function serializeTable(
	{ name, headers, rawHeaders, rows }: TableData,
	edit?: EditCell,
): string {
	const lines = [`{| class="wikitable stats-table"`];
	if (name) lines.push(`! colspan="${headers.length}" |${name}`, "|-");
	lines.push(`! ${rawHeaders.join(" !! ")}`);
	for (const row of rows) {
		const cells = headers.map((h) => {
			const text = row[h] ?? "";
			return edit ? edit(text, h) : text;
		});
		lines.push("|-", `| ${cells.join(" || ")}`);
	}
	lines.push("|}");
	return lines.join("\n");
}

export function serializeVariables(variables: Record<string, string>): string {
	const lines: string[] = [];
	lines.push("<var>");

	for (const [key, val] of Object.entries(variables)) {
		lines.push(`${key} = ${val}`);
	}

	lines.push("</var>");
	return lines.join("\n");
}

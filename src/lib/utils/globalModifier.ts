import {
	columnKeysEqual,
	formatNumber,
	parseNumeric,
} from "#lib/utils/format.js";

export type GlobalModifierEntry = {
	column: string;
	delta: number;
	percent: number;
	enabled: boolean;
};

export type EditCell = (text: string, header: string) => string;

const FIRST_NUMBER = /^((?:{{[^|{}]+\|)?\s*)([-+]?[\d,]*\.?\d+)/;

export function cellModifier(
	entries: GlobalModifierEntry[],
): EditCell | undefined {
	const active = entries.filter((e) => e.enabled && (e.delta || e.percent));
	if (!active.length) return;

	return (text, header) => {
		if (header === "Level") return text;
		const own = active.filter((e) => columnKeysEqual(e.column, header));
		if (!own.length) return text;
		return text.replace(
			FIRST_NUMBER,
			(_, before, n) =>
				before +
				formatNumber(
					own.reduce(
						(n, e) => n * (1 + e.percent / 100) + e.delta,
						parseNumeric(n),
					),
				),
		);
	};
}

import { evaluateExpr } from "mediawiki-expr";
import neowbunto from "./neowbunto.js";

export type { EnginePage, EngineTable } from "./neowbunto.js";

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 });

const expr = (text: string) => String(evaluateExpr(text));

// one object for all pages since the engine remembers #expr results by it
const frame = {
	callParserFunction: ({ args }: { args: string[] }) => expr(args[0]),
	preprocess: (text: string) =>
		text
			.replace(/\{\{#expr:(.*?)\}\}/gs, (_, body) => expr(body))
			.replace(/\{\{formatnum:(.*?)\}\}/gs, (_, text) =>
				text.replace(/\d+/, (int: string) => number.format(+int)),
			),
};

export const { evaluate } = neowbunto({
	getCurrentFrame: () => frame,
	language: {
		getContentLanguage: () => ({
			formatNum: (n: number) => number.format(n),
		}),
	},
	text: {
		nowiki: (text: string) => text,
		unstripNoWiki: (text: string) => text,
	},
});

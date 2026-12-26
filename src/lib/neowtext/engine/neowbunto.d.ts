export type EngineTable = {
	title: string;
	headers: string[];
	rows: string[][];
	rof?: string[][];
};

export type EnginePage = {
	tables: EngineTable[];
	warnings: string[];
};

export default function neowbunto(mw: object): {
	evaluate(text: string, digits?: 2 | 10): EnginePage;
};

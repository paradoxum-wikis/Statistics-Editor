export type EngineTable = {
	title: string;
	headers: string[];
	rows: string[][];
	rof?: string[][];
};

export type EngineWarning = {
	message: string;
	name: string;
	/** shown as text since it does not read as a formula */
	text?: boolean;
};

export type EnginePage = {
	tables: EngineTable[];
	warnings: EngineWarning[];
};

export default function neowbunto(mw: object): {
	evaluate(text: string, digits?: 2 | 10): EnginePage;
};

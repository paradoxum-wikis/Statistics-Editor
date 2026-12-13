export const noFetchTowers = new Set<string>();

const WIKI_API = "https://tds.wiki/api.php";

export async function fetchTowerWiki(
	towerName: string,
	force: boolean = false,
): Promise<string | null> {
	if (!force && noFetchTowers.has(towerName)) return null;

	try {
		const queryRes = await fetch(
			`${WIKI_API}?action=query&prop=revisions&rvprop=content&titles=${encodeURIComponent(towerName)}&format=json&rvslots=main&origin=*`,
		);
		const queryData: {
			query?: {
				pages?: Record<
					string,
					{ revisions?: { slots?: { main?: { "*": string } } }[] }
				>;
			};
		} = await queryRes.json();
		const pages = queryData.query?.pages;
		if (!pages) return null;

		const page = Object.values(pages)[0];
		const content = page?.revisions?.[0]?.slots?.main?.["*"];
		if (!content) return null;

		const leStatsAreAt = content.search(/^==+\s*Statistics\s*==+.*$/m);
		if (leStatsAreAt < 0) return null;

		const nowikiMatch = content
			.slice(leStatsAreAt)
			.match(/<nowiki>(?:\r?\n)?([\s\S]*?)<\/nowiki>/i);
		if (nowikiMatch) {
			return nowikiMatch[1].trim();
		}
	} catch (err) {
		console.error(`Failed to fetch wikitext from wiki for ${towerName}:`, err);
	}

	return null;
}

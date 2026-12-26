export function stripRefs(s: unknown): string {
	if (s === undefined || s === null) return "";
	return String(s)
		.replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "")
		.replace(/<ref\b[^>]*\/>/gi, "");
}

function compactColumnId(id: string): string {
	return id.replace(/\s+/g, "");
}

export function normalizeColumnKey(s: unknown): string {
	const t = stripRefs(s);
	if (!/[<$[]/.test(t)) return t.trim();
	return t
		.replace(/<[^>]+>/g, "")
		.replace(/</g, "")
		.replace(/>/g, "")
		.replace(/\[\[([^|\]]+)(?:\|[^\]]*)?\]\]/gi, (_, name: string) =>
			/^(?:file|image)\s*:/i.test(name) ? "" : name,
		)
		.replace(/\[\[|\]\]/g, "")
		.replace(/\$[^$]+\$/g, "")
		.trim();
}

export function columnKeysEqual(a: string, b: string): boolean {
	const na = normalizeColumnKey(a);
	const nb = normalizeColumnKey(b);
	return na === nb || compactColumnId(na) === compactColumnId(nb);
}

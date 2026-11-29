import { createHash } from "node:crypto";

/**
 * @param {string} content
 * @returns {string}
 */
export function hashFactoryText(content) {
	return createHash("sha256").update(content.trimEnd()).digest("hex").slice(0, 16);
}

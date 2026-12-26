// bun .github/scripts/sync-engine.js ../neowbunto
import { $ } from "bun";

const [repo] = process.argv.slice(2);
$.cwd(repo);

await $`lua scripts/fnl.lua js src/editor.fnl`;
const commit = (await $`git rev-parse HEAD`.text()).trim();
const code = await Bun.file(`${repo}/dist/editor.js`).text();

await Bun.write(
	`${import.meta.dir}/../../src/lib/neowtext/engine/neowbunto.js`,
	`// https://github.com/paradoxum-wikis/neowbunto/commit/${commit}\n// @ts-nocheck\n${code}`,
);

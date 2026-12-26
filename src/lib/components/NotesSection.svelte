<script lang="ts">
	import { renderCellHtml } from "#lib/neowtext/render.js";
	import RenderedHtml from "./table/RenderedHtml.svelte";
	import CollaspibleMain from "./smol/CollaspibleMain.svelte";
	import type { Note } from "#lib/towerTable.js";

	let { notes }: { notes: Map<string, Note> } = $props();
</script>

{#if notes.size}
	<CollaspibleMain title="Notes" itemValue="notes">
		<ol class="list-none mt-3">
			{#each notes as [key, note] (key)}
				<li class="flex gap-1 text-sm not-first:mt-2">
					<span class="text-[0.75em] text-muted-foreground">
						[{note.num}]
					</span>
					<RenderedHtml wiki={renderCellHtml(note.content, true)} />
				</li>
			{/each}
		</ol>
	</CollaspibleMain>
{/if}

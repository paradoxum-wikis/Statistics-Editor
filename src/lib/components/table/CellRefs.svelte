<script lang="ts">
	import { renderCellHtml } from "#lib/neowtext/render.js";
	import { splitRefs, type Note } from "#lib/towerTable.js";
	import Tip from "../smol/Tip.svelte";
	import RenderedHtml from "./RenderedHtml.svelte";

	let { value, notes }: { value: string; notes: Map<string, Note> } = $props();
</script>

{#each splitRefs(value) as part, i (i)}
	{#if part.key === undefined}
		<RenderedHtml wiki={renderCellHtml(part.text, true)} />
	{:else}
		{@const note = notes.get(part.key)}
		{#if note}
			<Tip class="max-w-72!" sideOffset={6}>
				{#snippet content()}
					<RenderedHtml wiki={renderCellHtml(note.content, true)} />
				{/snippet}
				{#snippet children({ props })}
					<sup class="ref-sup" {...props}>[{note.num}]</sup>
				{/snippet}
			</Tip>
		{/if}
	{/if}
{/each}

<style>
	.ref-sup {
		font-size: 0.6em;
		line-height: 1;
		vertical-align: super;
		padding-inline: 0.08em;
		color: var(--muted-foreground);
		cursor: help;
		user-select: none;
		font-weight: 500;

		&:hover {
			color: var(--foreground);
		}
	}
</style>

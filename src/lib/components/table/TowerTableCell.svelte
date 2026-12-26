<script lang="ts">
	import type { Attachment } from "svelte/attachments";
	import { settingsStore } from "#lib/stores/settings.svelte.js";
	import { wikiTemplate } from "#lib/wikiTemplates/index.js";
	import { parseCellHold } from "#lib/neowtext/tableCell.js";
	import { formatDelta, type DeltaInfo, type Note } from "#lib/towerTable.js";
	import CellRefs from "./CellRefs.svelte";
	import Tip from "../smol/Tip.svelte";
	import WikiTemplate from "#lib/wikiTemplates/WikiTemplate.svelte";

	let {
		text,
		editText = "",
		editable = false,
		disabled,
		formulaSource = null,
		deltaInfo,
		notes,
		commit,
		onInspect,
	}: {
		text: string;
		editText?: string;
		editable?: boolean;
		disabled: boolean;
		formulaSource?: string | null;
		deltaInfo?: DeltaInfo;
		notes: Map<string, Note>;
		commit?: (value: string) => void;
		onInspect?: () => void;
	} = $props();

	let editing = $state(false);

	const hold = $derived(parseCellHold(text));
	const template = $derived(wikiTemplate(hold.wrap));
	const showFormulaTip = $derived(!editable && !!formulaSource);
	const focusOnMount: Attachment<HTMLElement> = (node) => node.focus();
</script>

{#snippet editInput()}
	<input
		{@attach focusOnMount}
		type="text"
		size="1"
		class="table-input"
		value={editText}
		{disabled}
		onfocus={(e) => {
			e.currentTarget.dataset.original = e.currentTarget.value;
			if (settingsStore.clearOnEdit) e.currentTarget.value = "";
		}}
		onblur={(e) => {
			editing = false;
			const next = e.currentTarget.value;
			const original = e.currentTarget.dataset.original ?? "";
			if (next === "") {
				e.currentTarget.value = original;
			} else if (next !== original) {
				commit?.(next);
			}
		}}
		onkeydown={(e) => {
			if (e.key === "Enter") e.currentTarget.blur();
			if (e.key === "Escape") {
				e.currentTarget.value = e.currentTarget.dataset.original ?? "";
				editing = false;
			}
		}}
	/>
{/snippet}

{#snippet value()}
	{#if template}
		<WikiTemplate t={template} faded={editable}>
			<CellRefs value={hold.inner} {notes} />
		</WikiTemplate>
	{:else}
		<span class="cell-multiline"><CellRefs value={hold.inner} {notes} /></span>
	{/if}
{/snippet}

{#snippet body()}
	{#if editable}
		{#if editing}
			{#if template}
				<enhanced:img
					src={template.icon}
					alt=""
					class="wiki-template-icon opacity-75"
				/>
			{/if}
			{@render editInput()}
		{:else}
			<button
				type="button"
				class="cell-display"
				{disabled}
				onclick={() => {
					editing = true;
				}}
			>
				{@render value()}
			</button>
		{/if}
	{:else if onInspect}
		<button
			type="button"
			class="cell-display inspect"
			{disabled}
			aria-haspopup="dialog"
			onclick={onInspect}
		>
			{@render value()}
		</button>
	{:else}
		{@render value()}
	{/if}

	{#if deltaInfo?.delta}
		<span class="delta-text {deltaInfo.className}">
			({formatDelta(deltaInfo.delta)})
		</span>
	{/if}
{/snippet}

{#if showFormulaTip}
	<Tip
		content={formulaSource!}
		class="max-w-80! font-mono text-xs!"
		sideOffset={6}
	>
		{#snippet children({ props })}
			<span class="cell-flex formula-tip" {...props}>
				{@render body()}
			</span>
		{/snippet}
	</Tip>
{:else if editable || template}
	<div class="cell-flex">
		{@render body()}
	</div>
{:else}
	{@render body()}
{/if}

<style>
	.cell-flex {
		display: flex;
		align-items: flex-start;
		gap: 0.25rem;
		width: 100%;
	}

	.table-input {
		display: block;
		width: 100%;
		border: none;
		background: transparent;
		padding: 0;
		font-size: 0.875rem;
		outline: none;
		flex: 1;
		min-width: 0;
	}

	.cell-display {
		display: block;
		width: 100%;
		padding: 0;
		cursor: text;
		line-height: 1.4;
		white-space: normal;
		background: none;
		border: none;
		text-align: left;
		font: inherit;
		color: inherit;

		&.inspect {
			cursor: pointer;
		}

		&:disabled {
			cursor: default;
		}
	}

	.cell-multiline {
		white-space: pre-line;
	}

	.formula-tip {
		cursor: help;

		&:has(.inspect) {
			cursor: pointer;
		}
	}

	.delta-text {
		font-size: 0.75rem;
		line-height: 1rem;
		white-space: nowrap;
	}
</style>

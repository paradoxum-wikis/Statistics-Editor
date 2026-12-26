<script lang="ts">
	import {
		formulaSourceTip,
		getDeltaForCell,
		getEditableCellRawValue,
		isCellEditable,
		type Note,
		type TableConfig,
		type TableRow,
	} from "#lib/towerTable.js";
	import type { EngineTable } from "#lib/neowtext/engine/index.js";
	import { settingsStore } from "#lib/stores/settings.svelte.js";
	import { formatCellHold } from "#lib/cellInspect.js";
	import CellRefs from "./CellRefs.svelte";
	import TowerTableCell from "./TowerTableCell.svelte";
	import CellInspectorModal from "./CellInspectorModal.svelte";

	const BLOCK_HEADER = /<(?:div|p|table)\b/i;

	let {
		config,
		table,
		cells,
		compareRows,
		baseline,
		showDiff,
		disabled,
		isFirst,
		notes,
		commit,
		writeVar,
		writeArraySlot,
		writeCell,
	}: {
		config: TableConfig;
		table: EngineTable;
		cells: string[][];
		compareRows: TableRow[];
		baseline: Record<string, unknown>;
		showDiff: boolean;
		disabled: boolean;
		isFirst: boolean;
		notes: Map<string, Note>;
		commit: (
			config: TableConfig,
			rowIdx: number,
			header: string,
			value: string,
		) => void;
		writeVar: (key: string, value: string) => void;
		writeArraySlot: (key: string, idx: number, value: string) => void;
		writeCell: (
			config: TableConfig,
			rowIdx: number,
			header: string,
			value: string,
		) => void;
	} = $props();

	let inspected = $state<{ rowIdx: number; header: string } | null>(null);
	let inspectOpen = $state(false);

	function openInspect(rowIdx: number, header: string) {
		inspected = { rowIdx, header };
		inspectOpen = true;
	}

	let hoveredCol = $state<number | null>(null);

	function handleTableMouseOver(e: MouseEvent) {
		const cell = (e.target as HTMLElement | null)?.closest?.(
			"[data-col]",
		) as HTMLElement | null;
		const idx =
			cell?.dataset.col === undefined ? null : Number(cell.dataset.col);
		if (idx !== hoveredCol) hoveredCol = idx;
	}

	function handleTableMouseLeave() {
		if (hoveredCol !== null) hoveredCol = null;
	}

	const fTokens = $derived(
		(config.skinData?.formulaTokens ?? config.formulaTokens ?? {}) as Record<
			string,
			string
		>,
	);
</script>

<div
	class="table-container {!isFirst
		? 'extra-table-container'
		: ''} {settingsStore.minTableWidth ? 'min-content' : ''}"
>
	<table
		class="table {settingsStore.minTableWidth ? 'min-content' : ''}"
		onpointerover={handleTableMouseOver}
		onmouseleave={handleTableMouseLeave}
	>
		<thead class="table-head">
			{#if table.title}
				<tr>
					<th colspan={config.headers.length} class="table-name-header">
						<CellRefs value={table.title} {notes} />
					</th>
				</tr>
			{/if}
			<tr>
				{#each config.headers as header, hIdx (header)}
					<th
						scope="col"
						data-col={hIdx}
						class={header === "Level"
							? "table-header-sticky px-2"
							: [
									"table-header",
									!BLOCK_HEADER.test(table.headers[hIdx]) && "nowrap",
								]}
						class:hovered-col={hoveredCol === hIdx}
					>
						<CellRefs value={table.headers[hIdx]} {notes} />
					</th>
				{/each}
			</tr>
		</thead>
		<tbody class="table-body">
			{#each cells as row, rowIdx (rowIdx)}
				<tr class="table-row">
					{#each config.headers as header, hIdx (`${hIdx}:${header}`)}
						{#if header === "Level"}
							<td
								class="table-cell-sticky"
								data-col={hIdx}
								class:hovered-col={hoveredCol === hIdx}
							>
								{row[hIdx] ?? rowIdx}
							</td>
						{:else}
							{@const editable = isCellEditable(config, header, rowIdx)}
							{@const wrap = config.wrapCells?.[rowIdx]?.[header] ?? ""}
							{@const rawValue = getEditableCellRawValue(
								config,
								rowIdx,
								header,
							)}
							{@const rec =
								config.recursionCells?.[rowIdx]?.includes(header) === true}
							{@const recOnly =
								config.recursionOnlyCells?.[rowIdx]?.includes(header) === true}
							{@const recTok = config.recursionTokens?.[rowIdx]?.[header] ?? ""}
							{@const hold = formatCellHold(
								rawValue,
								wrap || null,
								rec,
								recOnly,
								recTok,
							)}
							{@const formulaSource = editable
								? null
								: formulaSourceTip(rawValue, fTokens)}
							{@const deltaInfo = showDiff
								? getDeltaForCell(
										baseline,
										compareRows[rowIdx]?.[header],
										config.skinName,
										config.tableIdx,
										rowIdx,
										header,
										!editable,
									)
								: undefined}
							<td
								data-col={hIdx}
								class="table-data {deltaInfo?.cellClass} {editable
									? 'editable-cell'
									: 'readonly-cell'} {formulaSource
									? 'has-formula-source'
									: ''} {settingsStore.hideCellWrapper
									? 'compact-cell'
									: 'spacious-cell'}"
								class:hovered-col={hoveredCol === hIdx}
							>
								<TowerTableCell
									text={row[hIdx] ?? ""}
									editText={hold}
									{editable}
									{disabled}
									{formulaSource}
									{deltaInfo}
									{notes}
									commit={(value) => commit(config, rowIdx, header, value)}
									onInspect={!editable && formulaSource
										? () => openInspect(rowIdx, header)
										: undefined}
								/>
							</td>
						{/if}
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
</div>

{#if inspected}
	<CellInspectorModal
		bind:open={inspectOpen}
		{config}
		rowIdx={inspected.rowIdx}
		header={inspected.header}
		cells={cells[inspected.rowIdx]}
		{disabled}
		commit={(header, value) => {
			if (inspected) commit(config, inspected.rowIdx, header, value);
		}}
		writeCell={(header, value) => {
			if (inspected) writeCell(config, inspected.rowIdx, header, value);
		}}
		{writeVar}
		{writeArraySlot}
		{notes}
	/>
{/if}

<style>
	.table-container {
		overflow-x: auto;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--card);

		&.min-content {
			width: max-content;
			max-width: 100%;
		}
	}

	.extra-table-container {
		margin-top: 0.75rem;
	}

	.table-name-header {
		padding: 0.4rem 0.75rem;
		text-align: center;
		font-weight: 700;
		font-size: 0.8rem;
		color: var(--foreground);
		border-bottom: 1px solid var(--border);
		background: color-mix(in oklch, var(--secondary) 40%, transparent);
	}

	.table {
		min-width: 100%;
		border-collapse: collapse;
		font-size: 0.875rem;

		&.min-content {
			min-width: 0;
			width: min-content;
		}

		thead,
		tbody {
			border-color: var(--border);

			tr {
				border-bottom: 1px solid var(--border);
			}
		}
	}

	.table-head {
		background: var(--muted);
	}

	.table-body {
		background: var(--card);

		tr {
			border-bottom: 1px solid var(--border);

			&:nth-child(even) {
				background: var(--muted);

				.table-cell-sticky {
					background: linear-gradient(var(--muted), var(--muted)) var(--card);
				}
			}

			&:last-child {
				border-bottom: none;
			}
		}
	}

	tr.table-row:hover {
		background: var(--secondary);

		.table-cell-sticky {
			background: linear-gradient(var(--secondary), var(--secondary))
				var(--card);
		}
	}

	.table-header {
		padding: 0.5rem 0.75rem;
		text-align: left;
		font-weight: 600;
		color: var(--foreground);

		&.nowrap {
			white-space: nowrap;
		}
	}

	.table-header-sticky {
		position: sticky;
		left: 0;
		background: linear-gradient(var(--muted), var(--muted)) var(--card);
		z-index: 7;
		text-align: center;
		font-weight: 600;
		color: var(--foreground);
	}

	.table-cell-sticky {
		position: sticky;
		left: 0;
		background: var(--card);
		z-index: 7;
		text-align: center;
	}

	.table-data {
		min-width: 100px;
		vertical-align: top;
	}

	.compact-cell {
		padding: 0.35rem;
	}

	.spacious-cell {
		padding: 0.5rem 1rem;
		min-width: 120px;
	}

	.readonly-cell {
		color: var(--muted-foreground);
		font-style: italic;
	}

	.diff-positive {
		background-color: color-mix(
			in oklch,
			transparent,
			oklch(0.6 0.12 145 / 0.16)
		) !important;

		tr.table-row:hover & {
			background-color: color-mix(
				in oklch,
				transparent,
				oklch(0.6 0.12 145 / 0.22)
			) !important;
		}
	}

	.diff-negative {
		background-color: color-mix(
			in oklch,
			transparent,
			oklch(0.58 0.14 25 / 0.16)
		) !important;

		tr.table-row:hover & {
			background-color: color-mix(
				in oklch,
				transparent,
				oklch(0.58 0.14 25 / 0.22)
			) !important;
		}
	}

	.hovered-col {
		background: linear-gradient(var(--secondary), var(--secondary)) var(--card);
	}
</style>

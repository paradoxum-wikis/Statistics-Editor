<script lang="ts">
	import { towerStore } from "#lib/stores/tower.svelte.js";
	import { getTargetSkins } from "#lib/utils/towah.js";
	import CollapsibleSide from "./smol/CollapsibleSide.svelte";
	import SubtleRow from "./smol/SubtleRow.svelte";
	import Tip from "./smol/Tip.svelte";
	import { CircleDollarSign } from "@lucide/svelte";
	import { parseNumeric } from "#lib/utils/format.js";
	import { getFncValue } from "#lib/neowtext/functions/index.js";

	type CostRow = {
		level: number;
		label: string;
		cost: number;
	};

	let open = $state(true);
	let skinData = $derived(
		towerStore.selectedData?.getSkin(towerStore.selectedSkinName),
	);

	let costs = $derived.by(() => {
		towerStore.refreshTrigger;
		return (
			skinData &&
			getFncValue(
				skinData.tower.variables,
				"COST",
				skinData.isPvp ? skinData.variantPrefix : undefined,
			)?.split(";")
		);
	});

	let costRows = $derived(
		["Base", ...(skinData?.upgrades.map((u) => u.level) ?? [])].map(
			(label, level): CostRow => ({
				level,
				label,
				cost: parseNumeric(costs?.[level] ?? "") || 0,
			}),
		),
	);

	function updateCost(level: number, value: number) {
		const tower = towerStore.selectedData;
		if (!tower || !skinData) return;
		for (const skin of getTargetSkins(tower, skinData))
			skin.setCost(level, value);
		towerStore.markDirty();
	}
</script>

{#if costs}
	<CollapsibleSide
		title="Costs"
		icon={CircleDollarSign}
		bind:open
		isPvp={skinData?.isPvp ?? false}
	>
		<div class="grid gap-1.5">
			{#each costRows as row (row.level)}
				<SubtleRow class="flex min-w-0 items-center px-1.5 py-1">
					<span
						class="w-16 shrink-0 overflow-hidden text-ellipsis whitespace-nowrap"
						title={row.level === 0 ? "Base" : `Slot ${row.level}`}
					>
						<Tip content={row.level === 0 ? "Base" : `Slot ${row.level}`}>
							{#snippet children({ props })}
								<span
									class="inline-block max-w-full text-[0.7rem] text-muted-foreground"
									{...props}
								>
									{row.level === 0 ? row.label : `Upg. ${row.label}`}
								</span>
							{/snippet}
						</Tip>
					</span>
					<input
						type="number"
						class="input compact min-w-0"
						value={row.cost}
						min="0"
						step="1"
						onchange={(e) => {
							const val = parseInt(e.currentTarget.value);
							if (!isNaN(val) && val >= 0) updateCost(row.level, val);
						}}
					/>
				</SubtleRow>
			{/each}
		</div>
	</CollapsibleSide>
{/if}

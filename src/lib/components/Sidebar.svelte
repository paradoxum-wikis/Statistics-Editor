<script lang="ts">
	import UpgradeViewer from "./UpgradeViewer.svelte";
	import UpgradeEditor from "./UpgradeEditor.svelte";
	import DetectionEditor from "./DetectionEditor.svelte";
	import CostEditor from "./CostEditor.svelte";
	import UpdateLog from "./UpdateLog.svelte";
	import WikiBanner from "./smol/WikiBanner.svelte";
	import Separator from "./smol/Separator.svelte";
	import { towerStore } from "#lib/stores/tower.svelte.js";
	import { settingsStore } from "#lib/stores/settings.svelte.js";
	import { isLiteralCell } from "#lib/neowtext/tableCell.js";
	import { tableRows, towerPage, type TableRow } from "#lib/towerTable.js";
	import { schemaIndexToLevel } from "#lib/neowtext/functions/schema.js";
	import { untrack } from "svelte";
	import type SkinData from "#lib/towerComponents/skinData.js";

	import type { Picture } from "@sveltejs/enhanced-img";
	import DamageIcon from "#lib/assets/Damage.png?enhanced";
	import CooldownIcon from "#lib/assets/Cooldown.png?enhanced";
	import IncomeIcon from "#lib/assets/Income.png?enhanced";
	import RangeIcon from "#lib/assets/Range.png?enhanced";
	import HiddenIcon from "#lib/assets/HiddenDetection.png?enhanced";
	import FlyingIcon from "#lib/assets/FlyingDetection.png?enhanced";
	import LeadIcon from "#lib/assets/LeadDetection.png?enhanced";

	type SummaryLine = {
		kind: "change" | "grant";
		stat: string;
		from?: string | number | null;
		to?: string | number | null;
		icon?: Picture;
	};

	let { class: className }: { class?: string } = $props();

	let selectedUpgrade = $state("0");

	let currentSkin = $derived.by(() => {
		towerStore.refreshTrigger;
		return towerStore.selectedData?.getSkin(towerStore.selectedSkinName);
	});

	let numUpgrades = $derived(currentSkin?.upgrades.length ?? 0);

	$effect(() => {
		const n = numUpgrades;
		untrack(() => {
			if (n <= 0) return;
			const i = Number(selectedUpgrade);
			if (Number.isNaN(i) || i < 0 || i >= n) {
				selectedUpgrade = String(Math.max(n - 1, 0));
			}
		});
	});

	let upgradeNames = $derived.by(() => {
		towerStore.refreshTrigger;
		return (
			currentSkin?.upgrades.map(({ slot }) => currentSkin.titles[slot - 1]) ??
			[]
		);
	});

	let upgradeLevels = $derived(
		currentSkin?.upgrades.map(({ level }) => level) ?? [],
	);

	// split paths has group flat upgrade indices by schema branch with trunk first
	let upgradeGroups = $derived.by(() => {
		towerStore.refreshTrigger;
		if (!currentSkin) return [];
		const schema = currentSkin.getSchema();
		const groups: { branch: string; indices: number[] }[] = [];
		for (let i = 0; i < currentSkin.upgrades.length; i++) {
			const { branch } = schemaIndexToLevel(schema, i + 1);
			let group = groups.find((g) => g.branch === branch);
			if (!group) {
				group = { branch, indices: [] };
				groups.push(group);
			}
			group.indices.push(i);
		}
		return groups;
	});

	let upgradeSummaries = $derived.by(() => {
		towerStore.refreshTrigger;
		if (!currentSkin) return {};
		return buildUpgradeSummariesForeskin(currentSkin);
	});

	let towerKey = $derived(towerStore.selectedData?.name ?? "none");

	const STATS_BY_ICON: Array<[icon: Picture, stats: string[]]> = [
		[DamageIcon, ["Damage"]],
		[CooldownIcon, ["Cooldown", "Tick", "Firerate"]],
		[IncomeIcon, ["Income"]],
		[RangeIcon, ["Range"]],
		[HiddenIcon, ["Hidden"]],
		[FlyingIcon, ["Flying"]],
		[LeadIcon, ["Lead"]],
	];

	const ICON_BY_STAT: Record<string, Picture> = Object.fromEntries(
		STATS_BY_ICON.flatMap(([icon, stats]) => stats.map((s) => [s, icon])),
	);

	const FIRST_STATS = ["Damage", "Cooldown", "Range"];
	const NO_SUMMARY = new Set([
		"",
		"Level",
		"Cost",
		"Price",
		"Extras",
		"Detections",
		"Hidden",
		"Flying",
		"Lead",
	]);

	function normalizeForCompare(v: string | number | undefined): string {
		if (v === undefined) return "";
		if (typeof v === "number") {
			if (!Number.isFinite(v)) return String(v);
			return String(Number(v.toFixed(8)));
		}
		return v.trim();
	}

	function buildUpgradeSummariesForeskin(skin: SkinData): {
		[key: number]: SummaryLine[];
	} {
		const result: { [key: number]: SummaryLine[] } = {};
		const parseLevelLabel = (
			value: unknown,
		): { numeric: number | null; suffix: string } => {
			const raw = String(value ?? "").trim();
			const match = raw.match(/^(\d+)([A-Za-z]*)$/);
			if (!match) return { numeric: null, suffix: "" };
			return {
				numeric: Number.parseInt(match[1], 10),
				suffix: (match[2] ?? "").toUpperCase(),
			};
		};

		const upgradeLevelLabels = skin.upgrades.map(({ level }) => level);

		function resolveFromLevel(upgradeIndex: number): number {
			const current = parseLevelLabel(upgradeLevelLabels[upgradeIndex]);
			if (current.numeric == null) {
				return upgradeIndex > 0 ? upgradeIndex : 0;
			}

			let parentUpgradeIndex = -1;

			for (let i = upgradeIndex - 1; i >= 0; i--) {
				const prev = parseLevelLabel(upgradeLevelLabels[i]);
				if (prev.numeric == null || prev.numeric >= current.numeric) continue;
				if ((prev.suffix || "") === current.suffix) {
					parentUpgradeIndex = i;
					break;
				}
			}

			if (parentUpgradeIndex === -1 && current.suffix) {
				for (let i = upgradeIndex - 1; i >= 0; i--) {
					const prev = parseLevelLabel(upgradeLevelLabels[i]);
					if (prev.numeric == null || prev.numeric >= current.numeric) continue;
					if (!prev.suffix) {
						parentUpgradeIndex = i;
						break;
					}
				}
			}

			if (parentUpgradeIndex === -1 && upgradeIndex > 0) {
				parentUpgradeIndex = upgradeIndex - 1;
			}

			return parentUpgradeIndex === -1 ? 0 : parentUpgradeIndex + 1;
		}

		const page = towerPage(skin.tower);
		const tables = skin.tables.map(({ index, headers }) => {
			const { rows, rof } = page.tables[index];
			return tableRows(headers, (settingsStore.rofBug && rof) || rows);
		});
		const levels = [skin.base, ...skin.upgrades];
		const rowAt = (i: number): TableRow => {
			const at = levels[i];
			return at ? tables[at.tableIdx][at.rowIdx] : {};
		};

		const [main] = skin.tables;
		const formulas = new Set(
			main.headers.filter((h) =>
				main.rows.some(
					(row) => !isLiteralCell(row[h] ?? "", skin.tower.variables),
				),
			),
		);

		for (
			let upgradeIndex = 0;
			upgradeIndex < skin.upgrades.length;
			upgradeIndex++
		) {
			const toLevel = upgradeIndex + 1;
			const fromLevel = resolveFromLevel(upgradeIndex);
			const fromRow = rowAt(fromLevel);
			const toRow = rowAt(toLevel);

			const lines: SummaryLine[] = [];

			for (const stat of new Set([...FIRST_STATS, ...Object.keys(toRow)])) {
				const from = fromRow[stat];
				const to = toRow[stat];
				if (to === undefined || formulas.has(stat) || NO_SUMMARY.has(stat))
					continue;
				if (normalizeForCompare(from) === normalizeForCompare(to)) continue;
				lines.push({
					kind: "change",
					stat,
					from,
					to,
					icon: ICON_BY_STAT[stat],
				});
			}

			for (const detection of ["Hidden", "Flying", "Lead"] as const) {
				const has = (i: number) => {
					const at = levels[i];
					return at && skin.detections[at.slot]?.[detection];
				};
				if (!has(fromLevel) && has(toLevel)) {
					lines.push({
						kind: "grant",
						stat: detection,
						icon: ICON_BY_STAT[detection],
					});
				}
			}

			result[upgradeIndex] = lines;
		}

		return result;
	}
</script>

<aside
	class={["flex h-full flex-col border-r border-border bg-card", className]}
>
	<div class="flex flex-1 flex-col overflow-y-auto p-3.5">
		{#if !settingsStore.hideWikiBanner}
			<WikiBanner />
			<Separator class="mb-4" />
		{/if}

		{#if towerStore.selectedData}
			{#key towerKey}
				<UpgradeViewer
					{upgradeNames}
					{upgradeSummaries}
					{upgradeLevels}
					{upgradeGroups}
					bind:selectedUpgrade
					{numUpgrades}
				/>
			{/key}

			<UpgradeEditor />
			<DetectionEditor />
			<CostEditor />
		{:else}
			<div class="mb-3 flex items-baseline justify-between gap-2">
				<h3 class="text-sm font-bold">Recent Updates</h3>
				<a
					href="https://github.com/paradoxum-wikis/Statistics-Editor/commits/main/"
					target="_blank"
					rel="noopener noreferrer"
					class="text-xs text-link hover:underline"
				>
					View all
				</a>
			</div>
			<UpdateLog />
		{/if}
	</div>
</aside>

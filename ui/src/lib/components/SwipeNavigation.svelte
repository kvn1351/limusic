<script lang="ts">
	import { onMount } from 'svelte';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { ArrowLeft01Icon, ArrowRight01Icon } from '@hugeicons/core-free-icons';
	import { appearance } from '$lib/theme.svelte';
	import { navHistory } from '$lib/nav-history.svelte';
	import { ui } from '$lib/player.svelte';
	import {
		SWIPE_IDLE_MS,
		createSwipeNavState,
		resetSwipeNavState,
		stepSwipeNav,
		type SwipeDirection
	} from '$lib/swipe-nav';

	let indicator = $state<{ direction: SwipeDirection; progress: number } | null>(null);
	const swipeState = createSwipeNavState();
	let clearTimer: ReturnType<typeof setTimeout> | undefined;

	function blockedByTarget(target: EventTarget | null, deltaX: number): boolean {
		let el = target instanceof Element ? target : null;
		while (el && el !== document.documentElement) {
			if (
				el.matches(
					'input, textarea, select, [contenteditable="true"], [role="dialog"], [data-swipe-ignore]'
				)
			) {
				return true;
			}
			if (el.scrollWidth > el.clientWidth + 4) {
				const ox = getComputedStyle(el).overflowX;
				if (ox === 'auto' || ox === 'scroll' || ox === 'overlay') {
					if (deltaX < 0 && el.scrollLeft > 2) return true;
					if (deltaX > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2) return true;
				}
			}
			el = el.parentElement;
		}
		return false;
	}

	function scheduleClear() {
		clearTimeout(clearTimer);
		clearTimer = setTimeout(() => {
			indicator = null;
			resetSwipeNavState(swipeState);
		}, SWIPE_IDLE_MS);
	}

	onMount(() => {
		const onWheel = (e: WheelEvent) => {
			if (
				!appearance.swipeNavigation ||
				ui.theaterOpen ||
				ui.settingsOpen ||
				e.ctrlKey ||
				e.metaKey ||
				e.altKey ||
				e.shiftKey
			) {
				return;
			}
			// Ignore discrete line/page mouse wheels; trackpad swipes arrive in pixel mode.
			if (e.deltaMode !== 0) return;

			const res = stepSwipeNav(swipeState, {
				deltaX: e.deltaX,
				deltaY: e.deltaY,
				now: performance.now(),
				canBack: navHistory.depth > 0,
				canForward: navHistory.depth < navHistory.deepest,
				blockedByScrollable: blockedByTarget(e.target, e.deltaX)
			});

			if (res.action) {
				clearTimeout(clearTimer);
				indicator = null;
				if (res.action === 'back') history.back();
				else history.forward();
				return;
			}

			if (res.direction) {
				indicator = { direction: res.direction, progress: res.progress };
				scheduleClear();
			} else {
				if (indicator) indicator = null;
				if (swipeState.phase !== 'idle') {
					scheduleClear();
				} else {
					clearTimeout(clearTimer);
				}
			}
		};

		window.addEventListener('wheel', onWheel, { passive: true });
		return () => {
			window.removeEventListener('wheel', onWheel);
			clearTimeout(clearTimer);
		};
	});
</script>

{#if indicator}
	{@const isBack = indicator.direction === 'back'}
	{@const armed = indicator.progress >= 0.85}
	{@const offset = Math.round(-28 + indicator.progress * 44)}
	<div
		aria-hidden="true"
		class="pointer-events-none fixed top-1/2 z-[60] {isBack ? 'left-0' : 'right-0'}"
		style="transform: translate3d({isBack ? offset : -offset}px, -50%, 0); opacity: {Math.min(
			1,
			0.35 + indicator.progress * 0.65
		)}"
	>
		<div
			class="flex size-10 items-center justify-center rounded-full border shadow-lg transition-colors duration-100 {armed
				? 'border-primary bg-primary text-primary-foreground'
				: 'bg-popover/95 text-foreground'}"
		>
			<!-- altIcon/showAlt, not a ternary: `icon` is frozen at mount. -->
			<HugeiconsIcon
				icon={ArrowLeft01Icon}
				altIcon={ArrowRight01Icon}
				showAlt={!isBack}
				strokeWidth={2.5}
				class="h-5 w-5"
			/>
		</div>
	</div>
{/if}

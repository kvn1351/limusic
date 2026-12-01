// Pure state machine for two-finger trackpad horizontal swipe Back/Forward navigation.
// Separated from DOM listeners so `swipe-nav.check.ts` can verify gesture thresholds,
// vertical-scroll rejection, pullback cancellation, and momentum cooldowns under plain Node.

export const SWIPE_TRIGGER_PX = 105;
export const SWIPE_REVEAL_PX = 18;
export const SWIPE_IDLE_MS = 180;
export const SWIPE_COOLDOWN_MS = 450;

export type SwipeDirection = 'back' | 'forward';

export interface SwipeNavState {
	accumX: number;
	lastEventAt: number;
	cooldownUntil: number;
	locked: boolean;
}

export interface SwipeStepInput {
	deltaX: number;
	deltaY: number;
	now: number;
	canBack: boolean;
	canForward: boolean;
	blockedByScrollable: boolean;
}

export interface SwipeStepResult {
	action: SwipeDirection | null;
	direction: SwipeDirection | null;
	progress: number;
}

export function createSwipeNavState(): SwipeNavState {
	return {
		accumX: 0,
		lastEventAt: 0,
		cooldownUntil: 0,
		locked: false
	};
}

export function resetSwipeNavState(state: SwipeNavState): void {
	state.accumX = 0;
	state.locked = false;
}

/**
 * Advance one wheel event in a trackpad gesture.
 *
 * On macOS/Windows/Linux natural trackpad scrolling, swiping two fingers right (Back) emits
 * negative `deltaX` and swiping left (Forward) emits positive `deltaX`. Once a swipe fires,
 * `locked` + `cooldownUntil` absorb the trackpad's decelerating momentum tail so one flick
 * never triggers two navigations.
 */
export function stepSwipeNav(state: SwipeNavState, input: SwipeStepInput): SwipeStepResult {
	const { deltaX, deltaY, now, canBack, canForward, blockedByScrollable } = input;

	if (state.lastEventAt > 0 && now - state.lastEventAt > SWIPE_IDLE_MS) {
		state.accumX = 0;
		state.locked = false;
	}
	state.lastEventAt = now;

	if (state.locked || now < state.cooldownUntil) {
		return { action: null, direction: null, progress: 0 };
	}

	if (blockedByScrollable) {
		state.locked = true;
		state.accumX = 0;
		return { action: null, direction: null, progress: 0 };
	}

	const absDx = Math.abs(deltaX);
	const absDy = Math.abs(deltaY);

	// Ignore/lock out vertical scrolling so diagonal playlist scrolls don't trigger navigation.
	if (absDy > absDx * 0.8 && absDy > 4) {
		state.locked = true;
		state.accumX = 0;
		return { action: null, direction: null, progress: 0 };
	}

	if (absDx < 1) {
		return currentIndicator(state);
	}

	state.accumX += deltaX;

	if (state.accumX < 0 && !canBack) {
		state.accumX = 0;
		return { action: null, direction: null, progress: 0 };
	}
	if (state.accumX > 0 && !canForward) {
		state.accumX = 0;
		return { action: null, direction: null, progress: 0 };
	}

	const absAccum = Math.abs(state.accumX);
	if (absAccum >= SWIPE_TRIGGER_PX) {
		const action: SwipeDirection = state.accumX < 0 ? 'back' : 'forward';
		state.locked = true;
		state.cooldownUntil = now + SWIPE_COOLDOWN_MS;
		state.accumX = 0;
		return { action, direction: action, progress: 1 };
	}

	return currentIndicator(state);
}

function currentIndicator(state: SwipeNavState): SwipeStepResult {
	const absAccum = Math.abs(state.accumX);
	if (absAccum < SWIPE_REVEAL_PX) {
		return { action: null, direction: null, progress: 0 };
	}
	const direction: SwipeDirection = state.accumX < 0 ? 'back' : 'forward';
	const progress = Math.min(1, (absAccum - SWIPE_REVEAL_PX) / (SWIPE_TRIGGER_PX - SWIPE_REVEAL_PX));
	return { action: null, direction, progress };
}

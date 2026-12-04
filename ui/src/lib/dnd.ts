// Drag payload for BrowseItems: any card is a drag source, the home Shortcuts grid is the drop
// target. One custom MIME type so a drop zone can recognise our drags during `dragover`, where the
// spec forbids reading the data itself — only the type list is visible until the drop lands.
import type { BrowseItem, SongItem } from './api';

export const ITEM_MIME = 'application/x-limusic-item';
/** A queue row being dragged to a new position (`QueueList`), carrying its queue index. */
export const QUEUE_ROW_MIME = 'application/x-limusic-queue-row';
/** A playlist row being dragged to a new position (playlist page). */
export const PLAYLIST_ROW_MIME = 'application/x-limusic-playlist-row';
/** Songs being copied to a sidebar playlist; markers remain readable during dragover. */
export const SONGS_MIME = 'application/x-limusic-songs';
export const LOCAL_SONG_MIME = 'application/x-limusic-local-song';
export const MULTIPLE_SONGS_MIME = 'application/x-limusic-multiple-songs';
/** A home section being reordered in the Edit home panel (`HomeLayoutDialog`). */
export const SECTION_ROW_MIME = 'application/x-limusic-section-row';
/** A lyrics provider being reordered in Settings (`LyricsSourcesSettings`). */
export const LYRICS_SOURCE_MIME = 'application/x-limusic-lyrics-source';

export function setDragItem(e: DragEvent, item: BrowseItem): void {
	e.dataTransfer?.setData(ITEM_MIME, JSON.stringify(item));
}

/** True during dragover when this drag is one of ours (a file or a link is not). */
export const isDragItem = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes(ITEM_MIME);

/** The dropped item, or null when the payload isn't ours or is malformed. */
export function getDragItem(e: DragEvent): BrowseItem | null {
	try {
		const raw = e.dataTransfer?.getData(ITEM_MIME);
		if (!raw) return null;
		const item = JSON.parse(raw) as BrowseItem;
		return typeof item?.id === 'string' && typeof item?.title === 'string' ? item : null;
	} catch {
		return null; // not JSON — some other app's drag claiming our type
	}
}

export function setDragSongs(e: DragEvent, songs: SongItem[], hasLocal: boolean): void {
	if (!e.dataTransfer) return;
	e.dataTransfer.setData(SONGS_MIME, JSON.stringify(songs));
	if (hasLocal) e.dataTransfer.setData(LOCAL_SONG_MIME, '1');
	if (songs.length > 1) e.dataTransfer.setData(MULTIPLE_SONGS_MIME, '1');
	e.dataTransfer.effectAllowed = 'copyMove';
}

/** Render the same compact preview for a track row and the now-playing view. */
export function setSongDragImage(e: DragEvent, song: SongItem, count: number, artwork: HTMLImageElement | null): void {
	if (!e.dataTransfer) return;
	const ghost = document.createElement('div');
	ghost.className = 'pointer-events-none fixed left-0 top-0 z-[9999] flex w-56 items-center gap-2 rounded-lg border bg-card p-2 text-card-foreground shadow-lg';
	if (artwork?.complete && artwork.naturalWidth && artwork.naturalHeight) {
		// A cloned lazy-loaded row image can still be blank when WebKit snapshots the drag image.
		// Paint the already-decoded pixels synchronously; a tainted canvas is fine as we never read it.
		const image = document.createElement('canvas');
		image.width = image.height = 64;
		image.className = 'size-8 shrink-0 rounded';
		const side = Math.min(artwork.naturalWidth, artwork.naturalHeight);
		image.getContext('2d')!.drawImage(
			artwork,
			(artwork.naturalWidth - side) / 2,
			(artwork.naturalHeight - side) / 2,
			side,
			side,
			0,
			0,
			64,
			64
		);
		ghost.append(image);
	}
	const text = document.createElement('div');
	text.className = 'min-w-0 flex-1';
	const title = document.createElement('div');
	title.className = 'truncate text-xs font-medium';
	title.textContent = song.title;
	const artist = document.createElement('div');
	artist.className = 'truncate text-xs text-muted-foreground';
	artist.textContent = song.artists;
	text.append(title, artist);
	ghost.append(text);
	if (count > 1) {
		const badge = document.createElement('span');
		badge.className = 'shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-xs';
		badge.textContent = `+${count - 1}`;
		ghost.append(badge);
	}
	document.body.append(ghost);
	e.dataTransfer.setDragImage(ghost, 16, 24);
	setTimeout(() => ghost.remove(), 0);
}

export function getDragSongs(e: DragEvent): SongItem[] {
	try {
		const songs: unknown = JSON.parse(e.dataTransfer?.getData(SONGS_MIME) || 'null');
		return Array.isArray(songs) && songs.length > 0 &&
			songs.every((song) => typeof song?.video_id === 'string')
			? songs
			: [];
	} catch {
		return [];
	}
}

// --- edge auto-scroll -----------------------------------------------------------------------

/** How far from an edge (px) the pull starts, and how hard it pulls right at the edge (px/second). */
const EDGE = 96;
const SPEED = 1800;
/** How often the scroll steps, and the longest step it will take after a stall (ms). */
const TICK = 16;
const MAX_STEP = 100;

/**
 * Scroll speed in px/second for a pointer at `y` inside a box spanning `top`..`bottom`: 0 in the
 * middle, ramping to ±SPEED at each edge and staying there past it (the pointer can leave the box
 * entirely while the button is still down). Negative scrolls up. Pure — the loop below is the only
 * impure part.
 */
export function edgeVelocity(y: number, top: number, bottom: number): number {
	const up = y - top;
	if (up < EDGE) return -SPEED * (1 - Math.max(up, 0) / EDGE);
	const down = bottom - y;
	if (down < EDGE) return SPEED * (1 - Math.max(down, 0) / EDGE);
	return 0;
}

/**
 * Svelte attachment for a scroll container: while a drag carrying `mime` is in flight, aiming at
 * the container's top or bottom edge scrolls it. The drop target (home's Shortcuts grid) lives at
 * the top of the page, so without this you can only ever drag something already on screen with it.
 * Per-mime, so a queue reorder doesn't also scroll the page behind the panel, and vice versa.
 *
 * Listens on the document, not the node — a drag over a *different* element still has to move this
 * container, and `dragover` bubbles all the way up. The dragover events can't drive the scroll
 * themselves: they stop firing when the pointer holds still, which is exactly when someone parked at
 * the edge is waiting for it to happen. So they only record where the cursor is, and a timer does
 * the scrolling.
 *
 * A timer and not rAF, moving by elapsed time and not by a fixed step per tick: WebKitGTK runs the
 * drag inside its own nested event loop, which starves the animation frame callback badly enough
 * that a per-frame step crawls. Distance per *second* is what has to stay constant here.
 */
export function dragScroll(el: HTMLElement, mime: string = ITEM_MIME, withinX = false) {
	let y: number | null = null;
	let timer: ReturnType<typeof setInterval> | undefined;
	let last = 0;
	/** A drag whose terminating event never reaches `document` (a source row unmounted by the
	 *  windowed queue list, or WebKitGTK's nested drag loop swallowing it) used to leave this
	 *  interval running at 60 Hz forever, forcing layout on every tick. `dragover` fires
	 *  continuously while a drag is live, so going quiet for this long means the drag is over.
	 *  Generous, because the comment above says WebKitGTK stops sending them when the pointer holds
	 *  still: this has to outlast a parked-at-the-edge drag, and 3s still bounds a stranded timer. */
	const IDLE_STOP = 3000;
	let lastOver = 0;

	function step() {
		if (y === null) return;
		const now = performance.now();
		if (now - lastOver > IDLE_STOP) return stop();
		// Capped: after a long stall, catching up in one jump throws the page past what you aimed at.
		const dt = Math.min(now - last, MAX_STEP) / 1000;
		last = now;
		const box = el.getBoundingClientRect();
		el.scrollTop += edgeVelocity(y, box.top, box.bottom) * dt;
	}

	function over(e: DragEvent) {
		if (!e.dataTransfer?.types.includes(mime)) return; // a file, a link, or someone else's drag
		if (withinX) {
			const box = el.getBoundingClientRect();
			if (e.clientX < box.left || e.clientX > box.right) return stop();
		}
		y = e.clientY;
		lastOver = performance.now();
		if (timer === undefined) {
			last = performance.now();
			timer = setInterval(step, TICK);
		}
	}

	function stop() {
		y = null;
		clearInterval(timer);
		timer = undefined;
	}

	document.addEventListener('dragover', over);
	document.addEventListener('drop', stop);
	document.addEventListener('dragend', stop);
	return () => {
		stop();
		document.removeEventListener('dragover', over);
		document.removeEventListener('drop', stop);
		document.removeEventListener('dragend', stop);
	};
}

// --- foreign drags --------------------------------------------------------------------------

/**
 * Swallow a drag that isn't ours. The window is built with `dragDropEnabled: false` (Tauri's own
 * handler blocks HTML5 drag and drop on Windows, which is what the queue reorder and the Shortcuts
 * grid are built on), and with nothing catching them a file or a link dropped on the window
 * navigates the webview to it and blanks the app. Ours carry an `x-limusic` type and pass through
 * untouched, so the "no drop" cursor still shows where a card can't land.
 */
export function blockForeignDrag(e: DragEvent): void {
	if (!e.dataTransfer?.types.some((t) => t.startsWith('application/x-limusic'))) e.preventDefault();
}

/**
 * Cancel a drag started from anything that isn't one of our `draggable` sources: a text selection,
 * a stray image or link. Dragging a Ctrl+A selection crashed the app on Linux (#976), and none of
 * these drags does anything useful here. A card inside a live selection is cancelled too: WebKit
 * drags the selection, not the card, from a press inside it.
 */
export function blockStrayDrag(e: DragEvent): void {
	const t = e.target as Node;
	const el = t instanceof Element ? t : t.parentElement;
	const sel = getSelection();
	const inSelection = !!sel && !sel.isCollapsed && sel.containsNode(t, true);
	if (!el?.closest('[draggable="true"]') || inSelection) e.preventDefault();
}

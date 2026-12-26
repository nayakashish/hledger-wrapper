import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface Props {
	pages: ReactNode[];
	/** One stable key per page. */
	keys: string[];
	index: number;
	onIndexChange: (index: number) => void;
	/** Drawn above the pages, given the page in view (live during a swipe) and a way to move. */
	renderHeader: (shown: number, go: (index: number) => void) => ReactNode;
}

// Side-by-side pages swiped with native scroll snapping, so the swipe feels
// like the rest of the phone.
export default function SwipePages({ pages, keys, index, onIndexChange, renderHeader }: Props) {
	const trackRef = useRef<HTMLDivElement>(null);
	const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
	const firstScroll = useRef(true);
	// Set when `index` changed because the user swiped there, so the effect
	// below doesn't scroll again and fight the browser's snap.
	const fromSwipe = useRef(false);
	const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [height, setHeight] = useState<number | undefined>(undefined);
	// The header follows the swipe live; the page is only committed once it settles.
	const [shown, setShown] = useState(index);

	const stride = () => {
		const [a, b] = pageRefs.current;
		return a && b ? b.offsetLeft - a.offsetLeft : trackRef.current?.clientWidth ?? 1;
	};

	// Follow `index` when it changes from outside: a dot tap or a journal switch.
	useLayoutEffect(() => {
		setShown(index);
		const el = trackRef.current;
		if (!el) return;
		if (fromSwipe.current) {
			fromSwipe.current = false;
			return;
		}
		const left = index * stride();
		if (Math.abs(el.scrollLeft - left) > 1) {
			el.scrollTo({ left, behavior: firstScroll.current ? 'auto' : 'smooth' });
		}
		firstScroll.current = false;
	}, [index]);

	// The track takes the active page's height, so a short page doesn't leave
	// the taller one's empty space below it.
	useEffect(() => {
		const page = pageRefs.current[index];
		if (!page) return;
		const observer = new ResizeObserver(() => setHeight(page.offsetHeight));
		observer.observe(page);
		return () => observer.disconnect();
	}, [index]);

	useEffect(() => () => {
		if (settleTimer.current) clearTimeout(settleTimer.current);
	}, []);

	const pageAt = () => {
		const el = trackRef.current;
		if (!el) return index;
		return Math.min(pages.length - 1, Math.max(0, Math.round(el.scrollLeft / stride())));
	};

	const onScroll = () => {
		setShown(pageAt());
		// Commit only when scrolling stops: switching pages (and heights)
		// mid-swipe made the track jump. scrollend isn't in every Safari yet.
		if (settleTimer.current) clearTimeout(settleTimer.current);
		settleTimer.current = setTimeout(() => {
			const i = pageAt();
			if (i !== index) {
				fromSwipe.current = true;
				onIndexChange(i);
			}
		}, 120);
	};

	return (
		<>
			{renderHeader(shown, onIndexChange)}
			<div className="swipe-track" ref={trackRef} onScroll={onScroll} style={{ height }}>
				{pages.map((page, i) => (
					<div key={keys[i]} className="swipe-page" ref={el => { pageRefs.current[i] = el; }}>
						{page}
					</div>
				))}
			</div>
		</>
	);
}

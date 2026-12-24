import { useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react';

export interface ToastAction {
	label: string;
	onClick: () => void;
}

interface Props {
	message: string;
	visible: boolean;
	action?: ToastAction | null;
	onDismiss?: () => void;
}

interface Drag {
	id: number;
	y: number;
	t: number;
	dy: number;
	active: boolean;
}

// Movement before a press counts as a drag, so a tap on the action still
// registers as a tap.
const DRAG_START_PX = 6;
// How far a release has to pull down to dismiss. A quick downward flick
// dismisses regardless of distance.
const DISMISS_DOWN_PX = 36;
const FLICK_PX_PER_MS = 0.5;

export default function Toast({ message, visible, action, onDismiss }: Props) {
	const ref = useRef<HTMLDivElement>(null);
	const drag = useRef<Drag | null>(null);
	const suppressClick = useRef(false);

	// A newly shown toast starts from its resting place, even if the last one
	// was swiped away and still carries the inline styles from leaving.
	useEffect(() => {
		const el = ref.current;
		if (!visible || !el) return;
		el.style.transition = '';
		el.style.transform = '';
		el.style.opacity = '';
	}, [visible, message]);

	const swipeable = visible && !!onDismiss;

	function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
		if (!swipeable) return;
		drag.current = { id: e.pointerId, y: e.clientY, t: e.timeStamp, dy: 0, active: false };
	}

	function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
		const d = drag.current;
		const el = ref.current;
		if (!d || !el || e.pointerId !== d.id) return;
		d.dy = Math.max(0, e.clientY - d.y); // down only; the x axis stays fixed
		if (!d.active) {
			if (d.dy < DRAG_START_PX) return;
			d.active = true;
			el.setPointerCapture(e.pointerId);
			el.style.transition = 'none';
		}
		el.style.transform = `translateX(-50%) translateY(${d.dy}px)`;
		el.style.opacity = String(Math.max(0.25, 1 - d.dy / (DISMISS_DOWN_PX * 2)));
	}

	function onPointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
		const d = drag.current;
		const el = ref.current;
		drag.current = null;
		if (!d || !el || !d.active || e.pointerId !== d.id) return;

		// The release ends a drag, so the click that follows it must not
		// trigger the action underneath.
		suppressClick.current = true;
		setTimeout(() => { suppressClick.current = false; }, 0);

		const speed = d.dy / Math.max(1, e.timeStamp - d.t);
		const away = d.dy > DISMISS_DOWN_PX || speed > FLICK_PX_PER_MS;
		el.style.transition = 'transform 0.2s ease, opacity 0.2s ease';
		if (away && onDismiss) {
			el.style.transform = `translateX(-50%) translateY(${d.dy + 120}px)`;
			el.style.opacity = '0';
			onDismiss();
		} else {
			el.style.transform = '';
			el.style.opacity = '';
		}
	}

	function onClickCapture(e: ReactMouseEvent<HTMLDivElement>) {
		if (suppressClick.current) {
			e.preventDefault();
			e.stopPropagation();
		}
	}

	return (
		<div
			ref={ref}
			className={`toast${visible ? ' show' : ''}${action ? ' has-action' : ''}`}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerEnd}
			onPointerCancel={onPointerEnd}
			onClickCapture={onClickCapture}
		>
			{message}
			{action && (
				<button type="button" className="toast-action" onClick={action.onClick}>
					{action.label}
				</button>
			)}
		</div>
	);
}

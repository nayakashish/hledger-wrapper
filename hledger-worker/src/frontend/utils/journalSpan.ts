/** GET /api/journal-span: the active journal's dates and its reference date. */
export interface JournalSpan {
	first: string | null;
	last: string | null;
	ref_date: string;
	live: boolean;
}

/** The dates every view works from, so a past or multi-year journal is shown
 * as of its own dates instead of the device's. */
export interface JournalDates {
	refDate: string;
	refMonth: string;
	isLive: boolean;
	/** Every month from the first entry to the last (or today, if later), oldest first. */
	months: string[];
	/** January of the reference year through the reference month. */
	chartMonths: string[];
	heatmapStart: string;
	heatmapEnd: string;
}

/** Every YYYY-MM from `from` to `to` inclusive, oldest first. */
export function monthRange(from: string, to: string): string[] {
	const months: string[] = [];
	let y = Number(from.slice(0, 4));
	let m = Number(from.slice(5, 7));
	const endY = Number(to.slice(0, 4));
	const endM = Number(to.slice(5, 7));
	while (y < endY || (y === endY && m <= endM)) {
		months.push(`${y}-${String(m).padStart(2, '0')}`);
		m++;
		if (m > 12) { m = 1; y++; }
	}
	return months;
}

/** Falls back to `today` (YYYY-MM-DD) when the span is unknown, which is how
 * the app behaved before it knew about spans. */
export function journalDates(span: JournalSpan | null | undefined, today: string): JournalDates {
	const refDate = span?.ref_date ?? today;
	const isLive = span?.live ?? true;
	const refMonth = refDate.slice(0, 7);
	const refYear = refDate.slice(0, 4);
	const first = span?.first ?? refDate;
	const last = span?.last && span.last > refDate ? span.last : refDate;
	return {
		refDate,
		refMonth,
		isLive,
		months: monthRange(first.slice(0, 7), last.slice(0, 7)),
		chartMonths: monthRange(`${refYear}-01`, refMonth),
		heatmapStart: `${first.slice(0, 4)}-01-01`,
		heatmapEnd: isLive ? refDate : `${refYear}-12-31`,
	};
}

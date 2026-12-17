interface Props {
	/** The page in view, following the swipe live: 0 is the month, 1 the year. */
	shown: number;
	go: (page: number) => void;
	month: string;
	/** Months that can be picked, newest first. */
	months: string[];
	onMonthChange: (month: string) => void;
	year: string;
}

// Names the two Dashboard pages either side of the dots. The page in view is
// bold; the other is a tap target. On the month page its name picks the month.
export default function DashboardPeriodHeader({ shown, go, month, months, onMonthChange, year }: Props) {
	const label = (ym: string) => {
		const dt = new Date(ym + '-01T00:00:00');
		return ym.startsWith(year)
			? dt.toLocaleDateString('en-CA', { month: 'long' })
			: dt.toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
	};

	return (
		<div className="period-header">
			{shown === 0 ? (
				<span className="period-title period-pick active">
					<select
						className="period-select"
						value={month}
						onChange={e => onMonthChange(e.target.value)}
						aria-label="Month"
					>
						{months.map(m => <option key={m} value={m}>{label(m)}</option>)}
					</select>
					<span className="period-chevron" aria-hidden="true">▾</span>
				</span>
			) : (
				<button className="period-title period-month" onClick={() => go(0)}>{label(month)}</button>
			)}
			<div className="swipe-dots" role="tablist">
				{['Month', 'Year'].map((name, i) => (
					<button
						key={name}
						role="tab"
						aria-selected={i === shown}
						aria-label={name}
						className={`swipe-dot${i === shown ? ' active' : ''}`}
						onClick={() => go(i)}
					/>
				))}
			</div>
			<button className={`period-title period-year${shown === 1 ? ' active' : ''}`} onClick={() => go(1)}>
				{year}
			</button>
		</div>
	);
}

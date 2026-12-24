import PeriodSelect from './PeriodSelect';

interface Props {
	/** The page in view, following the swipe live: 0 is the month, 1 the year. */
	shown: number;
	go: (page: number) => void;
	month: string;
	/** Months that can be picked, newest first. */
	months: string[];
	onMonthChange: (month: string) => void;
	year: string;
	/** Years that can be picked, newest first. */
	years: string[];
	onYearChange: (year: string) => void;
}

// Names the two Dashboard pages either side of the dots. The page in view is
// bold and picks its period; the other is a tap target that switches to it.
export default function DashboardPeriodHeader({
	shown, go, month, months, onMonthChange, year, years, onYearChange,
}: Props) {
	const monthName = (ym: string) => {
		const dt = new Date(ym + '-01T00:00:00');
		return ym.startsWith(year)
			? dt.toLocaleDateString('en-CA', { month: 'long' })
			: dt.toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
	};

	return (
		<div className="period-header">
			{shown === 0 ? (
				<PeriodSelect
					value={month}
					options={months.map(m => ({ value: m, label: monthName(m) }))}
					onChange={onMonthChange}
					ariaLabel="Month"
				/>
			) : (
				<button className="period-title period-month" onClick={() => go(0)}>{monthName(month)}</button>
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
			{shown === 1 && years.length > 1 ? (
				<PeriodSelect
					value={year}
					options={years.map(y => ({ value: y, label: y }))}
					onChange={onYearChange}
					ariaLabel="Year"
				/>
			) : (
				<button className={`period-title period-year${shown === 1 ? ' active' : ''}`} onClick={() => go(1)}>
					{year}
				</button>
			)}
		</div>
	);
}

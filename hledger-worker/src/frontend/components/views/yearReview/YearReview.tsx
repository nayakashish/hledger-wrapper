import { useMemo } from 'react';
import { useJournalDates } from '../../../context/JournalSpanContext';
import {
	buildMonthPoints, categoryTotals, transactionCount, yearsOf, yearTotals,
} from '../../../utils/yearSummary';
import type { DailyTotal, MonthlyData } from '../../../types';
import { DARK_TEAL, TEAL } from '../chartTheme';
import YearAtAGlance from './YearAtAGlance';
import MonthlyAmountCard from './MonthlyAmountCard';
import SavedEachMonthCard from './SavedEachMonthCard';
import WhereMoneyWentCard from './WhereMoneyWentCard';

// The Dashboard's Year view, lazy-loaded like DashboardCharts because it
// also needs recharts.

interface Props {
	monthly: MonthlyData;
	dailyTotals: DailyTotal[] | null;
	/** Picked in the Dashboard header. */
	year: string;
}

export default function YearReview({ monthly, dailyTotals, year: picked }: Props) {
	const { months, refMonth, isLive } = useJournalDates();
	const refYear = refMonth.slice(0, 4);
	const pastMonths = useMemo(() => months.filter(m => m <= refMonth), [months, refMonth]);
	const years = useMemo(() => yearsOf(pastMonths), [pastMonths]);

	// A journal switch can leave a year the new journal doesn't have.
	const year = years.includes(picked) ? picked : refYear;
	const partial = isLive && year === refYear;

	const yearMonths = useMemo(() => pastMonths.filter(m => m.startsWith(year)), [pastMonths, year]);
	const points = useMemo(() => buildMonthPoints(monthly, yearMonths), [monthly, yearMonths]);
	const categories = useMemo(() => categoryTotals(monthly, yearMonths), [monthly, yearMonths]);

	return (
		<>
			<YearAtAGlance
				year={year}
				totals={yearTotals(points)}
				txnCount={transactionCount(dailyTotals, year)}
				partial={partial}
			/>
			<MonthlyAmountCard title="Income by Month" points={points} dataKey="income" color={DARK_TEAL} partial={partial} />
			<MonthlyAmountCard title="Spending by Month" points={points} dataKey="expenses" color={TEAL} partial={partial} />
			<SavedEachMonthCard points={points} />
			<WhereMoneyWentCard categories={categories} />
		</>
	);
}

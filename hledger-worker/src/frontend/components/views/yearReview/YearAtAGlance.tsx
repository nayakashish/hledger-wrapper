import type { ReactNode } from 'react';
import MaskedAmount from '../../MaskedAmount';
import { amountClass } from '../../../utils/format';
import type { YearTotals } from '../../../utils/yearSummary';

interface Props {
	year: string;
	totals: YearTotals;
	txnCount: number | null;
	partial: boolean;
}

export default function YearAtAGlance({ year, totals, txnCount, partial }: Props) {
	const tiles: { label: string; value: ReactNode }[] = [
		{ label: 'Income', value: <MaskedAmount value={totals.income} /> },
		{ label: 'Spent', value: <MaskedAmount value={totals.expenses} /> },
		{ label: 'Net saved', value: <MaskedAmount value={totals.net} className={amountClass(totals.net)} /> },
		{
			label: 'Savings rate',
			value: totals.savingsRate === null ? 'n/a' : `${Math.round(totals.savingsRate * 100)}%`,
		},
	];
	if (txnCount !== null) tiles.push({ label: 'Transactions', value: txnCount.toLocaleString('en-CA') });

	return (
		<div className="dash-chart-card">
			<div className="dash-chart-header">
				<span className="dash-chart-title">{partial ? `${year} So Far` : `${year} at a Glance`}</span>
			</div>
			<div className="year-stats">
				{tiles.map(t => (
					<div key={t.label} className="year-stat">
						<span className="year-stat-label">{t.label}</span>
						<span className="year-stat-value">{t.value}</span>
					</div>
				))}
			</div>
		</div>
	);
}

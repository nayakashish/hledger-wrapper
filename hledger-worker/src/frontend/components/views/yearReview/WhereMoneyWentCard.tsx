import MaskedAmount from '../../MaskedAmount';
import type { CategoryTotal } from '../../../utils/yearSummary';

export default function WhereMoneyWentCard({ categories }: { categories: CategoryTotal[] }) {
	if (categories.length === 0) return null;
	const top = categories[0].share;

	return (
		<div className="dash-chart-card">
			<div className="dash-chart-header">
				<span className="dash-chart-title">Where the Money Went</span>
			</div>
			{categories.map(c => (
				<div key={c.cat} className="pace-row">
					<span className="pace-label">{c.cat}</span>
					<div className="pace-bar-track">
						<div className="pace-bar-fill" style={{ width: `${((c.share / top) * 100).toFixed(1)}%` }} />
					</div>
					<MaskedAmount value={c.total} className="share-amount" />
					<span className="pace-pct">{Math.round(c.share * 100)}%</span>
				</div>
			))}
		</div>
	);
}

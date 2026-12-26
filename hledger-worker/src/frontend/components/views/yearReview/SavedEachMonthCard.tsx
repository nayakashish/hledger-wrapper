import { ComposedChart, Bar, Cell, Line, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts';
import { usePrivacy } from '../../../context/PrivacyContext';
import MaskedAmount from '../../MaskedAmount';
import { fmtK } from '../../../utils/format';
import { withRunningTotal } from '../../../utils/yearSummary';
import type { MonthPoint } from '../../../utils/yearSummary';
import { AXIS_TICK, CORAL, DARK_TEAL, TEAL, TOOLTIP_STYLE } from '../chartTheme';

export default function SavedEachMonthCard({ points }: { points: MonthPoint[] }) {
	const { privacyMode } = usePrivacy();
	const data = withRunningTotal(points);
	const saved = data[data.length - 1]?.saved ?? 0;
	const tick = (v: number) => (privacyMode ? '' : fmtK(v));

	if (data.length === 0) return null;

	return (
		<div className="dash-chart-card">
			<div className="dash-chart-header">
				<span className="dash-chart-title">Saved Each Month</span>
			</div>
			<ResponsiveContainer width="100%" height={160}>
				<ComposedChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
					<XAxis dataKey="month" tick={AXIS_TICK} axisLine={false} tickLine={false} />
					<YAxis yAxisId="net" tickFormatter={tick} tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} />
					<YAxis yAxisId="saved" orientation="right" tickFormatter={tick} tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} />
					<Tooltip
						formatter={(v, name) => [
							privacyMode ? '••••' : `$${Number(v).toFixed(2)}`,
							name === 'saved' ? 'Saved so far' : 'Net this month',
						]}
						labelStyle={{ fontSize: 11 }}
						contentStyle={TOOLTIP_STYLE}
					/>
					<ReferenceLine yAxisId="net" y={0} stroke="var(--border)" />
					<Bar yAxisId="net" dataKey="net" radius={[4, 4, 0, 0]}>
						{data.map(p => <Cell key={p.ym} fill={p.net >= 0 ? TEAL : CORAL} />)}
					</Bar>
					<Line yAxisId="saved" dataKey="saved" stroke={DARK_TEAL} strokeWidth={2} dot={false} />
				</ComposedChart>
			</ResponsiveContainer>
			<div className="cat-legend">
				<div className="cat-legend-item">
					<span className="cat-legend-dot" style={{ background: TEAL }} />
					<span>Net each month (left)</span>
				</div>
				<div className="cat-legend-item">
					<span className="cat-legend-dot" style={{ background: DARK_TEAL }} />
					<span>Saved so far (right)</span>
				</div>
			</div>
			<div className="pace-detail">
				Saved over the year: <MaskedAmount value={saved} />
			</div>
		</div>
	);
}

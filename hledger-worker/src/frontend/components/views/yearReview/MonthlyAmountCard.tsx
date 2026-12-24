import { BarChart, Bar, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts';
import { usePrivacy } from '../../../context/PrivacyContext';
import MaskedAmount from '../../MaskedAmount';
import { fmtK } from '../../../utils/format';
import { monthExtremes } from '../../../utils/yearSummary';
import type { MonthPoint } from '../../../utils/yearSummary';
import { AXIS_TICK, TOOLTIP_STYLE } from '../chartTheme';

interface Props {
	title: string;
	points: MonthPoint[];
	dataKey: 'income' | 'expenses';
	color: string;
	/** The last month is still in progress, so it is left out of the average and extremes. */
	partial: boolean;
}

export default function MonthlyAmountCard({ title, points, dataKey, color, partial }: Props) {
	const { privacyMode } = usePrivacy();
	const complete = partial ? points.slice(0, -1) : points;
	const total = points.reduce((s, p) => s + p[dataKey], 0);
	const avg = complete.length > 0 ? complete.reduce((s, p) => s + p[dataKey], 0) / complete.length : null;
	const extremes = monthExtremes(complete, dataKey);
	const label = dataKey === 'income' ? 'Income' : 'Spent';

	if (total <= 0.005) return null;

	return (
		<div className="dash-chart-card">
			<div className="dash-chart-header">
				<span className="dash-chart-title">{title}</span>
			</div>
			<ResponsiveContainer width="100%" height={150}>
				<BarChart data={points} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
					<XAxis dataKey="month" tick={AXIS_TICK} axisLine={false} tickLine={false} />
					<YAxis tickFormatter={v => (privacyMode ? '' : fmtK(v))} tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} />
					<Tooltip
						formatter={v => [privacyMode ? '••••' : `$${Number(v).toFixed(2)}`, label]}
						labelStyle={{ fontSize: 11 }}
						contentStyle={TOOLTIP_STYLE}
					/>
					{avg !== null && <ReferenceLine y={avg} stroke="var(--text-muted)" strokeDasharray="4 3" />}
					<Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} />
				</BarChart>
			</ResponsiveContainer>
			<div className="pace-detail">
				Total: <MaskedAmount value={total} />
				{avg !== null && <> · Monthly avg (dashed): <MaskedAmount value={avg} /></>}
				{extremes && (
					<>
						<br />
						Highest: {extremes.high.month} (<MaskedAmount value={extremes.high[dataKey]} />)
						{' · '}Lowest: {extremes.low.month} (<MaskedAmount value={extremes.low[dataKey]} />)
					</>
				)}
			</div>
		</div>
	);
}

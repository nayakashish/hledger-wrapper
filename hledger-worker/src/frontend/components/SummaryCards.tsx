import { amountClass } from '../utils/format';
import type { EverydaySummary } from '../types';
import MaskedAmount from './MaskedAmount';

interface Props {
	everyday: EverydaySummary | null;
}

// Everyday accounts only, so a savings or investment account never shows here.
// The third tile is a placeholder until a better metric is chosen.
export default function SummaryCards({ everyday }: Props) {
	if (!everyday) return null;

	const net = everyday.cash - everyday.owing;

	return (
		<div className="summary-cards">
			<div className="summary-card">
				<div className="card-label">Everyday cash</div>
				<div className="card-value amount-positive">
					<MaskedAmount value={everyday.cash} />
				</div>
			</div>
			<div className="summary-card">
				<div className="card-label">Cards owing</div>
				<div className="card-value amount-negative">
					<MaskedAmount value={everyday.owing} />
				</div>
			</div>
			<div className="summary-card">
				<div className="card-label">Everyday net</div>
				<div className={`card-value ${amountClass(net)}`}>
					<MaskedAmount value={net} />
				</div>
			</div>
		</div>
	);
}

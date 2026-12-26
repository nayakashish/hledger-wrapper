interface Props {
	value: string;
	/** Newest first. */
	options: { value: string; label: string }[];
	onChange: (value: string) => void;
	ariaLabel: string;
}

// A native picker that reads as the bold period name in the Dashboard header.
export default function PeriodSelect({ value, options, onChange, ariaLabel }: Props) {
	return (
		<span className="period-title period-pick active">
			<select className="period-select" value={value} onChange={e => onChange(e.target.value)} aria-label={ariaLabel}>
				{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
			</select>
			<span className="period-chevron" aria-hidden="true">▾</span>
		</span>
	);
}

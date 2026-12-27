import { useState } from 'react';
import { apiPut } from '../../utils/api';
import { everydayRows, type EverydayRow } from '../../utils/everyday';
import type { EverydaySummary } from '../../types';

interface Props {
	declared: string[];
	everyday: EverydaySummary | null;
	onChange: (summary: EverydaySummary) => void;
	showToast: (msg: string, duration?: number) => void;
}

function rowNote(row: EverydayRow): string {
	if (row.via) return `On through ${row.via}`;
	if (row.locked) return 'Has transactions. Can be turned off at the new year';
	if (row.hasHistory) return 'Has transactions. Any not scanned yet will show in Envelopes';
	return '';
}

export default function EverydayAccountsSection({ declared, everyday, onChange, showToast }: Props) {
	const [saving, setSaving] = useState<string | null>(null);

	if (!everyday) {
		return <div className="settings-hint">Everyday accounts load with the envelopes. Sync to try again.</div>;
	}

	const rows = everydayRows(declared, everyday.used_accounts, everyday.accounts);

	const toggle = async (row: EverydayRow) => {
		if (saving || row.via || row.locked) return;
		setSaving(row.account);
		try {
			// One change, applied by the server to its own list, so a stale copy here can't undo anything.
			const next = await apiPut<EverydaySummary>('/api/envelopes/everyday', {
				account: row.account,
				on: !row.on,
			});
			onChange(next);
		} catch (e) {
			showToast('Not saved: ' + (e instanceof Error ? e.message : String(e)), 4000);
		} finally {
			setSaving(null);
		}
	};

	return (
		<>
			{rows.map(row => {
				const note = rowNote(row);
				return (
					<button
						key={row.account}
						className={`everyday-row${row.on ? ' on' : ''}`}
						onClick={() => void toggle(row)}
						disabled={saving !== null || row.via !== null || row.locked}
						role="switch"
						aria-checked={row.on}
					>
						<span className="everyday-row-main">
							<span className="everyday-row-name">{row.account}</span>
							{note && <span className="everyday-row-note">{note}</span>}
						</span>
						<span className="everyday-switch" aria-hidden="true" />
					</button>
				);
			})}
			<div className="settings-hint">
				The home tiles and the envelope sync count only these. New accounts start off.
				Turn on a new chequing account or card before you use it. Savings, investments
				and loans can stay off: money moving to or from them shows in Envelopes.
			</div>
		</>
	);
}

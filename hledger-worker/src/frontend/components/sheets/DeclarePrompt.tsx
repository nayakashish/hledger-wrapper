import { isLiquidAccount } from '../../utils/everyday';

interface Props {
	account: string;
	everyday: boolean;
	onEverydayChange: (on: boolean) => void;
}

// Shown under the preview when the journal check refused an undeclared
// account. The full name is spelled out so a typo is caught before it's declared.
export default function DeclarePrompt({ account, everyday, onEverydayChange }: Props) {
	return (
		<div className="declare-prompt" role="alert">
			<div className="declare-prompt-title">New account</div>
			<div className="declare-prompt-name">{account}</div>
			<div className="declare-prompt-text">
				This account isn't in your accounts file. Check the spelling, then declare
				it to add it there in the same save. To use an existing account instead,
				edit the entry.
			</div>
			{isLiquidAccount(account) && (
				<button
					className={`everyday-row${everyday ? ' on' : ''}`}
					onClick={() => onEverydayChange(!everyday)}
					role="switch"
					aria-checked={everyday}
				>
					<span className="everyday-row-main">
						<span className="everyday-row-name">Everyday account</span>
						<span className="everyday-row-note">
							Counted on the home screen and in envelopes. Turn on for a chequing account or card you spend from.
						</span>
					</span>
					<span className="everyday-switch" aria-hidden="true" />
				</button>
			)}
		</div>
	);
}

import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { ChevronLeftIcon, CloseIcon } from '../Icons';
import EntryPreview from '../EntryPreview';
import DeclarePrompt from './DeclarePrompt';
import { apiPut } from '../../utils/api';
import { everydayByDefault, isLiquidAccount } from '../../utils/everyday';
import type { AddFormState, PredictedPosting, Preset } from '../../types';
import { localDate } from '../../utils/format';

// The free-form flow, unchanged: what every entry used to walk through.
const STANDARD_STEPS = ['date', 'description', 'account1', 'amount1', 'account2', 'amount2', 'preview'] as const;

type Step = 'preset' | 'party' | typeof STANDARD_STEPS[number];

const STEP_TITLES: Record<Step, string> = {
	preset: 'Add',
	date: 'Date',
	party: 'Who',
	description: 'Description',
	account1: 'Account 1',
	amount1: 'Amount',
	account2: 'Account 2',
	amount2: 'Amount 2',
	preview: 'Preview',
};

/**
 * The steps a preset walks. A preset's debit side is `account1` and its credit
 * side `account2`, which is the order the form already stores them in — so a
 * preset only prefills and skips, it never reshapes the entry.
 *
 * This vocabulary is deliberately closed. A preset that wants a step of its
 * own is a design decision, not a patch: one bespoke step type per preset is
 * how this component turns back into the pile of conditionals the fixed
 * seven-step constant was better than.
 */
function stepsFor(preset: Preset | null): Step[] {
	if (!preset || preset.free_form) return ['preset', ...STANDARD_STEPS];
	return [
		'preset',
		'date',
		...(preset.asks_party ? ['party' as Step] : []),
		// A preset with no title template has nothing to call the entry, so it
		// asks — an expense or an account transfer needs a description the same
		// way the free-form flow does.
		...(preset.title ? [] : ['description' as Step]),
		...(preset.debit?.pick ? ['account1' as Step] : []),
		...(preset.credit?.pick ? ['account2' as Step] : []),
		'amount1',
		'preview',
	];
}

/**
 * Focus a step's field as soon as it mounts, and select whatever is in it.
 *
 * This has to happen synchronously in a layout effect, not behind a timeout.
 * React flushes a tap handler's render before the browser yields, so a layout
 * effect still runs inside the gesture that advanced the step — which is what
 * lets iOS treat the focus as user-initiated and actually raise the keyboard.
 * From a `setTimeout` the gesture is over, iOS ignores the focus, and the
 * field ends up needing a second tap of its own.
 */
function useAutoFocus(ref: React.RefObject<HTMLInputElement | null>, select = false, enabled = true) {
	useLayoutEffect(() => {
		const el = ref.current;
		if (!enabled || !el) return;
		el.focus();
		if (select) el.select();
	}, [ref, select, enabled]);
}

/**
 * Blur handling for a suggestion list whose items pick on click.
 *
 * A touch on the list may be the start of a scroll, so items pick on `click`
 * (which a scroll never produces) rather than `pointerdown`. While a finger
 * is on the list, the input's blur must not close it, or the list vanishes
 * before the click lands. `preventDefault` on `pointerdown` keeps focus in the
 * input in the first place; the ref covers browsers that blur anyway.
 * `pointercancel` is what iOS fires when the touch turns into a scroll.
 */
function useSuggestionListBlur(close: () => void) {
	const picking = useRef(false);
	const onBlur = () => { setTimeout(() => { if (!picking.current) close(); }, 0); };
	// Cleared after a delay, not at once: a blur that follows the lift
	// arrives before the click it belongs to.
	const release = () => { setTimeout(() => { picking.current = false; }, 400); };
	const listProps = {
		onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); picking.current = true; },
		onPointerUp: release,
		onPointerCancel: () => { picking.current = false; },
	};
	return { onBlur, listProps };
}

/** Fill a preset's title template, e.g. "e-transfer to {name}", and append an
 * optional note as an hledger inline comment — the same "  ; note" convention
 * the inbox review uses. */
function fillTitle(title: string | undefined, party: string, note = ''): string {
	const filled = (title ?? '').replace('{name}', party.trim());
	const n = note.trim();
	return n ? `${filled}  ; ${n}` : filled;
}

interface Props {
	isOpen: boolean;
	onClose: () => void;
	onSuccess: (commit?: string) => Promise<void>;
	accountsList: string[];
	descriptionsList: string[];
	presets: Preset[];
	showToast: (msg: string, duration?: number) => void;
}

export default function AddSheet({
	isOpen,
	onClose,
	onSuccess,
	accountsList,
	descriptionsList,
	presets,
	showToast,
}: Props) {
	const [stepIdx, setStepIdx] = useState(0);
	const [preset, setPreset] = useState<Preset | null>(null);
	const [form, setForm] = useState<AddFormState>({});
	const [submitting, setSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState('');
	// hledger's reason for refusing the entry, shown under the preview.
	const [checkError, setCheckError] = useState('');
	// The undeclared account the check named, offered for declaring.
	const [newAccount, setNewAccount] = useState<string | null>(null);
	// Accounts confirmed for declaring, with the Everyday switch for each.
	const [declared, setDeclared] = useState<Record<string, boolean>>({});
	// One key per draft text: a retry of the same entry reuses it, so the API
	// returns the first save instead of adding a copy. Editing makes a new one.
	const draftKey = useRef<{ text: string; key: string } | null>(null);

	useBodyScrollLock(isOpen);

	useEffect(() => {
		if (isOpen) {
			setStepIdx(0);
			setPreset(null);
			setForm({});
			setSubmitting(false);
			setSubmitError('');
			setCheckError('');
			setNewAccount(null);
			setDeclared({});
			draftKey.current = null;
		}
	}, [isOpen]);

	if (!isOpen) return null;

	const steps = stepsFor(preset);
	const step = steps[stepIdx];
	const progress = ((stepIdx + 1) / steps.length) * 100;

	// An account step borrows its title from the preset's own wording, so a
	// transfer says "To"/"From" rather than "Account 1"/"Account 2".
	const title =
		step === 'account1' && preset?.debit ? preset.debit.label :
		step === 'account2' && preset?.credit ? preset.credit.label :
		STEP_TITLES[step];

	const goBack = () => {
		if (stepIdx === 0) { onClose(); return; }
		setStepIdx(i => i - 1);
	};

	const goNext = () => setStepIdx(i => i + 1);

	const updateForm = (patch: Partial<AddFormState>) =>
		setForm(prev => ({ ...prev, ...patch }));

	const choosePreset = (picked: Preset) => {
		setPreset(picked);
		setForm(picked.free_form ? {} : {
			_preset: picked.id,
			description: picked.title ?? '',
			account1: picked.debit?.account ?? '',
			account2: picked.credit?.account ?? '',
		});
		setStepIdx(1);
	};

	// After a save that declared accounts, turn on the ones marked Everyday.
	// A failure here leaves the entry saved, so it only needs a note.
	const turnOnEveryday = async (accounts: string[]) => {
		for (const account of accounts) {
			try {
				await apiPut('/api/envelopes/everyday', { account, on: true });
			} catch (e) {
				showToast(`Saved, but ${account} isn't everyday yet: ` + (e instanceof Error ? e.message : String(e)) + '. Turn it on in Settings.', 6000);
			}
		}
	};

	const handleSubmit = async (rawEntry: string, declare: Record<string, boolean>) => {
		setSubmitting(true);
		setSubmitError('');
		setCheckError('');
		setNewAccount(null);
		// Only accounts still in the text: an edit may have replaced one with an existing account.
		const toDeclare = Object.keys(declare).filter(a => rawEntry.includes(a));
		if (draftKey.current?.text !== rawEntry) {
			draftKey.current = { text: rawEntry, key: crypto.randomUUID() };
		}
		try {
			const r = await fetch('/api/add', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'Idempotency-Key': draftKey.current.key },
				body: JSON.stringify({ raw_entry: rawEntry, declare: toDeclare }),
			});
			if (!r.ok) {
				const err = await r.json() as { detail?: unknown; undeclared_account?: string | null };
				// A failed journal check is a 422 with hledger's text; the draft stays for fixing.
				if (r.status === 422 && typeof err.detail === 'string') {
					setCheckError(err.detail);
					const account = err.undeclared_account;
					if (account && !toDeclare.includes(account)) {
						setNewAccount(account);
						setDeclared(prev => ({ ...prev, [account]: prev[account] ?? everydayByDefault(account) }));
					}
					setSubmitting(false);
					return;
				}
				throw new Error(typeof err.detail === 'string' ? err.detail : String(r.status));
			}
			const saved = await r.json() as { commit?: string };
			await turnOnEveryday(toDeclare.filter(a => isLiquidAccount(a) && declare[a]));
			onClose();
			await onSuccess(saved.commit);
		} catch (e) {
			setSubmitError('Failed to save: ' + (e instanceof Error ? e.message : String(e)));
			setSubmitting(false);
		}
	};

	return (
		<div className="add-sheet">
			<div className="add-sheet-inner">
				<div className="add-header">
					<button
						className="add-back"
						style={{ visibility: stepIdx === 0 ? 'hidden' : 'visible' }}
						onClick={goBack}
						aria-label="Back"
					>
						<ChevronLeftIcon />
					</button>
					<span className="add-title">{title}</span>
					<button className="add-close" onClick={onClose} aria-label="Close">
						<CloseIcon />
					</button>
				</div>
				<div className="add-progress">
					<div className="add-progress-bar" style={{ width: `${progress}%` }} />
				</div>
				<div className="add-body">
					{submitError && <div className="error-msg">{submitError}</div>}
					{step === 'preset' && (
						<PresetStep presets={presets} onPick={choosePreset} />
					)}
					{step === 'party' && (
						<PartyStep
							label={preset?.id === 'receive-etransfer' ? 'Who sent it?' : 'Who is it going to?'}
							value={form.party}
							note={form.note}
							onNext={(party, note) => {
								updateForm({ party, note, description: fillTitle(preset?.title, party, note) });
								goNext();
							}}
						/>
					)}
					{step === 'date' && (
						<DateStep
							value={form.date}
							onChange={date => updateForm({ date })}
							onNext={goNext}
						/>
					)}
					{step === 'description' && (
						<DescriptionStep
							value={form.description}
							descriptionsList={descriptionsList}
							onChange={description => updateForm({ description })}
							onNext={async desc => {
								updateForm({ description: desc });
								let predicted: PredictedPosting | null = null;
								try {
									const r = await fetch('/api/lookup?description=' + encodeURIComponent(desc));
									if (r.ok) {
										const j = await r.json() as { match?: PredictedPosting };
										predicted = j.match || null;
									}
								} catch { /* ignore */ }
								// A description match is more specific than the
								// preset's shape, so let it preselect the sides
								// the form would otherwise ask about — but never
								// override a side the preset already resolved.
								const refined: Partial<AddFormState> = {};
								if (predicted && preset && !preset.free_form) {
									if (preset.debit?.pick && predicted.account1) refined.account1 = predicted.account1;
									if (preset.credit?.pick && predicted.account2) refined.account2 = predicted.account2;
								}
								updateForm({ _predicted: predicted, _amount2edited: false, ...refined });
								goNext();
							}}
						/>
					)}
					{(step === 'account1' || step === 'account2') && (
						<AccountStep
							key={step}
							label={
								step === 'account1'
									? (preset?.debit?.label ?? 'Account 1')
									: (preset?.credit?.label ?? 'Account 2')
							}
							filter={step === 'account1' ? preset?.debit?.prefixes : preset?.credit?.prefixes}
							value={form[step] ?? (form._predicted?.[step] ?? '')}
							accountsList={accountsList}
							onChange={val => updateForm({ [step]: val })}
							onNext={val => {
								updateForm({ [step]: val });
								goNext();
							}}
						/>
					)}
					{(step === 'amount1' || step === 'amount2') && (
						<AmountStep
							key={step}
							label={step === 'amount1' ? 'How much?' : 'Offsetting amount'}
							hint={step === 'amount2' ? 'Defaults to inverse of amount 1. Edit if needed.' : ''}
							defaultValue={
								step === 'amount2'
									? (form._amount2edited ? form.amount2 : (form.amount1 !== undefined ? -form.amount1 : undefined))
									: form.amount1
							}
							onNext={val => {
								updateForm({
									[step]: val,
									...(step === 'amount2' ? { _amount2edited: true } : {}),
								});
								goNext();
							}}
						/>
					)}
					{step === 'preview' && (
						<PreviewStep
							form={form}
							submitting={submitting}
							checkError={checkError}
							newAccount={newAccount}
							declared={declared}
							onDeclaredChange={setDeclared}
							onSubmit={handleSubmit}
							onBack={goBack}
						/>
					)}
				</div>
			</div>
		</div>
	);
}

// ── Step: Preset picker ───────────────────────────────────────────────────────

/** The resolved accounts, for the muted line under a preset's name. Only the
 * sides the journal actually answered for — a side you pick every time has
 * nothing useful to show here. */
function resolvedAccounts(preset: Preset): string {
	return [preset.debit, preset.credit]
		.filter(leg => leg && !leg.pick && leg.account)
		.map(leg => leg!.account)
		.join('  ·  ');
}

function PresetStep({
	presets,
	onPick,
}: {
	presets: Preset[];
	onPick: (p: Preset) => void;
}) {
	if (presets.length === 0) {
		// The catalog is fixed server-side and always has entries, so an empty
		// list means /api/presets did not answer — say so rather than looking
		// like a journal with nothing in it, and fall through to the flow that
		// needs no prefill at all.
		return (
			<>
				<div className="step-label">What kind of transaction?</div>
				<div className="step-options">
					<button
						className="step-option primary"
						onClick={() => onPick({ id: 'standard', label: 'Something else…', free_form: true, primary: true })}
					>
						Enter it manually
					</button>
				</div>
				<div className="step-hint">
					Presets need <code>/api/presets</code>, which did not respond.
				</div>
			</>
		);
	}

	return (
		<>
			<div className="step-label">What kind of transaction?</div>
			<div className="step-options">
				{presets.map(p => {
					const accounts = p.free_form ? '' : resolvedAccounts(p);
					return (
						<button
							key={p.id}
							className={`step-option${p.primary ? ' primary' : ''}`}
							onClick={() => onPick(p)}
						>
							{p.label}
							{accounts && <span className="preset-accounts">{accounts}</span>}
						</button>
					);
				})}
			</div>
		</>
	);
}

// ── Step: Party (the other person, for e-transfers) ───────────────────────────

function PartyStep({
	label,
	value,
	note,
	onNext,
}: {
	label: string;
	value?: string;
	note?: string;
	onNext: (party: string, note: string) => void;
}) {
	const [text, setText] = useState(value || '');
	const [noteText, setNoteText] = useState(note || '');
	const inputRef = useRef<HTMLInputElement>(null);

	useAutoFocus(inputRef);

	const advance = () => { if (text.trim()) onNext(text.trim(), noteText); };

	return (
		<>
			<div className="step-label">{label}</div>
			<input
				ref={inputRef}
				type="text"
				className="step-input"
				placeholder="Name"
				value={text}
				autoComplete="off"
				autoCorrect="off"
				spellCheck={false}
				onChange={e => setText(e.target.value)}
				onKeyDown={e => { if (e.key === 'Enter') advance(); }}
			/>
			<div className="step-label">What for? <span className="step-optional">optional</span></div>
			<input
				type="text"
				className="step-input"
				placeholder="e.g. paid back for dinner"
				value={noteText}
				autoComplete="off"
				onChange={e => setNoteText(e.target.value)}
				onKeyDown={e => { if (e.key === 'Enter') advance(); }}
			/>
			<button className="step-next" disabled={!text.trim()} onClick={advance}>
				Continue
			</button>
		</>
	);
}

// ── Step: Date ────────────────────────────────────────────────────────────────

function DateStep({
	value,
	onChange,
	onNext,
}: {
	value?: string;
	onChange: (d: string) => void;
	onNext: () => void;
}) {
	const today = new Date();
	const yesterday = new Date(today);
	yesterday.setDate(today.getDate() - 1);
	const fmt = localDate;
	const fmtLabel = (d: Date) =>
		d.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });

	const [selected, setSelected] = useState(value || fmt(today));
	const [showPicker, setShowPicker] = useState(false);

	const select = (d: string) => { setSelected(d); onChange(d); };

	return (
		<>
			<div className="step-label">Select a date</div>
			<div className="step-options">
				<button
					className={`step-option${selected === fmt(today) ? ' selected' : ''}`}
					onClick={() => { select(fmt(today)); setShowPicker(false); }}
				>
					Today &nbsp;
					<span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{fmtLabel(today)}</span>
				</button>
				<button
					className={`step-option${selected === fmt(yesterday) ? ' selected' : ''}`}
					onClick={() => { select(fmt(yesterday)); setShowPicker(false); }}
				>
					Yesterday &nbsp;
					<span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{fmtLabel(yesterday)}</span>
				</button>
				<button
					className={`step-option${showPicker ? ' selected' : ''}`}
					onClick={() => setShowPicker(true)}
				>
					{showPicker ? selected : 'Pick a date…'}
				</button>
			</div>
			{showPicker && (
				<input
					type="date"
					className="step-input"
					value={selected}
					onChange={e => select(e.target.value)}
					autoFocus
				/>
			)}
			<button className="step-next" onClick={() => { onChange(selected); onNext(); }}>
				Continue
			</button>
		</>
	);
}

// ── Step: Description ─────────────────────────────────────────────────────────

function DescriptionStep({
	value,
	descriptionsList,
	onChange,
	onNext,
}: {
	value?: string;
	descriptionsList: string[];
	onChange: (d: string) => void;
	onNext: (desc: string) => Promise<void>;
}) {
	const [text, setText] = useState(value || '');
	const [suggestions, setSuggestions] = useState<string[]>([]);
	const [loading, setLoading] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	useAutoFocus(inputRef);
	const listBlur = useSuggestionListBlur(() => setSuggestions([]));

	const handleInput = (val: string) => {
		setText(val);
		onChange(val);
		if (!val.trim() || descriptionsList.length === 0) { setSuggestions([]); return; }
		const q = val.toLowerCase();
		setSuggestions(descriptionsList.filter(d => d.toLowerCase().includes(q)).slice(0, 8));
	};

	const advance = async (desc: string) => {
		if (!desc.trim()) return;
		setLoading(true);
		await onNext(desc.trim());
		setLoading(false);
	};

	return (
		<>
			<div className="step-label">What was this for?</div>
			<div className="autocomplete-wrap">
				<input
					ref={inputRef}
					type="text"
					className="step-input"
					placeholder="e.g. Groceries, Rent, Salary"
					value={text}
					onChange={e => handleInput(e.target.value)}
					onBlur={listBlur.onBlur}
					onKeyDown={e => { if (e.key === 'Enter' && text.trim()) void advance(text); }}
				/>
				{suggestions.length > 0 && (
					<div className="autocomplete-list" {...listBlur.listProps}>
						{suggestions.map(s => (
							<div
								key={s}
								className="autocomplete-item"
								onClick={() => { setText(s); setSuggestions([]); onChange(s); }}
							>
								{s}
							</div>
						))}
					</div>
				)}
			</div>
			<button
				className="step-next"
				disabled={!text.trim() || loading}
				onClick={() => void advance(text)}
			>
				{loading ? 'Looking up...' : 'Continue'}
			</button>
		</>
	);
}

// ── Step: Account ─────────────────────────────────────────────────────────────

function AccountStep({
	label,
	filter,
	value,
	accountsList,
	onChange,
	onNext,
}: {
	label: string;
	/** "|"-separated account prefixes from the preset; unset means all accounts. */
	filter?: string;
	value: string;
	accountsList: string[];
	onChange: (v: string) => void;
	onNext: (v: string) => void;
}) {
	const [text, setText] = useState(value || '');
	const inputRef = useRef<HTMLInputElement>(null);

	// A preset narrows the list to its own prefixes, so "Category" offers
	// expense accounts and nothing else.
	const candidates = useMemo(() => {
		if (!filter) return accountsList;
		const prefixes = filter.split('|').filter(Boolean);
		return accountsList.filter(a => prefixes.some(pre => a.startsWith(pre)));
	}, [accountsList, filter]);

	// With a filter, the choices are worth showing before you type — that is
	// what makes a picked leg one tap instead of a typing exercise. A field
	// that is already filled in shows its answer instead: an open list would
	// sit on top of Continue.
	const initial = filter && !value ? candidates.slice(0, 8) : [];
	const [suggestions, setSuggestions] = useState<string[]>(initial);

	// A preset's account step already lists its choices, and raising the
	// keyboard would cover them — so focus only when there is nothing to show
	// and typing is the only way through.
	useAutoFocus(inputRef, false, !filter);

	const matching = (val: string) => {
		const q = val.toLowerCase();
		return candidates.filter(a => a.toLowerCase().includes(q)).slice(0, 8);
	};

	const handleInput = (val: string) => {
		setText(val);
		onChange(val);
		if (!val.trim()) { setSuggestions(filter ? candidates.slice(0, 8) : []); return; }
		setSuggestions(matching(val));
	};

	// Tapping a preset's field reopens its choices. Text that already names a
	// candidate is the current answer, not a query, so show the alternatives
	// rather than a list holding only itself.
	const openList = () => {
		if (!filter) return;
		const t = text.trim();
		setSuggestions(!t || candidates.includes(t) ? candidates.slice(0, 8) : matching(t));
	};

	const listBlur = useSuggestionListBlur(() => setSuggestions([]));

	// On a preset step the list is the choice, so picking an account answers
	// the step.
	const selectSuggestion = (s: string) => {
		setText(s);
		onChange(s);
		setSuggestions([]);
		onNext(s);
	};

	return (
		<>
			<div className="step-label">{label}</div>
			<div className="autocomplete-wrap">
				<input
					ref={inputRef}
					type="text"
					className="step-input"
					style={{ paddingRight: text ? 36 : 16 }}
					placeholder="e.g. expenses:food:groceries"
					value={text}
					autoComplete="off"
					autoCorrect="off"
					spellCheck={false}
					onChange={e => handleInput(e.target.value)}
					onFocus={openList}
					onBlur={listBlur.onBlur}
					onKeyDown={e => {
						if (e.key === 'Enter' && text.trim()) { setSuggestions([]); onNext(text.trim()); }
					}}
				/>
				{text && (
					<button
						className="input-clear-btn"
						aria-label="Clear"
						onPointerDown={e => { e.preventDefault(); handleInput(''); inputRef.current?.focus(); }}
					>
						<CloseIcon size={14} />
					</button>
				)}
				{suggestions.length > 0 && (
					<div className="autocomplete-list" {...listBlur.listProps}>
						{suggestions.map(s => (
							<div
								key={s}
								className="autocomplete-item"
								onClick={() => selectSuggestion(s)}
							>
								{s}
							</div>
						))}
					</div>
				)}
			</div>
			<button
				className="step-next"
				disabled={!text.trim()}
				onClick={() => { if (text.trim()) { setSuggestions([]); onNext(text.trim()); } }}
			>
				Continue
			</button>
		</>
	);
}

// ── Step: Amount ──────────────────────────────────────────────────────────────

function AmountStep({
	label,
	hint,
	defaultValue,
	onNext,
}: {
	label: string;
	hint: string;
	defaultValue?: number;
	onNext: (val: number) => void;
}) {
	const [text, setText] = useState(defaultValue !== undefined ? String(defaultValue) : '');
	const inputRef = useRef<HTMLInputElement>(null);

	useAutoFocus(inputRef, true);

	const advance = () => {
		const val = parseFloat(text);
		if (!isNaN(val)) onNext(val);
	};

	return (
		<>
			<div className="step-label">{label}</div>
			<input
				ref={inputRef}
				type="number"
				className="step-input"
				placeholder="0.00"
				step="0.01"
				inputMode="decimal"
				value={text}
				onChange={e => setText(e.target.value)}
				onKeyDown={e => { if (e.key === 'Enter') advance(); }}
			/>
			{hint && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 12 }}>{hint}</div>}
			<button className="step-next" onClick={advance} disabled={isNaN(parseFloat(text))}>
				Continue
			</button>
		</>
	);
}

// ── Step: Preview ─────────────────────────────────────────────────────────────

function PreviewStep({
	form,
	submitting,
	checkError,
	newAccount,
	declared,
	onDeclaredChange,
	onSubmit,
	onBack,
}: {
	form: AddFormState;
	submitting: boolean;
	checkError: string;
	newAccount: string | null;
	declared: Record<string, boolean>;
	onDeclaredChange: (declared: Record<string, boolean>) => void;
	onSubmit: (raw: string, declare: Record<string, boolean>) => Promise<void>;
	onBack: () => void;
}) {
	const { date, description, account1, amount1, account2 } = form;
	const amount2 = form.amount2 !== undefined ? form.amount2 : (amount1 !== undefined ? -amount1 : 0);
	const currency = '$';
	const fmt = (n: number) => currency + Math.abs(n).toFixed(2);
	const sign = (n: number) => n < 0 ? '-' : '';

	const entryText =
		`${date || ''} ${description || ''}\n` +
		`    ${account1 || ''}    ${sign(amount1 ?? 0)}${fmt(amount1 ?? 0)}\n` +
		`    ${account2 || ''}    ${sign(amount2)}${fmt(amount2)}`;

	const [text, setText] = useState(entryText);
	// Edited away, the prompt closes and a plain save no longer declares it.
	const offerDeclare = newAccount !== null && text.includes(newAccount);
	const withoutPrompted = Object.fromEntries(Object.entries(declared).filter(([a]) => a !== newAccount));

	return (
		<>
			<div className="step-label">Review entry</div>
			<div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6, fontWeight: 300 }}>
				Edit directly to add comments (use ; for inline comments)
			</div>
			<EntryPreview value={text} onChange={setText} />
			{offerDeclare ? (
				<DeclarePrompt
					account={newAccount}
					everyday={declared[newAccount] ?? false}
					onEverydayChange={on => onDeclaredChange({ ...declared, [newAccount]: on })}
				/>
			) : checkError && (
				<div className="check-error" role="alert">
					<div className="check-error-title">The journal check rejected this entry. Nothing was saved.</div>
					<pre className="check-error-detail">{checkError}</pre>
				</div>
			)}
			<button
				className="confirm-btn"
				disabled={submitting}
				onClick={() => void onSubmit(text, offerDeclare ? declared : withoutPrompted)}
			>
				{submitting ? 'Saving...' : offerDeclare ? 'Declare & Save' : 'Confirm & Save'}
			</button>
			<button className="cancel-btn" onClick={onBack}>Go back & edit</button>
		</>
	);
}

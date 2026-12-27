import { useState, useCallback, useEffect, useRef } from 'react';
import type {
	ViewName,
	AppCache,
	MonthlyData,
	Transaction,
	EnvelopeData,
	PendingTxn,
	DetailContent,
	BalanceRow,
	EverydaySummary,
	Preset,
} from './types';
import { formatSyncTime } from './utils/format';
import type { JournalSpan } from './utils/journalSpan';
import { loadRawEndpoint, apiGet, apiPost } from './utils/api';
import { PrivacyProvider } from './context/PrivacyContext';
import { JournalSpanProvider } from './context/JournalSpanContext';
import Banners from './components/Banners';
import Header from './components/Header';
import SyncRow from './components/SyncRow';
import SummaryCards from './components/SummaryCards';
import Nav from './components/Nav';
import DashboardView from './components/views/DashboardView';
import ReportsView from './components/views/ReportsView';
import TransactionsView from './components/views/TransactionsView';
import EnvelopesView from './components/views/EnvelopesView';
import AddSheet from './components/sheets/AddSheet';
import DetailSheet from './components/sheets/DetailSheet';
import AssignSheet from './components/sheets/AssignSheet';
import InboxSheet from './components/sheets/InboxSheet';
import SettingsSheet from './components/sheets/SettingsSheet';
import Toast, { type ToastAction } from './components/Toast';
import { useServerHealth } from './hooks/useServerHealth';
import { isServerDown } from './utils/serverHealth';

const CACHE_KEY = 'hledger_cache';
const SYNC_KEY = 'hledger_last_sync';
const ENV_CACHE_KEY = 'hledger_envelopes_v3';
// Tags which journal the caches above belong to, so a switch made on another
// device can be detected instead of silently rendering stale/foreign data.
// See temp/bug-fixing/fix-email-inbox-journal-targeting.md §4.2.
const JOURNAL_TAG_KEY = 'hledger_active_journal';

// null means "never tagged" — a fresh install, or a device upgrading from
// before this feature existed. That's distinct from "" (tagged, no journal
// selected) and must not be treated as a mismatch: doing so would wipe an
// otherwise-valid cache on every device's very first boot after this ships.
function readJournalTag(): string | null {
	try {
		return localStorage.getItem(JOURNAL_TAG_KEY);
	} catch {
		return null;
	}
}

function loadPersistedCache(): AppCache {
	try {
		const raw = localStorage.getItem(CACHE_KEY);
		return raw ? (JSON.parse(raw) as AppCache) : {};
	} catch {
		return {};
	}
}

function persistCache(cache: AppCache, envData: EnvelopeData | null) {
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
		localStorage.setItem(SYNC_KEY, new Date().toISOString());
		if (envData) localStorage.setItem(ENV_CACHE_KEY, JSON.stringify(envData));
	} catch {
		// storage full — ignore
	}
}

export default function App() {
	const [activeView, setActiveView] = useState<ViewName>('dashboard');
	const [cache, setCache] = useState<AppCache>(loadPersistedCache);
	const [envData, setEnvData] = useState<EnvelopeData | null>(() => {
		try {
			const r = localStorage.getItem(ENV_CACHE_KEY);
			return r ? (JSON.parse(r) as EnvelopeData) : null;
		} catch {
			return null;
		}
	});
	const [isOffline, setIsOffline] = useState(!navigator.onLine);
	const serverDown = useServerHealth();
	const [syncTimestamp, setSyncTimestamp] = useState(() => {
		try {
			const ts = localStorage.getItem(SYNC_KEY);
			return ts ? formatSyncTime(ts) : '';
		} catch {
			return '';
		}
	});
	const [isSyncing, setIsSyncing] = useState(false);
	const [syncKey, setSyncKey] = useState(0);
	const [accountsList, setAccountsList] = useState<string[]>(() => {
		try {
			const c = localStorage.getItem('hledger_accounts');
			return c ? (JSON.parse(c) as string[]) : [];
		} catch {
			return [];
		}
	});
	const [descriptionsList, setDescriptionsList] = useState<string[]>(() => {
		try {
			const c = localStorage.getItem('hledger_descriptions');
			return c ? (JSON.parse(c) as string[]) : [];
		} catch {
			return [];
		}
	});
	// Add-transaction presets, resolved server-side against this journal's
	// history. Cached like the account/description lists so the add sheet opens
	// instantly, and cleared on a journal switch for the same reason they are.
	const [presetsList, setPresetsList] = useState<Preset[]>(() => {
		try {
			const c = localStorage.getItem('hledger_presets');
			return c ? (JSON.parse(c) as Preset[]) : [];
		} catch {
			return [];
		}
	});
	// Last journal name these caches are known to belong to. Compared against
	// the server's active_journal (piggybacked on /api/inbox/count) to detect
	// a switch made on another device.
	const activeJournalRef = useRef(readJournalTag());
	// Bridges handleJournalSwitch (defined after refreshInboxCount, and
	// depending on it via loadAll) back into refreshInboxCount without an
	// initialization-order cycle in the useCallback dependency graph.
	const handleJournalSwitchRef = useRef<(journalName: string) => Promise<void>>(async () => {});

	// Sheets
	const [addSheetOpen, setAddSheetOpen] = useState(false);
	const [detailContent, setDetailContent] = useState<DetailContent | null>(null);
	const [assignTxn, setAssignTxn] = useState<PendingTxn | null>(null);
	const [inboxOpen, setInboxOpen] = useState(false);
	const [inboxPending, setInboxPending] = useState(0);
	const [settingsOpen, setSettingsOpen] = useState(false);

	// Toast
	const [toastMsg, setToastMsg] = useState('');
	const [toastVisible, setToastVisible] = useState(false);
	const [toastAction, setToastAction] = useState<ToastAction | null>(null);
	const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	const showToast = useCallback((msg: string, duration = 2500, action?: ToastAction) => {
		setToastMsg(msg);
		setToastAction(action ?? null);
		setToastVisible(true);
		if (toastTimer.current) clearTimeout(toastTimer.current);
		toastTimer.current = setTimeout(() => setToastVisible(false), duration);
	}, []);

	// Swiped away: hide now and drop the pending auto-hide.
	const dismissToast = useCallback(() => {
		if (toastTimer.current) clearTimeout(toastTimer.current);
		setToastVisible(false);
	}, []);

	// Online/offline
	useEffect(() => {
		const onOnline = () => setIsOffline(false);
		const onOffline = () => setIsOffline(true);
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);
		return () => {
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
		};
	}, []);

	// Either banner pushes the header down so it isn't covered.
	useEffect(() => {
		document.body.classList.toggle('has-banner', isOffline || serverDown);
	}, [isOffline, serverDown]);

	const fetchAccounts = useCallback(async () => {
		try {
			const json = await (
				await fetch('/api/accounts')
			).json() as { accounts?: string[] };
			const list = json.accounts || [];
			setAccountsList(list);
			localStorage.setItem('hledger_accounts', JSON.stringify(list));
		} catch {
			// fail silently
		}
	}, []);

	const fetchDescriptions = useCallback(async () => {
		try {
			const json = await (
				await fetch('/api/descriptions')
			).json() as { descriptions?: string[] };
			const list = json.descriptions || [];
			setDescriptionsList(list);
			localStorage.setItem('hledger_descriptions', JSON.stringify(list));
		} catch {
			// fail silently
		}
	}, []);

	const fetchPresets = useCallback(async () => {
		try {
			const json = await apiGet<{ presets?: Preset[] }>('/api/presets');
			const list = json.presets || [];
			setPresetsList(list);
			localStorage.setItem('hledger_presets', JSON.stringify(list));
		} catch {
			// fail silently — the picker falls back to the manual flow
		}
	}, []);

	const refreshInboxCount = useCallback(async () => {
		try {
			const r = await apiGet<{ pending?: number; active_journal?: string }>('/api/inbox/count');
			setInboxPending(r.pending || 0);

			// Cheap multi-device reconcile signal: if the server's active
			// journal no longer matches what our caches are tagged with, another
			// device switched it. Clear/reload instead of silently rendering
			// stale or foreign-journal data.
			const serverJournal = r.active_journal ?? '';
			if (activeJournalRef.current === null) {
				// First time this device has tagged its cache — adopt the
				// server's value without wiping a cache that may still be valid.
				try {
					localStorage.setItem(JOURNAL_TAG_KEY, serverJournal);
				} catch {
					// ignore
				}
				activeJournalRef.current = serverJournal;
			} else if (serverJournal !== activeJournalRef.current) {
				await handleJournalSwitchRef.current(serverJournal);
				showToast(`Journal changed to ${serverJournal || '(none)'} on another device`, 4000);
			}
		} catch {
			// fail silently
		}
	}, [showToast]);

	useEffect(() => {
		void refreshInboxCount();
	}, [refreshInboxCount]);

	// Re-check on return to the app, not just on boot/sync — a switch made on
	// another device while this one was backgrounded should be caught as soon
	// as it's opened again.
	useEffect(() => {
		const onVisible = () => {
			if (document.visibilityState === 'visible') void refreshInboxCount();
		};
		window.addEventListener('focus', onVisible);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.removeEventListener('focus', onVisible);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}, [refreshInboxCount]);

	// Presets resolve from journal history, so the add sheet opening is both
	// when a fresh answer matters and the first moment anything needs them.
	// loadAll only runs on sync, which left the very first open (nothing cached
	// yet) showing an empty picker.
	useEffect(() => {
		if (addSheetOpen) void fetchPresets();
	}, [addSheetOpen, fetchPresets]);

	const loadEnvelopes = useCallback(async () => {
		try {
			const data = await (
				await fetch('/api/envelopes')
			).json() as EnvelopeData;
			setEnvData(data);
			setCache(prev => ({ ...prev, envelopes: data }));
			localStorage.setItem(ENV_CACHE_KEY, JSON.stringify(data));
		} catch {
			// fail silently
		}
	}, []);

	const loadEveryday = useCallback(async () => {
		try {
			const everyday = await apiGet<EverydaySummary>('/api/envelopes/everyday');
			setCache(prev => ({ ...prev, everyday }));
		} catch {
			// Keeps the cached tiles; the Envelopes header shows no sync state without it.
		}
	}, []);

	const loadAll = useCallback(async () => {
		// With no month, the server returns the journal's reference month, the
		// same month the span below tells the views to open on.
		const [balance, , monthly, transactions, span] = await Promise.allSettled([
			loadRawEndpoint<BalanceRow[][]>('balance'),
			loadRawEndpoint<unknown>('is'),
			loadRawEndpoint<MonthlyData>('monthly'),
			loadRawEndpoint<Transaction[]>('transactions'),
			apiGet<JournalSpan>('/api/journal-span'),
		]);

		setCache(prev => {
			const next = { ...prev };
			if (balance.status === 'fulfilled') next.balance = balance.value;
			if (monthly.status === 'fulfilled') next.monthly = monthly.value;
			if (transactions.status === 'fulfilled') next.transactions = transactions.value;
			if (span.status === 'fulfilled') next.span = span.value;
			return next;
		});

		await loadEnvelopes();
		await loadEveryday();
		await fetchAccounts();
		await fetchDescriptions();
		await fetchPresets();
		await refreshInboxCount();
	}, [loadEnvelopes, loadEveryday, fetchAccounts, fetchDescriptions, fetchPresets, refreshInboxCount]);

	const cacheRef = useRef(cache);
	const envDataRef = useRef(envData);
	cacheRef.current = cache;
	envDataRef.current = envData;

	const syncNow = useCallback(async () => {
		setIsSyncing(true);
		setSyncTimestamp('');
		try {
			const r = await fetch('/api/sync', { method: 'POST' });
			if (isServerDown()) throw new Error("can't reach the server");
			if (!r.ok) {
				// A Cloudflare error page isn't JSON, so don't assume a body.
				const j = await r.json().catch(() => ({})) as { detail?: string };
				throw new Error(j.detail || `status ${r.status}`);
			}
			const syncResult = await r.json() as { detail?: string };
			if (syncResult.detail?.toLowerCase().includes('conflict')) {
				showToast('Sync conflict — check journal manually', 4000);
				return;
			}
			await loadAll();
			setSyncKey(prev => prev + 1);
			const now = new Date().toISOString();
			persistCache(cacheRef.current, envDataRef.current);
			setSyncTimestamp(formatSyncTime(now));
		} catch (e) {
			showToast('Sync failed: ' + (e instanceof Error ? e.message : String(e)), 4000);
		} finally {
			setIsSyncing(false);
		}
	}, [loadAll, showToast]);

	// Envelope actions
	const scanTransactions = useCallback(async () => {
		try {
			showToast('Scanning...');
			const r = await apiPost<{ added?: number }>('/api/envelopes/scan', {});
			const added = r.added || 0;
			showToast(
				added > 0
					? `Found ${added} new transaction${added === 1 ? '' : 's'}`
					: 'Nothing new'
			);
			await loadEnvelopes();
		} catch (e) {
			showToast('Scan failed: ' + (e instanceof Error ? e.message : String(e)), 4000);
		}
	}, [loadEnvelopes, showToast]);

	// Toasts a save with Undo for 8 seconds. The server refuses the undo once
	// anything else has been written, so the toast can't revert stale work.
	const offerUndo = useCallback((msg: string, commit?: string, onUndone?: () => void) => {
		if (!commit) {
			showToast(msg);
			return;
		}
		showToast(msg, 8000, {
			label: 'Undo',
			onClick: async () => {
				setToastVisible(false);
				try {
					const r = await apiPost<{ inbox?: boolean }>('/api/undo', { commit });
					showToast(r.inbox ? 'Removed, back in Inbox' : 'Removed');
					onUndone?.();
					await syncNow();
				} catch (e) {
					showToast("Can't undo: " + (e instanceof Error ? e.message : String(e)), 4000);
				}
			},
		});
	}, [showToast, syncNow]);

	const handleAddSuccess = useCallback(async (commit?: string) => {
		offerUndo('Saved', commit);
		await syncNow();
	}, [syncNow, offerUndo]);

	// Saved straight away (not only on sync), so Settings is right after the app
	// reopens. Envelopes reload because the change can drop or re-amount pending items.
	const handleEverydayChange = useCallback((everyday: EverydaySummary) => {
		const next = { ...cacheRef.current, everyday };
		setCache(next);
		try {
			localStorage.setItem(CACHE_KEY, JSON.stringify(next));
		} catch {
			// storage full — ignore
		}
		void loadEnvelopes();
	}, [loadEnvelopes]);

	const handleEnvAction = useCallback(async () => {
		await loadEnvelopes();
	}, [loadEnvelopes]);

	// After posting/dismissing an inbox item the journal changed server-side;
	// reload everything so balances and transactions reflect it.
	const handleInboxChange = useCallback(async () => {
		await loadAll();
		persistCache(cacheRef.current, envDataRef.current);
	}, [loadAll]);

	// Switching the active journal invalidates every cached report/list — they
	// belong to the previous journal. Clear the persisted caches and in-memory
	// state, reload everything from the new journal, and remount date-keyed
	// views (heatmap) via syncKey. Also used by the multi-device reconcile
	// path in refreshInboxCount when another device switches it remotely.
	const handleJournalSwitch = useCallback(async (journalName: string) => {
		try {
			localStorage.removeItem(CACHE_KEY);
			localStorage.removeItem(ENV_CACHE_KEY);
			localStorage.removeItem('hledger_accounts');
			localStorage.removeItem('hledger_descriptions');
			localStorage.removeItem('hledger_presets');
			localStorage.setItem(JOURNAL_TAG_KEY, journalName);
		} catch {
			// ignore
		}
		activeJournalRef.current = journalName;
		setCache({});
		setEnvData(null);
		setAccountsList([]);
		setDescriptionsList([]);
		await loadAll();
		setSyncKey(prev => prev + 1);
		persistCache(cacheRef.current, envDataRef.current);
	}, [loadAll]);

	handleJournalSwitchRef.current = handleJournalSwitch;

	return (
		<PrivacyProvider>
			<JournalSpanProvider span={cache.span}>
				<Banners isOffline={isOffline} serverDown={serverDown} syncTimestamp={syncTimestamp} />
				<div className="app">
					<Header
						inboxPending={inboxPending > 0}
						onInboxOpen={() => setInboxOpen(true)}
						onSettingsOpen={() => setSettingsOpen(true)}
					/>
					<SyncRow
						isSyncing={isSyncing}
						onSync={syncNow}
						onAdd={() => setAddSheetOpen(true)}
						syncTimestamp={syncTimestamp}
					/>
					<SummaryCards everyday={cache.everyday ?? null} />
					<Nav activeView={activeView} onViewChange={setActiveView} />

					<DashboardView
						isActive={activeView === 'dashboard'}
						monthly={cache.monthly ?? null}
						syncKey={syncKey}
						onTxnClick={txn => setDetailContent({ kind: 'transaction', txn })}
					/>
					<ReportsView
						balance={cache.balance ?? null}
						monthly={cache.monthly ?? null}
						accounts={accountsList}
						isActive={activeView === 'reports'}
						onTxnClick={txn => setDetailContent({ kind: 'transaction', txn })}
					/>
					<TransactionsView
						data={cache.transactions ?? null}
						accounts={accountsList}
						isActive={activeView === 'transactions'}
						syncKey={syncKey}
						onTxnClick={txn => setDetailContent({ kind: 'transaction', txn })}
					/>
					<EnvelopesView
						data={envData}
						everyday={cache.everyday ?? null}
						isActive={activeView === 'envelopes'}
						onEnvClick={id => setDetailContent({ kind: 'envelope', envId: id })}
						onAssignClick={txn => setAssignTxn(txn)}
						onScan={scanTransactions}
						onNewEnv={() => setDetailContent({ kind: 'new-envelope' })}
						onReconcileClick={() => setDetailContent({ kind: 'reconcile' })}
					/>
				</div>

				<Toast message={toastMsg} visible={toastVisible} action={toastAction} onDismiss={dismissToast} />

				<AddSheet
					isOpen={addSheetOpen}
					onClose={() => setAddSheetOpen(false)}
					onSuccess={handleAddSuccess}
					accountsList={accountsList}
					descriptionsList={descriptionsList}
					presets={presetsList}
					showToast={showToast}
				/>

				<DetailSheet
					content={detailContent}
					envData={envData}
					onClose={() => setDetailContent(null)}
					onEnvAction={handleEnvAction}
					showToast={showToast}
				/>

				<AssignSheet
					txn={assignTxn}
					envData={envData}
					onClose={() => setAssignTxn(null)}
					onSuccess={handleEnvAction}
					showToast={showToast}
				/>

				<InboxSheet
					isOpen={inboxOpen}
					onClose={() => setInboxOpen(false)}
					onChange={handleInboxChange}
					accountsList={accountsList}
					showToast={showToast}
					offerUndo={offerUndo}
				/>

				<SettingsSheet
					isOpen={settingsOpen}
					onClose={() => setSettingsOpen(false)}
					onJournalSwitch={handleJournalSwitch}
					showToast={showToast}
					accountsList={accountsList}
					everyday={cache.everyday ?? null}
					onEverydayChange={handleEverydayChange}
				/>
			</JournalSpanProvider>
		</PrivacyProvider>
	);
}

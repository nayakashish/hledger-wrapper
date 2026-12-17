import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import { localDate } from '../utils/format';
import { journalDates } from '../utils/journalSpan';
import type { JournalDates, JournalSpan } from '../utils/journalSpan';

const JournalSpanContext = createContext<JournalDates>(journalDates(null, localDate()));

export function JournalSpanProvider({ span, children }: { span: JournalSpan | undefined; children: ReactNode }) {
	const value = useMemo(() => journalDates(span, localDate()), [span]);
	return <JournalSpanContext.Provider value={value}>{children}</JournalSpanContext.Provider>;
}

export function useJournalDates() {
	return useContext(JournalSpanContext);
}

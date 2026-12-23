import React, { useEffect, useState } from 'react';
import { CalendarRange, Clock3, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import AddressAttribution from './AddressAttribution';

const DAY = 24 * 60 * 60 * 1000;
const localDate = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

function displayTime(value) {
  return value ? new Date(value).toLocaleString('fi-FI', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
}

function displayDuration(minutes = 0) {
  return `${Math.floor(minutes / 60)} t ${minutes % 60} min`;
}

export default function AdminShiftReport({ token, onAnnounce }) {
  const today = new Date();
  const [from, setFrom] = useState(localDate(new Date(today.getTime() - 6 * DAY)));
  const [to, setTo] = useState(localDate(today));
  const [name, setName] = useState('');
  const [report, setReport] = useState({ shifts: [], totalMinutes: 0 });
  const [loading, setLoading] = useState(true);

  async function loadReport() {
    setLoading(true);
    try {
      const query = new URLSearchParams({ from, to, name: name.trim() });
      setReport(await apiFetch(`/api/shifts/report?${query}`, { token }));
    } catch (error) {
      onAnnounce?.(error.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadReport(); }, [token]);

  function submit(e) {
    e.preventDefault();
    loadReport();
  }

  return (
    <section className="rounded-2xl border border-green-100 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2">
        <Clock3 className="h-5 w-5 text-green-800" aria-hidden="true" />
        <h2 className="text-lg font-bold text-slate-900">Työvuorot ja tunnit</h2>
      </div>
      <form onSubmit={submit} className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.5fr_auto] lg:items-end">
        <div>
          <label htmlFor="shift-report-from" className="block text-xs font-semibold text-slate-700">Alkaen</label>
          <input id="shift-report-from" type="date" required value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-2" />
        </div>
        <div>
          <label htmlFor="shift-report-to" className="block text-xs font-semibold text-slate-700">Asti</label>
          <input id="shift-report-to" type="date" required value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-2" />
        </div>
        <div>
          <label htmlFor="shift-report-name" className="block text-xs font-semibold text-slate-700">Työntekijä</label>
          <input id="shift-report-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Hae nimellä" className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" />
        </div>
        <button type="submit" disabled={loading} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-green-800 px-4 py-2 text-sm font-bold text-white hover:bg-green-900 disabled:opacity-60">
          <Search className="h-4 w-4" aria-hidden="true" /> Hae
        </button>
      </form>

      <p className="mb-3 inline-flex items-center gap-2 rounded-xl bg-green-50 px-3 py-2 text-sm font-semibold text-green-900">
        <CalendarRange className="h-4 w-4" aria-hidden="true" />
        Yhteensä: {displayDuration(report.totalMinutes)}
      </p>
      {loading ? <p className="text-sm text-slate-500">Ladataan raporttia…</p> : report.shifts.length === 0 ? (
        <p className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">Valitulla aikavälillä ei ole työvuoroja.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="visually-hidden">Työntekijöiden työvuorot valitulla aikavälillä</caption>
            <thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <th scope="col" className="py-2.5 pr-4">Työntekijä</th><th scope="col" className="py-2.5 pr-4">Aloitus</th><th scope="col" className="py-2.5 pr-4">Lopetus</th><th scope="col" className="py-2.5 pr-4">Kesto</th><th scope="col" className="py-2.5 pr-4">Aloituspaikka</th><th scope="col" className="py-2.5">Lopetuspaikka</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">{report.shifts.map((shift) => (
              <tr key={shift.id}>
                <td className="py-3 pr-4 font-semibold text-slate-800">{shift.user?.name || 'Tuntematon'}</td>
                <td className="py-3 pr-4">{displayTime(shift.startTime)}</td>
                <td className="py-3 pr-4">{displayTime(shift.endTime)}{shift.forceEndedByAdminId && <span className="mt-1 block text-xs text-slate-500">Ylläpitäjä {shift.forceEndedByAdminId} päätti {displayTime(shift.forceEndedAt)}</span>}</td>
                <td className="py-3 pr-4">{displayDuration(shift.durationMinutes)}</td>
                <td className="py-3 pr-4 text-slate-700">{shift.startAddress || 'Osoitetta ei saatavilla'}<AddressAttribution source={shift.startAddressSource} retrievedAt={shift.startAddressRetrievedAt} /></td>
                <td className="py-3 text-slate-700">{shift.endAddress || 'Osoitetta ei saatavilla'}<AddressAttribution source={shift.endAddressSource} retrievedAt={shift.endAddressRetrievedAt} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

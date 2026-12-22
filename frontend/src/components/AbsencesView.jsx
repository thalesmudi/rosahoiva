import React, { useEffect, useId, useState } from 'react';
import { Bell, CalendarOff, CheckCircle2, Clock3, Plus, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getPushStatus, subscribeToWebPush } from '../lib/push';
import ModalDialog from './ModalDialog';

const REASONS = ['Sairausloma', 'Lapsen sairaus', 'Äkillinen perhesyy', 'Muu poissaolo'];

const STATUS_BADGE = {
  PENDING: { label: 'Odottaa käsittelyä', cls: 'bg-amber-100 text-amber-800' },
  APPROVED: { label: 'Hyväksytty', cls: 'bg-emerald-100 text-emerald-800' },
  REJECTED: { label: 'Hylätty', cls: 'bg-red-100 text-red-800' }
};

export default function AbsencesView({ token, user, socket, onAnnounce }) {
  const [absences, setAbsences] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const today = new Date().toISOString().slice(0, 10);
  const [reason, setReason] = useState('Sairausloma');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [details, setDetails] = useState('');

  const [pushState, setPushState] = useState({ supported: true, permission: 'default', subscribed: false });
  const [pushLoading, setPushLoading] = useState(false);

  const reasonId = useId();
  const startId = useId();
  const endId = useId();
  const detailsId = useId();

  const loadAbsences = async () => {
    try {
      const data = await apiFetch('/api/absences', { token });
      setAbsences(data);
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAbsences();
    if (user.role === 'ADMIN') {
      getPushStatus().then(setPushState).catch(() => {});
    }
  }, [token]);

  useEffect(() => {
    if (!socket) return;
    const onNew = (item) => {
      setAbsences((prev) => [item, ...prev.filter((a) => a.id !== item.id)]);
    };
    const onUpdated = (item) => {
      setAbsences((prev) => prev.map((a) => (a.id === item.id ? item : a)));
    };
    socket.on('new_absence', onNew);
    socket.on('absence_status_updated', onUpdated);
    return () => {
      socket.off('new_absence', onNew);
      socket.off('absence_status_updated', onUpdated);
    };
  }, [socket]);

  const handleEnablePush = async () => {
    setPushLoading(true);
    try {
      await subscribeToWebPush(token);
      setPushState(await getPushStatus());
      onAnnounce?.('Web Push -ilmoitukset aktivoitu Admin-laitteelle.');
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setPushLoading(false);
    }
  };

  const handleCreateAbsence = async (e) => {
    e.preventDefault();
    setFormError('');
    if (endDate < startDate) {
      setFormError('Päättymispäivä ei voi olla ennen alkamispäivää.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiFetch('/api/absences', {
        token,
        method: 'POST',
        body: { reason, startDate, endDate, details }
      });
      setAbsences((prev) => [created, ...prev]);
      setDetails('');
      setModalOpen(false);
      onAnnounce?.('Poissaoloilmoitus lähetetty ja push-ilmoitus välitetty Adminille.');
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id, status) => {
    try {
      const updated = await apiFetch(`/api/absences/${id}/status`, {
        token,
        method: 'PATCH',
        body: { status }
      });
      setAbsences((prev) => prev.map((a) => (a.id === id ? updated : a)));
      onAnnounce?.(`Poissaolon tila päivitetty: ${STATUS_BADGE[status].label}`);
    } catch (err) {
      onAnnounce?.(err.message);
    }
  };

  return (
    <div className="space-y-6">
      {user.role === 'ADMIN' && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-green-200 bg-green-50/70 p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-800 text-white">
              <Bell className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Web Push -ilmoitukset (VAPID)</h2>
              <p className="text-xs text-slate-600">
                {pushState.subscribed
                  ? 'Push-ilmoitukset ovat käytössä tällä laitteella.'
                  : 'Ota ilmoitukset käyttöön saadaksesi hälytyksen hoitajien poissaoloista.'}
              </p>
            </div>
          </div>
          {pushState.supported && !pushState.subscribed && (
            <button
              type="button"
              disabled={pushLoading}
              onClick={handleEnablePush}
              className="min-h-11 rounded-xl bg-green-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-green-900 disabled:opacity-60"
            >
              {pushLoading ? 'Aktivoidaan...' : 'Aktivoi Push-ilmoitukset'}
            </button>
          )}
          {pushState.subscribed && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Aktivoitu
            </span>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-green-100 bg-white p-6 shadow-sm">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarOff className="h-5 w-5 text-green-800" aria-hidden="true" />
            <h2 className="text-lg font-bold text-slate-900">
              {user.role === 'ADMIN' ? 'Saapuneet poissaoloilmoitukset' : 'Omat poissaoloilmoitukset'}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-green-800 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-green-900"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Tee poissaoloilmoitus
          </button>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">Ladataan ilmoituksia...</p>
        ) : absences.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            Ei poissaoloilmoituksia.
          </p>
        ) : (
          <ul className="space-y-3">
            {absences.map((item) => {
              const badge = STATUS_BADGE[item.status] || STATUS_BADGE.PENDING;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 p-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {user.role === 'ADMIN' && (
                        <span className="font-bold text-slate-900">{item.user?.name}</span>
                      )}
                      <span className="rounded-lg bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-900">
                        {item.reason}
                      </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="flex items-center gap-1.5 text-sm text-slate-700">
                      <Clock3 className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      {new Date(item.startDate).toLocaleDateString('fi-FI')} –{' '}
                      {new Date(item.endDate).toLocaleDateString('fi-FI')}
                    </p>
                    {item.details && <p className="text-sm text-slate-600">{item.details}</p>}
                  </div>

                  {user.role === 'ADMIN' && item.status === 'PENDING' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleStatusChange(item.id, 'APPROVED')}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Hyväksy
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(item.id, 'REJECTED')}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
                      >
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                        Hylkää
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Uusi sairaus- tai poissaoloilmoitus"
      >
        <form onSubmit={handleCreateAbsence} className="space-y-4">
          {formError && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700">
              {formError}
            </div>
          )}

          <fieldset>
            <legend className="text-sm font-semibold text-slate-800">Poissaolon syy</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {REASONS.map((r) => (
                <label
                  key={r}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${
                    reason === r
                      ? 'border-green-800 bg-green-50 font-semibold text-green-950'
                      : 'border-slate-200 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="reason"
                    value={r}
                    checked={reason === r}
                    onChange={(e) => setReason(e.target.value)}
                    className="accent-green-800"
                  />
                  {r}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={startId} className="block text-sm font-semibold text-slate-800">
                Alkamispäivä
              </label>
              <input
                id={startId}
                name="startDate"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="field-input mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5"
              />
            </div>

            <div>
              <label htmlFor={endId} className="block text-sm font-semibold text-slate-800">
                Päättymispäivä
              </label>
              <input
                id={endId}
                name="endDate"
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="field-input mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5"
              />
            </div>
          </div>

          <div>
            <label htmlFor={detailsId} className="block text-sm font-semibold text-slate-800">
              Lisätiedot (valinnainen)
            </label>
            <textarea
              id={detailsId}
              name="details"
              rows={3}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Esim. arvioitu paluupäivä tai vuoronvaihtotoive..."
              className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-base"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="min-h-11 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Peruuta
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 rounded-xl bg-green-800 px-5 py-2 text-sm font-bold text-white hover:bg-green-900 disabled:opacity-60"
            >
              {submitting ? 'Lähetetään...' : 'Lähetä ilmoitus Adminille'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

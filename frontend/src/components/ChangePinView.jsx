import React, { useId, useState } from 'react';
import { HeartHandshake, Lock, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';

export default function ChangePinView({ token, onComplete }) {
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const oldId = useId();
  const nextId = useId();
  const confirmId = useId();

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!/^\d{4,8}$/.test(oldPin)) return setError('Anna nykyinen PIN-koodi (4–8 numeroa).');
    if (!/^\d{4,8}$/.test(newPin)) return setError('Uuden PIN-koodin tulee sisältää 4–8 numeroa.');
    if (newPin === oldPin) return setError('Valitse uusi PIN-koodi, joka eroaa nykyisestä.');
    if (newPin !== confirmPin) return setError('Uusi PIN-koodi ja vahvistus eivät täsmää.');

    setLoading(true);
    try {
      const auth = await apiFetch('/api/auth/change-pin', {
        token,
        method: 'POST',
        body: { oldPin, newPin }
      });
      onComplete(auth);
    } catch (err) {
      setError(err.message || 'PIN-koodin vaihto epäonnistui. Yritä uudelleen.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-green-50 via-white to-green-100 px-4 py-8">
      <main className="w-full max-w-md rounded-3xl border border-green-100 bg-white p-7 shadow-xl shadow-green-950/5 sm:p-9">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-green-800 text-white shadow-lg shadow-green-900/25">
            <HeartHandshake className="h-8 w-8" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Vaihda PIN-koodi</h1>
          <p className="mt-2 text-sm text-slate-600">
            Ensimmäisellä kirjautumiskerralla sinun tulee valita oma PIN-koodi ennen RosaHoivan käyttöä.
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={submit} className="space-y-4">
          <PinField id={oldId} label="Nykyinen PIN-koodi" value={oldPin} onChange={setOldPin} autoComplete="current-password" />
          <PinField id={nextId} label="Uusi PIN-koodi" value={newPin} onChange={setNewPin} autoComplete="new-password" />
          <PinField id={confirmId} label="Vahvista uusi PIN-koodi" value={confirmPin} onChange={setConfirmPin} autoComplete="new-password" />
          <p className="text-xs text-slate-500">PIN-koodissa tulee olla 4–8 numeroa. Valitse koodi, jota et käytä muualla.</p>
          <button
            type="submit"
            disabled={loading}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-green-800 px-5 py-3 text-base font-bold text-white shadow-md shadow-green-900/20 transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            {loading ? 'Vaihdetaan PIN-koodia…' : 'Tallenna uusi PIN-koodi'}
          </button>
        </form>
      </main>
    </div>
  );
}

function PinField({ id, label, value, onChange, autoComplete }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-slate-800">{label}</label>
      <div className="relative mt-1.5">
        <Lock className="pointer-events-none absolute left-3.5 top-3.5 h-5 w-5 text-slate-400" aria-hidden="true" />
        <input
          id={id}
          type="password"
          inputMode="numeric"
          pattern="\d{4,8}"
          minLength={4}
          maxLength={8}
          required
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="field-input w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-4 text-slate-900 transition"
        />
      </div>
    </div>
  );
}

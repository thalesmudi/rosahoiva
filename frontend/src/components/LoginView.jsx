import React, { useId, useRef, useState } from 'react';
import { Eye, EyeOff, HeartHandshake, Lock, User } from 'lucide-react';
import { apiFetch } from '../lib/api';

export default function LoginView({ onLogin }) {
  const [username, setUsername] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [invalidFields, setInvalidFields] = useState({ username: false, pinCode: false });

  const usernameRef = useRef(null);
  const pinRef = useRef(null);
  const usernameId = useId();
  const usernameHintId = useId();
  const usernameErrId = useId();
  const pinId = useId();
  const pinHintId = useId();
  const pinErrId = useId();

  async function submitCredentials(nextUsername, nextPin) {
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { username: nextUsername, pinCode: nextPin }
      });
      onLogin(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    const uValid = usernameRef.current?.checkValidity();
    const pValid = pinRef.current?.checkValidity();
    setInvalidFields({ username: !uValid, pinCode: !pValid });

    if (!uValid) {
      usernameRef.current?.focus();
      return;
    }
    if (!pValid) {
      pinRef.current?.focus();
      return;
    }

    await submitCredentials(username, pinCode);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-green-50 via-white to-green-100 px-4 py-8">
      <main className="w-full max-w-md rounded-3xl border border-green-100 bg-white p-7 shadow-xl shadow-green-950/5 sm:p-9">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-green-800 text-white shadow-lg shadow-green-900/25">
            <HeartHandshake className="h-8 w-8" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">RosaHoiva</h1>
          <p className="mt-1 text-sm text-slate-600">
            Kotihoitopalvelun työajan-, GPS- ja viestintäportaali
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          <div>
            <label htmlFor={usernameId} className="block text-sm font-semibold text-slate-800">
              Käyttäjätunnus <span aria-hidden="true" className="text-green-800">*</span>
            </label>
            <span id={usernameHintId} className="mt-0.5 block text-xs text-slate-500">
              Henkilökohtainen tunnus (esim. aino tai admin)
            </span>
            <div className="relative mt-1.5">
              <User
                className="pointer-events-none absolute left-3.5 top-3.5 h-5 w-5 text-slate-400"
                aria-hidden="true"
              />
              <input
                ref={usernameRef}
                id={usernameId}
                name="username"
                type="text"
                required
                autoComplete="username"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                value={username}
                aria-invalid={invalidFields.username ? 'true' : 'false'}
                aria-describedby={
                  invalidFields.username ? `${usernameHintId} ${usernameErrId}` : usernameHintId
                }
                onBlur={(e) =>
                  setInvalidFields((prev) => ({
                    ...prev,
                    username: e.target.value ? !e.target.validity.valid : prev.username
                  }))
                }
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (invalidFields.username && e.target.validity.valid) {
                    setInvalidFields((prev) => ({ ...prev, username: false }));
                  }
                }}
                className="field-input w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-4 text-slate-900 transition"
                placeholder="Syötä tunnus"
              />
              <p id={usernameErrId} className="field-error mt-1 text-xs font-medium text-red-700">
                Virhe: Syötä henkilökohtainen käyttäjätunnuksesi.
              </p>
            </div>
          </div>

          <div>
            <label htmlFor={pinId} className="block text-sm font-semibold text-slate-800">
              PIN-koodi <span aria-hidden="true" className="text-green-800">*</span>
            </label>
            <span id={pinHintId} className="mt-0.5 block text-xs text-slate-500">
              4-numeroinen henkilökohtainen PIN-koodi
            </span>
            <div className="relative mt-1.5">
              <Lock
                className="pointer-events-none absolute left-3.5 top-3.5 h-5 w-5 text-slate-400"
                aria-hidden="true"
              />
              <input
                ref={pinRef}
                id={pinId}
                name="pinCode"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                pattern="\d{4,8}"
                required
                autoComplete="current-password"
                enterKeyHint="done"
                value={pinCode}
                aria-invalid={invalidFields.pinCode ? 'true' : 'false'}
                aria-describedby={invalidFields.pinCode ? `${pinHintId} ${pinErrId}` : pinHintId}
                onBlur={(e) =>
                  setInvalidFields((prev) => ({
                    ...prev,
                    pinCode: e.target.value ? !e.target.validity.valid : prev.pinCode
                  }))
                }
                onChange={(e) => {
                  setPinCode(e.target.value);
                  if (invalidFields.pinCode && e.target.validity.valid) {
                    setInvalidFields((prev) => ({ ...prev, pinCode: false }));
                  }
                }}
                className="field-input w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-12 text-slate-900 transition"
                placeholder="••••"
              />
              <button
                type="button"
                aria-pressed={showPin}
                aria-label={showPin ? 'Piilota PIN-koodi' : 'Näytä PIN-koodi'}
                onClick={() => setShowPin((v) => !v)}
                className="absolute right-1.5 top-1.5 inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              >
                {showPin ? (
                  <EyeOff className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Eye className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
              <p id={pinErrId} className="field-error mt-1 text-xs font-medium text-red-700">
                Virhe: Syötä vähintään 4 numeroa sisältävä PIN-koodi.
              </p>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-green-800 px-5 py-3 text-base font-bold text-white shadow-md shadow-green-900/20 transition hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? 'Kirjaudutaan...' : 'Kirjaudu sisään'}
          </button>
        </form>

      </main>
    </div>
  );
}

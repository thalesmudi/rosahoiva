import React, { useEffect, useRef, useState } from 'react';
import { Clock, MapPin, Navigation, Play, Shield, Square } from 'lucide-react';
import { apiFetch } from '../lib/api';

const HELSINKI_CENTER = { lat: 60.1699, lng: 24.9384 };

function formatTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('fi-FI', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatDuration(startIso, endIso) {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  const mins = Math.max(0, Math.floor((end - start) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} t ${m} min`;
}

export default function ShiftsView({ token, user, socket, onAnnounce }) {
  const [activeShift, setActiveShift] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [coords, setCoords] = useState(null);
  const [gpsStatus, setGpsStatus] = useState('GPS ei aktiivinen');
  const [useSimulator, setUseSimulator] = useState(false);

  const watchIdRef = useRef(null);
  const simTimerRef = useRef(null);
  const simPosRef = useRef({
    lat: HELSINKI_CENTER.lat + (Math.random() - 0.5) * 0.02,
    lng: HELSINKI_CENTER.lng + (Math.random() - 0.5) * 0.03
  });

  const stopAllTracking = () => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (simTimerRef.current !== null) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    socket?.emit('stop_tracking');
  };

  const startLiveWatch = (simulatedMode) => {
    stopAllTracking();

    if (simulatedMode || !('geolocation' in navigator)) {
      setGpsStatus('Simuloitu GPS aktiivinen (Helsinki-testireitti)');
      const emitSim = () => {
        simPosRef.current = {
          lat: simPosRef.current.lat + (Math.random() - 0.5) * 0.0012,
          lng: simPosRef.current.lng + (Math.random() - 0.5) * 0.0016
        };
        const pos = { ...simPosRef.current, simulated: true };
        setCoords(pos);
        socket?.emit('gps_location_update', pos);
      };
      emitSim();
      simTimerRef.current = setInterval(emitSim, 4000);
      return;
    }

    setGpsStatus('Haetaan tarkkaa GPS-sijaintia...');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const next = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: Math.round(position.coords.accuracy || 0),
          simulated: false
        };
        setCoords(next);
        setGpsStatus(`GPS aktiivinen (±${next.accuracy || 10} m)`);
        socket?.emit('gps_location_update', next);
      },
      (err) => {
        console.warn('GPS watch error, siirrytään simulaatioon testikäytössä:', err.message);
        setGpsStatus('Selaimen GPS estetty — vaihda testitilaan alla tai salli sijainti');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  };

  const loadShifts = async () => {
    try {
      const data = await apiFetch('/api/shifts/my', { token });
      setActiveShift(data.activeShift);
      setHistory(data.history);
      if (data.activeShift) {
        startLiveWatch(useSimulator);
      }
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadShifts();
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (simTimerRef.current !== null) {
        clearInterval(simTimerRef.current);
      }
    };
  }, [token]);

  const getCurrentPositionOnce = () =>
    new Promise((resolve) => {
      if (useSimulator || !('geolocation' in navigator)) {
        resolve({ ...simPosRef.current, simulated: true });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            simulated: false
          }),
        () => resolve({ ...simPosRef.current, simulated: true }),
        { enableHighAccuracy: true, timeout: 6000 }
      );
    });

  const handleStartShift = async () => {
    setBusy(true);
    try {
      const pos = await getCurrentPositionOnce();
      const shift = await apiFetch('/api/shifts/start', {
        token,
        method: 'POST',
        body: { lat: pos.lat, lng: pos.lng, simulated: pos.simulated }
      });
      setActiveShift(shift);
      setHistory((prev) => [shift, ...prev.filter((s) => s.id !== shift.id)]);
      setCoords(pos);
      startLiveWatch(pos.simulated || useSimulator);
      onAnnounce?.('Työvuoro aloitettu ja GPS-seuranta käynnistetty.');
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleEndShift = async () => {
    setBusy(true);
    try {
      // GDPR: Katkaise taustapaikannus ja poista live-sijainti välittömästi
      stopAllTracking();
      setGpsStatus('GPS-seuranta katkaistu (GDPR)');

      const pos = await getCurrentPositionOnce();
      const shift = await apiFetch('/api/shifts/end', {
        token,
        method: 'POST',
        body: { lat: pos.lat, lng: pos.lng }
      });
      setActiveShift(null);
      setHistory((prev) => prev.map((s) => (s.id === shift.id ? shift : s)));
      onAnnounce?.('Työvuoro lopetettu ja GPS-seuranta katkaistu.');
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-green-100 bg-white p-8 text-center text-slate-600">
        Ladataan työvuorotietoja...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-green-100 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-green-800">
              Työajanseuranta &amp; GPS
            </p>
            <h2 className="mt-1 text-xl font-bold text-slate-900">
              Hei, {user.name}
            </h2>
            <p className="mt-1 flex items-center gap-2 text-sm text-slate-600">
              <span
                className={`inline-block h-2.5 w-2.5 rounded-full ${
                  activeShift ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
                aria-hidden="true"
              />
              {activeShift
                ? `Työvuoro käynnissä (alkoi ${formatTime(activeShift.startTime)})`
                : 'Ei aktiivista työvuoroa'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Navigation className="h-4 w-4 text-green-800" aria-hidden="true" />
              <span>{gpsStatus}</span>
            </div>
            {coords && (
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                {coords.simulated ? ' (simuloitu)' : ''}
              </p>
            )}
          </div>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {!activeShift ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleStartShift}
              className="flex min-h-14 items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-6 py-4 text-base font-bold text-white shadow-lg shadow-emerald-600/20 transition hover:bg-emerald-700 disabled:opacity-60 sm:col-span-2"
            >
              <Play className="h-5 w-5" aria-hidden="true" />
              {busy ? 'Käynnistetään...' : 'Työ alkaa (Käynnistä GPS)'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleEndShift}
              className="flex min-h-14 items-center justify-center gap-2.5 rounded-2xl bg-green-800 px-6 py-4 text-base font-bold text-white shadow-lg shadow-green-900/25 transition hover:bg-green-900 disabled:opacity-60 sm:col-span-2"
            >
              <Square className="h-5 w-5" aria-hidden="true" />
              {busy ? 'Lopetetaan...' : 'Työ loppuu (Katkaise GPS)'}
            </button>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-green-50/70 px-4 py-3 text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 shrink-0 text-green-800" aria-hidden="true" />
            <span>
              <strong>GDPR-tietosuoja:</strong> Sijaintisi näkyy Adminille vain vuoron aikana ja poistuu
              välittömästi painettuasi &ldquo;Työ loppuu&rdquo;.
            </span>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-800">
            <input
              type="checkbox"
              checked={useSimulator}
              onChange={(e) => {
                const nextSim = e.target.checked;
                setUseSimulator(nextSim);
                if (activeShift) {
                  startLiveWatch(nextSim);
                }
              }}
              className="h-4 w-4 accent-green-800"
            />
            Simuloi GPS-liikettä (testitila)
          </label>
        </div>
      </section>

      <section className="rounded-2xl border border-green-100 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Clock className="h-5 w-5 text-green-800" aria-hidden="true" />
          <h3 className="text-lg font-bold text-slate-900">Viimeisimmät työvuorot</h3>
        </div>

        {history.length === 0 ? (
          <p className="text-sm text-slate-500">Ei vielä kirjattuja työvuoroja.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="visually-hidden">Omat kirjatut työvuorot ja GPS-koordinaatit</caption>
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th scope="col" className="py-2.5 pr-4">Aloitusaika</th>
                  <th scope="col" className="py-2.5 pr-4">Lopetusaika</th>
                  <th scope="col" className="py-2.5 pr-4">Kesto</th>
                  <th scope="col" className="py-2.5 pr-4">Aloitussijainti</th>
                  <th scope="col" className="py-2.5">Tila</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((shift) => (
                  <tr key={shift.id}>
                    <td className="py-3 pr-4 font-medium text-slate-800">
                      {formatTime(shift.startTime)}
                    </td>
                    <td className="py-3 pr-4 text-slate-600">{formatTime(shift.endTime)}</td>
                    <td className="py-3 pr-4 text-slate-600">
                      {formatDuration(shift.startTime, shift.endTime)}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-500">
                      {shift.startLat != null ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-green-700" aria-hidden="true" />
                          {shift.startLat.toFixed(4)}, {shift.startLng.toFixed(4)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          shift.isActive
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {shift.isActive ? 'Käynnissä' : 'Päättynyt'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

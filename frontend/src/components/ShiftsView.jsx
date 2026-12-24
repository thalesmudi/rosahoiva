import React, { useEffect, useRef, useState } from 'react';
import { Clock, MapPin, Navigation, Play, Shield, Square } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { createGpsTracker, geolocationErrorMessage, getCurrentPosition } from '../lib/gps';
import AddressAttribution from './AddressAttribution';
import { createShiftGpsLifecycle } from '../lib/shiftGpsLifecycle';
import { confirmedActiveShift, isCurrentSession as sessionMatches } from '../lib/activeShift';

function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('fi-FI', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

function formatDuration(startIso, endIso) {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '—';
  const mins = Math.max(0, Math.floor((end - start) / 60000));
  return `${Math.floor(mins / 60)} t ${mins % 60} min`;
}

export default function ShiftsView({ token, user, socket, onAnnounce }) {
  const [activeShift, setActiveShift] = useState(null);
  const [history, setHistory] = useState([]);
  const [hasOlderShifts, setHasOlderShifts] = useState(false);
  const [historyCursor, setHistoryCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [coords, setCoords] = useState(null);
  const [gpsStatus, setGpsStatus] = useState('GPS ei aktiivinen');
  const socketRef = useRef(socket);
  const trackerRef = useRef(null);
  const lifecycleRef = useRef(null);
  const mountedRef = useRef(true);
  const sessionRef = useRef({ token, userId: user?.id });
  sessionRef.current = { token, userId: user?.id };
  const isCurrentSession = () => sessionMatches(sessionRef.current, { token, userId: user?.id });

  socketRef.current = socket;
  if (!trackerRef.current) {
    const geolocation = typeof navigator !== 'undefined' ? navigator.geolocation : null;
    trackerRef.current = createGpsTracker(geolocation, (position) => {
      setCoords(position);
      setGpsStatus(position.accuracy == null
        ? 'GPS aktiivinen; tarkkuutta ei saatu'
        : `GPS aktiivinen (±${position.accuracy} m)`);
      const currentSocket = socketRef.current;
      if (currentSocket?.connected) currentSocket.emit('gps_location_update', position);
    }, (error) => {
      setCoords(null);
      setGpsStatus(geolocationErrorMessage(error));
    });
  }

  const startGpsTracking = () => {
    if (trackerRef.current.active) return false;
    setCoords(null);
    setGpsStatus('Haetaan laitteen sijaintia…');
    return trackerRef.current.start();
  };

  const stopGpsTracking = (notifyServer = true) => {
    trackerRef.current?.stop();
    if (notifyServer && socketRef.current?.connected) socketRef.current.emit('stop_tracking');
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopGpsTracking(true);
    };
  }, []);

  useEffect(() => {
    let active = true;
    setActiveShift(null);
    setHistory([]);
    setHasOlderShifts(false);
    setHistoryCursor(null);
    setLoading(true);
    setBusy(false);
    setLoadingOlder(false);
    setCoords(null);
    setGpsStatus('GPS ei aktiivinen');
    async function loadShifts() {
      try {
        const data = await apiFetch('/api/shifts/my', { token });
        if (!active) return;
        const confirmed = confirmedActiveShift(data.activeShift);
        const lifecycle = lifecycleRef.current;
        if (!lifecycle || lifecycle.applyInitial(confirmed)) setActiveShift(confirmed);
        setHistory(data.history || []);
        setHasOlderShifts(Boolean(data.hasOlderShifts));
        setHistoryCursor(data.historyCursor || null);
      } catch (err) {
        if (active) {
          onAnnounce?.(err.message);
          void lifecycleRef.current?.sync();
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadShifts();
    return () => {
      active = false;
      stopGpsTracking(true);
    };
  }, [token, user?.id]);

  useEffect(() => {
    if (!socket) return;
    const handleDisconnect = () => setGpsStatus('Yhteys katkesi; GPS-seuranta pysäytetty');
    socket.on('disconnect', handleDisconnect);
    return () => {
      socket.off('disconnect', handleDisconnect);
    };
  }, [socket]);

  useEffect(() => {
    let active = true;
    const lifecycle = createShiftGpsLifecycle({
      socket,
      getActiveShift: async () => confirmedActiveShift((await apiFetch('/api/shifts/my', { token })).activeShift),
      onActiveShift: (shift) => {
        if (!active) return;
        setActiveShift(shift);
        if (!shift) {
          setCoords(null);
          setGpsStatus('GPS ei aktiivinen');
        }
      },
      startTracking: startGpsTracking,
      stopTracking: stopGpsTracking,
      autoSync: false
    });
    lifecycleRef.current = lifecycle;
    return () => {
      active = false;
      lifecycle.dispose();
      if (lifecycleRef.current === lifecycle) lifecycleRef.current = null;
    };
  }, [socket, token, user?.id]);

  async function loadOlderShifts() {
    if (loadingOlder || (!history.length && !historyCursor)) return;
    setLoadingOlder(true);
    try {
      const oldest = history.length ? history[history.length - 1].startTime : historyCursor.olderThan;
      const oldestId = history.length ? history[history.length - 1].id : historyCursor.olderThanId;
      const query = new URLSearchParams({ olderThan: oldest, olderThanId: oldestId });
      const data = await apiFetch(`/api/shifts/my?${query}`, { token });
      if (!isCurrentSession()) return;
      setHistory((previous) => {
        const ids = new Set(previous.map((shift) => shift.id));
        return [...previous, ...(data.history || []).filter((shift) => !ids.has(shift.id))];
      });
      setHasOlderShifts(Boolean(data.hasOlderShifts));
      setHistoryCursor(data.historyCursor || null);
    } catch (err) {
      if (isCurrentSession()) onAnnounce?.(err.message);
    } finally {
      if (isCurrentSession()) setLoadingOlder(false);
    }
  }

  async function handleStartShift() {
    setBusy(true);
    setCoords(null);
    let position;
    try {
      // Start only after the user has granted location access and a fresh fix exists.
      position = await getCurrentPosition(navigator.geolocation);
      if (!mountedRef.current || !isCurrentSession()) return;
      setCoords(position);
      setGpsStatus(position.accuracy == null
        ? 'GPS aktiivinen; tarkkuutta ei saatu'
        : `GPS aktiivinen (±${position.accuracy} m)`);
    } catch (err) {
      if (isCurrentSession()) {
        setCoords(null);
        setGpsStatus(geolocationErrorMessage(err));
        onAnnounce?.(geolocationErrorMessage(err));
        setBusy(false);
      }
      return;
    }
    try {
      const shift = await apiFetch('/api/shifts/start', {
        token, method: 'POST', body: { lat: position.lat, lng: position.lng, accuracy: position.accuracy, timestamp: position.timestamp }
      });
      if (!mountedRef.current || !isCurrentSession()) return;
      if (!confirmedActiveShift(shift)) {
        throw new Error('Palvelin ei vahvistanut aktiivista työvuoroa. Päivitä näkymä.');
      }
      setActiveShift(shift);
      lifecycleRef.current?.applyInitial(shift);
      setHistory((previous) => [shift, ...previous.filter((item) => item.id !== shift.id)]);
      setCoords(position);
      setGpsStatus(position.accuracy == null
        ? 'GPS aktiivinen; tarkkuutta ei saatu'
        : `GPS aktiivinen (±${position.accuracy} m)`);
      if (!socket || socket.connected) startGpsTracking();
      else setGpsStatus('Työvuoro alkoi. GPS käynnistyy yhteyden palauduttua.');
      onAnnounce?.('Työvuoro aloitettu. GPS-seuranta on käynnissä työvuoron ajan.');
    } catch (err) {
      if (isCurrentSession()) {
        let confirmed = null;
        if (err.status === 409) {
          try { confirmed = confirmedActiveShift((await apiFetch('/api/shifts/my', { token })).activeShift); }
          catch { /* Keep the original start error when reconciliation is unavailable. */ }
        }
        if (!isCurrentSession()) return;
        if (confirmed) {
          setActiveShift(confirmed);
          setHistory((previous) => [confirmed, ...previous.filter((item) => item.id !== confirmed.id)]);
          if (!socket || socket.connected) startGpsTracking();
          onAnnounce?.('Työvuoro on jo aktiivinen.');
        } else {
          setGpsStatus('Sijainti saatiin, mutta työvuoron aloitus epäonnistui. Yritä uudelleen.');
          onAnnounce?.(err.message);
        }
      }
    } finally {
      if (isCurrentSession()) setBusy(false);
    }
  }

  async function handleEndShift() {
    setBusy(true);
    stopGpsTracking(true);
    setCoords(null);
    setGpsStatus('GPS-seuranta pysäytetty');
    try {
      let position = null;
      try { position = await getCurrentPosition(navigator.geolocation); }
      catch (err) {
        if (isCurrentSession()) setGpsStatus(`GPS pysäytetty. Lopetuspaikkaa ei saatu: ${geolocationErrorMessage(err)}`);
      }
      if (!isCurrentSession()) return;
      const shift = await apiFetch('/api/shifts/end', {
        token,
        method: 'POST',
        body: { shiftId: activeShift.id, ...(position ? { lat: position.lat, lng: position.lng } : {}) }
      });
      if (!mountedRef.current || !isCurrentSession()) return;
      setActiveShift(null);
      setHistory((previous) => previous.map((item) => item.id === shift.id ? shift : item));
      if (position) setGpsStatus('GPS-seuranta pysäytetty');
      onAnnounce?.('Työvuoro lopetettu ja GPS-seuranta pysäytetty.');
    } catch (err) {
      if (isCurrentSession()) {
        onAnnounce?.(err.message);
        // Reconcile with the backend before deciding whether tracking can resume.
        await lifecycleRef.current?.sync();
      }
    } finally {
      if (isCurrentSession()) setBusy(false);
    }
  }

  if (loading) {
    return <div className="rounded-2xl border border-green-100 bg-white p-8 text-center text-slate-600">Ladataan työvuorotietoja…</div>;
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-green-100 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-green-800">Työajanseuranta &amp; GPS</p>
            <h2 className="mt-1 text-xl font-bold text-slate-900">Hei, {user.name}</h2>
            <p className="mt-1 flex items-center gap-2 text-sm text-slate-600">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${activeShift ? 'bg-emerald-500' : 'bg-slate-300'}`} aria-hidden="true" />
              {activeShift ? `Työvuoro käynnissä (alkoi ${formatTime(activeShift.startTime)})` : 'Ei aktiivista työvuoroa'}
            </p>
          </div>

          <div role="status" aria-live="polite" className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Navigation className="h-4 w-4 text-green-800" aria-hidden="true" />
              <span>{gpsStatus}</span>
            </div>
            {coords && <p className="mt-1 text-slate-500">Viimeisin sijainti vastaanotettu {new Date(coords.timestamp).toLocaleTimeString('fi-FI')}</p>}
            {activeShift && !trackerRef.current.active && <button type="button" onClick={startGpsTracking} className="mt-2 text-xs font-semibold text-green-800 underline">Yritä GPS-yhteyttä uudelleen</button>}
          </div>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {!activeShift ? (
            <button type="button" disabled={busy} onClick={handleStartShift} className="flex min-h-14 items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-6 py-4 text-base font-bold text-white shadow-lg transition hover:bg-emerald-700 disabled:opacity-60 sm:col-span-2">
              <Play className="h-5 w-5" aria-hidden="true" />{busy ? 'Käynnistetään…' : 'Työ alkaa'}
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={handleEndShift} className="flex min-h-14 items-center justify-center gap-2.5 rounded-2xl bg-green-800 px-6 py-4 text-base font-bold text-white shadow-lg transition hover:bg-green-900 disabled:opacity-60 sm:col-span-2">
              <Square className="h-5 w-5" aria-hidden="true" />{busy ? 'Lopetetaan…' : 'Työ loppuu'}
            </button>
          )}
        </div>

        <div className="mt-5 flex items-center gap-2 rounded-xl bg-green-50/70 px-4 py-3 text-xs text-slate-700">
          <Shield className="h-4 w-4 shrink-0 text-green-800" aria-hidden="true" />
          <span><strong>Sijaintitietojen käsittely:</strong> Ylläpito näkee aktiivisen sijainnin työvuoron aikana. Aloitus- ja lopetuskoordinaatit tallennetaan työvuorolle ja lähetetään Digitransitille osoitteen selvittämistä varten. Reittihistoriaa ei tallenneta.</span>
        </div>
      </section>

      <section className="rounded-2xl border border-green-100 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Clock className="h-5 w-5 text-green-800" aria-hidden="true" />
          <h3 className="text-lg font-bold text-slate-900">Työvuorohistoria</h3>
        </div>
        {history.length === 0 ? <p className="text-sm text-slate-500">Ei vielä kirjattuja työvuoroja.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="visually-hidden">Omat työvuorot, aloitus- ja lopetusajat sekä kesto</caption>
              <thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th scope="col" className="py-2.5 pr-4">Aloitusaika</th><th scope="col" className="py-2.5 pr-4">Lopetusaika</th><th scope="col" className="py-2.5 pr-4">Kesto</th><th scope="col" className="py-2.5 pr-4">Aloituspaikka</th><th scope="col" className="py-2.5 pr-4">Lopetuspaikka</th><th scope="col" className="py-2.5">Tila</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{history.map((shift) => (
                <tr key={shift.id}>
                  <td className="py-3 pr-4 font-medium text-slate-800">{formatTime(shift.startTime)}</td>
                  <td className="py-3 pr-4 text-slate-600">{formatTime(shift.endTime)}</td>
                  <td className="py-3 pr-4 text-slate-600">{formatDuration(shift.startTime, shift.endTime)}</td>
                  <td className="py-3 pr-4 text-slate-700">
                    <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 shrink-0 text-green-700" aria-hidden="true" />{shift.startAddress || 'Osoitetta ei saatavilla'}</span>
                    <AddressAttribution source={shift.startAddressSource} retrievedAt={shift.startAddressRetrievedAt} />
                  </td>
                  <td className="py-3 pr-4 text-slate-700">
                    {shift.endAddress || 'Osoitetta ei saatavilla'}
                    <AddressAttribution source={shift.endAddressSource} retrievedAt={shift.endAddressRetrievedAt} />
                  </td>
                  <td className="py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${shift.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{shift.isActive ? 'Käynnissä' : 'Päättynyt'}</span></td>
                </tr>
                ))}</tbody>
            </table>
          </div>
        )}
        {hasOlderShifts && <button type="button" disabled={loadingOlder} onClick={loadOlderShifts} className="mt-4 min-h-10 rounded-xl border border-green-200 px-4 py-2 text-sm font-semibold text-green-900 hover:bg-green-50 disabled:opacity-60">{loadingOlder ? 'Ladataan…' : 'Näytä vanhemmat työvuorot'}</button>}
      </section>
    </div>
  );
}

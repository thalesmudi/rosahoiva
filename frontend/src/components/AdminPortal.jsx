import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  MapPin,
  MessageSquare,
  Phone,
  Search,
  Square,
  UserPlus,
  Users
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import ModalDialog from './ModalDialog';
import AdminShiftReport from './AdminShiftReport';
import { escapeHtml } from '../lib/html';

const STATUS_FILTERS = [
  { value: 'ALL', label: 'Kaikki' },
  { value: 'TYÖVUOROSSA', label: 'Työvuorossa' },
  { value: 'VAPAALLA', label: 'Vapaalla' },
  { value: 'POISSA', label: 'Poissa' }
];

const STATUS_PILL = {
  TYÖVUOROSSA: 'bg-emerald-100 text-emerald-800',
  VAPAALLA: 'bg-slate-100 text-slate-700',
  POISSA: 'bg-amber-100 text-amber-800'
};

const STATUS_TEXT = {
  TYÖVUOROSSA: 'Työvuorossa',
  VAPAALLA: 'Vapaalla',
  POISSA: 'Poissa'
};

function initialsOf(name = '') {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

export default function AdminPortal({ token, socket, onOpenChat, onAnnounce }) {
  const [employees, setEmployees] = useState([]);
  const [liveLocations, setLiveLocations] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPin, setNewPin] = useState('');
  const [newTitle, setNewTitle] = useState('Lähihoitaja');
  const [newPhone, setNewPhone] = useState('');
  const [addError, setAddError] = useState('');
  const [savingUser, setSavingUser] = useState(false);
  const [endingShiftFor, setEndingShiftFor] = useState(null);

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersRef = useRef(new Map());

  const searchId = useId();
  const statusId = useId();

  const loadEmployees = async () => {
    try {
      const data = await apiFetch('/api/users/employees', { token });
      setEmployees(data);
      const locs = data.filter((e) => e.liveLocation).map((e) => e.liveLocation);
      setLiveLocations(locs);
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEmployees();
  }, [token]);

  useEffect(() => {
    if (!socket) return;

    const onLocations = (locs) => {
      setLiveLocations(locs);
      setEmployees((prev) =>
        prev.map((emp) => {
          const found = locs.find((l) => l.userId === emp.id);
          return { ...emp, liveLocation: found || null };
        })
      );
    };

    const onStatusChange = () => {
      loadEmployees();
    };

    socket.on('all_nurse_locations', onLocations);
    socket.on('employee_status_changed', onStatusChange);
    socket.on('new_absence', onStatusChange);
    socket.on('absence_status_updated', onStatusChange);

    return () => {
      socket.off('all_nurse_locations', onLocations);
      socket.off('employee_status_changed', onStatusChange);
      socket.off('new_absence', onStatusChange);
      socket.off('absence_status_updated', onStatusChange);
    };
  }, [socket]);

  // Alusta Leaflet-kartta (OpenStreetMap)
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current).setView([60.1699, 24.9384], 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
      // Let the browser use the tile server's standard cache headers.
      referrerPolicy: 'strict-origin-when-cross-origin'
    }).addTo(map);

    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markersRef.current.clear();
    };
  }, []);

  // Päivitä hoitajien live-markkerit kartalla
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const currentIds = new Set(liveLocations.map((l) => l.userId));

    // Poista markkerit hoitajilta, joiden työvuoro on loppunut (GDPR)
    for (const [uid, marker] of markersRef.current.entries()) {
      if (!currentIds.has(uid)) {
        marker.remove();
        markersRef.current.delete(uid);
      }
    }

    for (const loc of liveLocations) {
      const icon = L.divIcon({
        className: 'nurse-marker-wrapper',
        html: `<div class="nurse-pin-pulse flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-green-800 text-xs font-bold text-white shadow-lg">${escapeHtml(
          initialsOf(loc.name)
        )}</div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18]
      });

      const popupHtml = `
        <div style="font-family: system-ui, sans-serif; min-width: 160px;">
          <strong style="color:#0f172a; font-size:14px;">${escapeHtml(loc.name)}</strong><br/>
          <span style="color:#059669; font-weight:600; font-size:12px;">● Työvuorossa</span><br/>
          <span style="color:#475569; font-size:12px;">Päivitetty: ${new Date(
            loc.updatedAt
          ).toLocaleTimeString('fi-FI')}</span>
          ${Number.isFinite(loc.accuracy) ? `<br/><span style="color:#475569; font-size:12px;">Tarkkuus: ±${Math.round(loc.accuracy)} m</span>` : ''}
        </div>
      `;

      const existing = markersRef.current.get(loc.userId);
      if (existing) {
        existing.setLatLng([loc.lat, loc.lng]);
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([loc.lat, loc.lng], { icon }).addTo(map).bindPopup(popupHtml);
        markersRef.current.set(loc.userId, marker);
      }
    }
  }, [liveLocations]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      const matchesName =
        !q ||
        emp.name.toLowerCase().includes(q) ||
        emp.username.toLowerCase().includes(q) ||
        (emp.title || '').toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'ALL' || emp.status === statusFilter;
      return matchesName && matchesStatus;
    });
  }, [employees, searchQuery, statusFilter]);

  const activeCount = employees.filter((e) => e.status === 'TYÖVUOROSSA').length;

  const focusOnNurse = (loc) => {
    if (!loc || !mapInstanceRef.current) return;
    mapInstanceRef.current.setView([loc.lat, loc.lng], 15, { animate: true });
    markersRef.current.get(loc.userId)?.openPopup();
  };

  const handleAddEmployee = async (e) => {
    e.preventDefault();
    setAddError('');
    setSavingUser(true);
    try {
      await apiFetch('/api/users', {
        token,
        method: 'POST',
        body: {
          name: newName,
          username: newUsername,
          pinCode: newPin,
          title: newTitle,
          phone: newPhone,
          role: 'HOITAJA'
        }
      });
      setAddModalOpen(false);
      setNewName('');
      setNewUsername('');
      setNewPin('');
      setNewPhone('');
      await loadEmployees();
      onAnnounce?.('Uusi hoitaja lisätty järjestelmään.');
    } catch (err) {
      setAddError(err.message);
    } finally {
      setSavingUser(false);
    }
  };

  const handleForceEndShift = async (employee) => {
    setEndingShiftFor(employee.id);
    try {
      await apiFetch(`/api/shifts/admin/${employee.id}/end`, { token, method: 'POST' });
      await loadEmployees();
      onAnnounce?.(`Työvuoro päätettiin ylläpidon toimesta: ${employee.name}.`);
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setEndingShiftFor(null);
    }
  };

  return (
    <div className="space-y-6">
      <AdminShiftReport token={token} onAnnounce={onAnnounce} />
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-green-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">Hoitajia yhteensä</p>
          <p className="mt-1 text-2xl font-extrabold text-slate-900">{employees.length}</p>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-emerald-700">Työvuorossa nyt</p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-700">{activeCount}</p>
        </div>
        <div className="rounded-2xl border border-green-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-green-800">Live-GPS aktiivisia</p>
          <p className="mt-1 text-2xl font-extrabold text-green-800">{liveLocations.length}</p>
        </div>
      </div>

      <section className="rounded-2xl border border-green-100 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <MapPin className="h-5 w-5 text-green-800" aria-hidden="true" />
              Reaaliaikainen sijaintikartta (OpenStreetMap)
            </h2>
            <p className="text-xs text-slate-500">
              Sijainti poistuu kartalta, jos sitä ei päivitetä kahteen minuuttiin.
            </p>
          </div>
          <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-bold text-green-900">
            {liveLocations.length} kartalla
          </span>
        </div>

        <div
          ref={mapContainerRef}
          aria-label="Aktiivisten hoitajien reaaliaikainen sijaintikartta"
          className="h-80 w-full overflow-hidden rounded-xl border border-slate-200 z-0"
        />
      </section>

      <section className="rounded-2xl border border-green-100 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <Users className="h-5 w-5 text-green-800" aria-hidden="true" />
            Työntekijät
          </h2>
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-green-800 px-4 py-2 text-sm font-bold text-white hover:bg-green-900"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Lisää hoitaja
          </button>
        </div>

        <search className="mb-4 grid gap-3 sm:grid-cols-[1fr_220px]">
          <div>
            <label htmlFor={searchId} className="block text-xs font-semibold text-slate-700">
              Hae nimellä tai tunnuksella
            </label>
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                id={searchId}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Etsi hoitajaa..."
                className="min-h-11 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-base"
              />
            </div>
          </div>

          <div>
            <label htmlFor={statusId} className="block text-xs font-semibold text-slate-700">
              Suodata tilan mukaan
            </label>
            <select
              id={statusId}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
            >
              {STATUS_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        </search>

        {loading ? (
          <p className="text-sm text-slate-500">Ladataan työntekijöitä...</p>
        ) : filteredEmployees.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            Hakuehdoilla ei löytynyt työntekijöitä.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredEmployees.map((emp) => {
              const live = liveLocations.find((l) => l.userId === emp.id) || null;
              return (
                <li
                  key={emp.id}
                  className="flex flex-wrap items-center justify-between gap-4 py-3.5"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-green-100 text-sm font-bold text-green-900">
                      {initialsOf(emp.name)}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900">{emp.name}</span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            STATUS_PILL[emp.status] || STATUS_PILL.VAPAALLA
                          }`}
                        >
                          {STATUS_TEXT[emp.status] || emp.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {emp.title} • @{emp.username}
                        {emp.phone ? (
                          <span className="ml-2 inline-flex items-center gap-1">
                            <Phone className="h-3 w-3" aria-hidden="true" />
                            {emp.phone}
                          </span>
                        ) : null}
                      </p>
                      {emp.activeShift?.isActive && !live && (
                        <p className="mt-1 text-xs font-medium text-amber-700">GPS-sijainti vanhentunut tai ei saatavilla</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {live && (
                      <button
                        type="button"
                        onClick={() => focusOnNurse(live)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        Näytä kartalla
                      </button>
                    )}
                    {emp.activeShift?.isActive && (
                      <button
                        type="button"
                        disabled={endingShiftFor === emp.id}
                        onClick={() => handleForceEndShift(emp)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60"
                      >
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                        {endingShiftFor === emp.id ? 'Päätetään…' : 'Päätä työvuoro'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenChat?.(emp.id)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-green-200 bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-900 hover:bg-green-100"
                    >
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      Viesti
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ModalDialog
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Lisää uusi hoitaja"
      >
        <form onSubmit={handleAddEmployee} className="space-y-4">
          {addError && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700">
              {addError}
            </div>
          )}
          <div>
            <label htmlFor="new-emp-name" className="block text-sm font-semibold text-slate-800">
              Koko nimi
            </label>
            <input
              id="new-emp-name"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="field-input mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
              placeholder="Esim. Laura Nieminen"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="new-emp-user" className="block text-sm font-semibold text-slate-800">
                Käyttäjätunnus
              </label>
              <input
                id="new-emp-user"
                required
                autoCapitalize="none"
                autoCorrect="off"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                className="field-input mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                placeholder="laura"
              />
            </div>
            <div>
              <label htmlFor="new-emp-pin" className="block text-sm font-semibold text-slate-800">
                PIN-koodi (4–8 numeroa)
              </label>
              <input
                id="new-emp-pin"
                required
                inputMode="numeric"
                pattern="\d{4,8}"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                className="field-input mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                placeholder="4444"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="new-emp-title" className="block text-sm font-semibold text-slate-800">
                Nimike
              </label>
              <input
                id="new-emp-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="field-input mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="new-emp-phone" className="block text-sm font-semibold text-slate-800">
                Puhelinnumero
              </label>
              <input
                id="new-emp-phone"
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="field-input mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                placeholder="040 555 6677"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="min-h-11 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700"
            >
              Peruuta
            </button>
            <button
              type="submit"
              disabled={savingUser}
              className="min-h-11 rounded-xl bg-green-800 px-5 py-2 text-sm font-bold text-white hover:bg-green-900 disabled:opacity-60"
            >
              {savingUser ? 'Tallennetaan...' : 'Tallenna hoitaja'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

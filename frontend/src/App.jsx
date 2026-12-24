import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  BookOpen,
  CalendarOff,
  Clock,
  LogOut,
  MapPin,
  MessageSquare
} from 'lucide-react';
import { getStoredAuth, setStoredAuth } from './lib/api';
import { registerServiceWorker } from './lib/push';
import LoginView from './components/LoginView';
import ChangePinView from './components/ChangePinView';
import ShiftsView from './components/ShiftsView';
import AbsencesView from './components/AbsencesView';
import AdminPortal from './components/AdminPortal';
import ChatView from './components/ChatView';
import InstructionsView from './components/InstructionsView';

export default function App() {
  const [auth, setAuth] = useState(() => getStoredAuth());
  const [socket, setSocket] = useState(null);
  const [tab, setTab] = useState(() => {
    const stored = getStoredAuth();
    return stored?.user?.role === 'ADMIN' ? 'admin' : 'shifts';
  });
  const [chatPeerId, setChatPeerId] = useState(null);
  const [toast, setToast] = useState('');
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    registerServiceWorker();
  }, []);

  useEffect(() => {
    if (!auth?.token || auth.user.mustChangePin) {
      setSocket(null);
      return;
    }

    const s = io({
      auth: { token: auth.token },
	  transports: ['polling'],
	  upgrade: false
    });

    s.on('new_absence', (absence) => {
      if (auth.user.role === 'ADMIN') {
        const msg = `Uusi poissaoloilmoitus: ${absence.user?.name} (${absence.reason})`;
        setToast(msg);
        setAnnouncement(msg);
      }
    });

    s.on('chat_message', (msg) => {
      if (msg.senderId !== auth.user.id) {
        const note = `Uusi viesti lähettäjältä ${msg.sender?.name}`;
        setToast(note);
        setAnnouncement(note);
      }
    });

    setSocket(s);
    return () => {
      s.disconnect();
    };
  }, [auth?.token, auth?.user?.id, auth?.user?.role]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const handleLogin = (data) => {
    setStoredAuth(data);
    setAuth(data);
    setTab(data.user.role === 'ADMIN' ? 'admin' : 'shifts');
  };

  const handlePinChanged = (data) => {
    setStoredAuth(data);
    setAuth(data);
    setTab(data.user.role === 'ADMIN' ? 'admin' : 'shifts');
  };

  const handleLogout = () => {
    socket?.disconnect();
    setStoredAuth(null);
    setAuth(null);
    setChatPeerId(null);
  };

  const handleAnnounce = (msg) => {
    setAnnouncement(msg);
    setToast(msg);
  };

  if (!auth) {
    return <LoginView onLogin={handleLogin} />;
  }

  if (auth.user.mustChangePin) {
    return <ChangePinView token={auth.token} onComplete={handlePinChanged} />;
  }

  const isAdmin = auth.user.role === 'ADMIN';
  const navItems = isAdmin
    ? [
        { id: 'admin', label: 'Admin & Kartta', icon: MapPin },
        { id: 'chat', label: 'Chat', icon: MessageSquare },
        { id: 'absences', label: 'Poissaolot', icon: CalendarOff },
        { id: 'instructions', label: 'Ohjekirjasto', icon: BookOpen }
      ]
    : [
        { id: 'shifts', label: 'Työvuoro & GPS', icon: Clock },
        { id: 'chat', label: 'Chat', icon: MessageSquare },
        { id: 'absences', label: 'Poissaolot', icon: CalendarOff },
        { id: 'instructions', label: 'Ohjeet', icon: BookOpen }
      ];

  return (
    <div className="min-h-screen bg-green-50/40 pb-10">
      <a href="#main-content" className="visually-hidden">
        Siirry pääsisältöön
      </a>

      {/* Yksi keskitetty polite live-alue ruudunlukijoille */}
      <div aria-live="polite" className="visually-hidden">
        {announcement}
      </div>

      <header className="sticky top-0 z-20 border-b border-green-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <a href="https://time.rosahoiva.fi" aria-label="RosaHoiva etusivu" className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-green-600 focus:ring-offset-2">
              <img src="/icon.svg" alt="" className="h-8 w-8" />
            </a>
            <div>
              <a href="https://time.rosahoiva.fi" className="text-lg font-extrabold leading-tight text-slate-900 hover:text-green-800">RosaHoiva</a>
              <p className="text-xs text-slate-500">
                {auth.user.name} •{' '}
                <span className="font-semibold text-green-800">{auth.user.role}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-green-50 hover:text-green-900"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Kirjaudu ulos
          </button>
        </div>

        <nav
          aria-label="Päävalikko"
          className="mx-auto flex max-w-6xl gap-1.5 overflow-x-auto px-4 pb-3"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  active
                    ? 'bg-green-800 text-white shadow-sm'
                    : 'bg-green-50/70 text-slate-700 hover:bg-green-100'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {toast && (
        <div className="mx-auto mt-4 max-w-6xl px-4">
          <div className="rounded-xl border border-green-200 bg-green-800 px-4 py-3 text-sm font-semibold text-white shadow-md">
            {toast}
          </div>
        </div>
      )}

      <main id="main-content" tabIndex={-1} className="mx-auto mt-6 max-w-6xl px-4">
        {tab === 'admin' && isAdmin && (
          <AdminPortal
            token={auth.token}
            socket={socket}
            onAnnounce={handleAnnounce}
            onOpenChat={(peerId) => {
              setChatPeerId(peerId);
              setTab('chat');
            }}
          />
        )}
        {!isAdmin && (
          <div hidden={tab !== 'shifts'}>
            <ShiftsView
              key={`${auth.user.id}:${auth.token}`}
              token={auth.token}
              user={auth.user}
              socket={socket}
              onAnnounce={handleAnnounce}
            />
          </div>
        )}
        {tab === 'chat' && (
          <ChatView
            token={auth.token}
            user={auth.user}
            socket={socket}
            initialPeerId={chatPeerId}
          />
        )}
        {tab === 'absences' && (
          <AbsencesView
            token={auth.token}
            user={auth.user}
            socket={socket}
            onAnnounce={handleAnnounce}
          />
        )}
        {tab === 'instructions' && (
          <InstructionsView
            token={auth.token}
            user={auth.user}
            socket={socket}
            onAnnounce={handleAnnounce}
          />
        )}
      </main>
    </div>
  );
}

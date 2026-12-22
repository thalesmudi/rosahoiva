import React, { useEffect, useId, useRef, useState } from 'react';
import { MessageSquare, Send, UserCircle2 } from 'lucide-react';
import { apiFetch } from '../lib/api';

export default function ChatView({ token, user, socket, initialPeerId }) {
  const [contacts, setContacts] = useState([]);
  const [selectedPeer, setSelectedPeer] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const formRef = useRef(null);
  const listEndRef = useRef(null);
  const inputId = useId();

  useEffect(() => {
    apiFetch('/api/chat/contacts', { token })
      .then((list) => {
        setContacts(list);
        if (initialPeerId) {
          const found = list.find((c) => c.id === initialPeerId);
          if (found) {
            setSelectedPeer(found);
            return;
          }
        }
        if (list.length > 0 && !selectedPeer) {
          setSelectedPeer(list[0]);
        }
      })
      .catch(console.error);
  }, [token, initialPeerId]);

  useEffect(() => {
    if (!selectedPeer) return;
    setLoadingMsgs(true);
    apiFetch(`/api/chat/${selectedPeer.id}`, { token })
      .then((msgs) => {
        setMessages(msgs);
        setContacts((prev) =>
          prev.map((c) => (c.id === selectedPeer.id ? { ...c, unreadCount: 0 } : c))
        );
      })
      .catch(console.error)
      .finally(() => setLoadingMsgs(false));
  }, [selectedPeer?.id, token]);

  useEffect(() => {
    if (!socket) return;
    const handleIncoming = (msg) => {
      const peerId = msg.senderId === user.id ? msg.receiverId : msg.senderId;

      if (selectedPeer && peerId === selectedPeer.id) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }

      setContacts((prev) =>
        prev.map((c) => {
          if (c.id !== peerId) return c;
          const isCurrent = selectedPeer?.id === peerId;
          return {
            ...c,
            lastMessage: msg,
            unreadCount: isCurrent || msg.senderId === user.id ? 0 : (c.unreadCount || 0) + 1
          };
        })
      );
    };

    socket.on('chat_message', handleIncoming);
    return () => socket.off('chat_message', handleIncoming);
  }, [socket, selectedPeer?.id, user.id]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !selectedPeer || !socket) return;

    socket.emit('send_chat_message', {
      receiverId: selectedPeer.id,
      text
    });
    setDraft('');
  };

  // IME-turvallinen Enter-lähetys (estää lähetyksen kesken merkkien yhdistämisen)
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      formRef.current?.requestSubmit();
    }
  };

  return (
    <div className="grid min-h-[540px] overflow-hidden rounded-2xl border border-green-100 bg-white shadow-sm md:grid-cols-[260px_1fr]">
      <aside className="border-b border-green-100 bg-green-50/30 md:border-b-0 md:border-r">
        <div className="border-b border-green-100 px-4 py-3.5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <MessageSquare className="h-4 w-4 text-green-800" aria-hidden="true" />
            {user.role === 'ADMIN' ? 'Hoitajat (1-to-1 Chat)' : 'Yhteys esihenkilöön'}
          </h2>
        </div>
        <ul className="divide-y divide-green-100/70">
          {contacts.map((c) => {
            const active = selectedPeer?.id === c.id;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelectedPeer(c)}
                  className={`flex min-h-14 w-full items-center justify-between gap-2 px-4 py-3 text-left transition ${
                    active ? 'bg-green-100/80 text-green-950' : 'hover:bg-green-50/70'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{c.name}</p>
                    <p className="truncate text-xs text-slate-500">
                      {c.lastMessage ? c.lastMessage.text : c.title}
                    </p>
                  </div>
                  {c.unreadCount > 0 && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-green-800 px-1.5 text-xs font-bold text-white">
                      {c.unreadCount}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      <section className="flex flex-col">
        {selectedPeer ? (
          <>
            <header className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-3.5">
              <UserCircle2 className="h-6 w-6 text-green-800" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">{selectedPeer.name}</h3>
                <p className="text-xs text-slate-500">{selectedPeer.title}</p>
              </div>
            </header>

            <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/50 p-4" style={{ maxHeight: 390 }}>
              {loadingMsgs ? (
                <p className="text-center text-sm text-slate-500">Ladataan viestejä...</p>
              ) : messages.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-500">
                  Aloita keskustelu lähettämällä viesti.
                </p>
              ) : (
                messages.map((m) => {
                  const mine = m.senderId === user.id;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm shadow-xs ${
                          mine
                            ? 'rounded-br-sm bg-green-800 text-white'
                            : 'rounded-bl-sm border border-slate-200 bg-white text-slate-800'
                        }`}
                      >
                        <p className="whitespace-pre-wrap">{m.text}</p>
                        <p
                          className={`mt-1 text-[10px] ${
                            mine ? 'text-green-100' : 'text-slate-400'
                          }`}
                        >
                          {new Date(m.createdAt).toLocaleTimeString('fi-FI', {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={listEndRef} />
            </div>

            <form
              ref={formRef}
              onSubmit={handleSubmit}
              className="flex items-end gap-2 border-t border-slate-100 bg-white p-3"
            >
              <label htmlFor={inputId} className="visually-hidden">
                Kirjoita viesti
              </label>
              <textarea
                id={inputId}
                name="message"
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={`Kirjoita viesti henkilölle ${selectedPeer.name}...`}
                className="min-h-11 flex-1 resize-y rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
              />
              <button
                type="submit"
                aria-label="Lähetä viesti"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-green-800 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-green-900"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Lähetä</span>
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">
            Valitse keskustelukumppani.
          </div>
        )}
      </section>
    </div>
  );
}

import React, { useEffect, useId, useState } from 'react';
import { BookOpen, CheckCircle2, FileText, Plus, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '../lib/api';
import ModalDialog from './ModalDialog';

export default function InstructionsView({ token, user, socket, onAnnounce }) {
  const [instructions, setInstructions] = useState([]);
  const [totalNurses, setTotalNurses] = useState(0);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Yleinen');
  const [content, setContent] = useState('');
  const [file, setFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const titleId = useId();
  const catId = useId();
  const contentId = useId();
  const fileId = useId();

  const downloadFile = async (instruction) => {
    try {
      const response = await fetch(instruction.fileUrl, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error('Tiedoston lataaminen epÃ¤onnistui.');
      const blobUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = instruction.fileName || 'ohjetiedosto';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      onAnnounce?.(err.message);
    }
  };

  const loadInstructions = async () => {
    try {
      const data = await apiFetch('/api/instructions', { token });
      setInstructions(data.instructions);
      setTotalNurses(data.totalNurses || 0);
    } catch (err) {
      onAnnounce?.(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInstructions();
  }, [token]);

  useEffect(() => {
    if (!socket) return;
    const onNew = () => loadInstructions();
    const onAck = () => loadInstructions();
    socket.on('new_instruction', onNew);
    socket.on('instruction_acknowledged', onAck);
    return () => {
      socket.off('new_instruction', onNew);
      socket.off('instruction_acknowledged', onAck);
    };
  }, [socket]);

  const handleAck = async (id) => {
    try {
      const receipt = await apiFetch(`/api/instructions/${id}/ack`, {
        token,
        method: 'POST'
      });
      setInstructions((prev) =>
        prev.map((inst) => (inst.id === id ? { ...inst, receipts: [receipt] } : inst))
      );
      onAnnounce?.('Ohje kuitattu luetuksi.');
    } catch (err) {
      onAnnounce?.(err.message);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!title.trim() || (!content.trim() && !file)) {
      setFormError('Anna otsikko ja joko tekstiohje tai PDF/tekstitiedosto.');
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('category', category);
      if (content.trim()) formData.append('content', content.trim());
      if (file) formData.append('file', file);

      await apiFetch('/api/instructions', {
        token,
        method: 'POST',
        body: formData,
        isFormData: true
      });

      setTitle('');
      setContent('');
      setFile(null);
      setModalOpen(false);
      await loadInstructions();
      onAnnounce?.('Uusi ohje julkaistu ohjekirjastoon.');
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await apiFetch(`/api/instructions/${id}`, { token, method: 'DELETE' });
      setInstructions((prev) => prev.filter((i) => i.id !== id));
      onAnnounce?.('Ohje poistettu.');
    } catch (err) {
      onAnnounce?.(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-green-100 bg-white p-6 shadow-sm">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-5 w-5 text-green-800" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">Ohjekirjasto &amp; Lukukuittaukset</h2>
              <p className="text-xs text-slate-500">
                {user.role === 'ADMIN'
                  ? 'Julkaise PDF- tai tekstiohjeita ja seuraa hoitajien lukukuittauksia.'
                  : 'Lue ajantasaiset työohjeet ja kuittaa ne luetuksi aikaleimalla.'}
              </p>
            </div>
          </div>

          {user.role === 'ADMIN' && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-green-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-green-900"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Lisää ohje
            </button>
          )}
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">Ladataan ohjeita...</p>
        ) : instructions.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            Ohjekirjastossa ei ole vielä ohjeita.
          </p>
        ) : (
          <ul className="space-y-4">
            {instructions.map((inst) => {
              const myReceipt = user.role !== 'ADMIN' ? inst.receipts?.[0] : null;
              return (
                <li key={inst.id} className="rounded-2xl border border-slate-200 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-900">
                          {inst.category}
                        </span>
                        <span className="text-xs text-slate-400">
                          Julkaistu {new Date(inst.createdAt).toLocaleDateString('fi-FI')}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-base font-bold text-slate-900">{inst.title}</h3>
                    </div>

                    {user.role === 'ADMIN' ? (
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                          Kuitattu: {inst.receipts?.length || 0} / {totalNurses}
                        </span>
                        <button
                          type="button"
                          aria-label={`Poista ohje ${inst.title}`}
                          onClick={() => handleDelete(inst.id)}
                          className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ) : myReceipt ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-800">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Luettu {new Date(myReceipt.readAt).toLocaleString('fi-FI')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleAck(inst.id)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Kuittaa luetuksi
                      </button>
                    )}
                  </div>

                  {inst.content && (
                    <p className="mt-3 whitespace-pre-line rounded-xl bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-700">
                      {inst.content}
                    </p>
                  )}

                  {inst.fileUrl && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => downloadFile(inst)}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-green-200 bg-green-50/70 px-3.5 py-2 text-xs font-bold text-green-900 hover:bg-green-100"
                      >
                        <FileText className="h-4 w-4" aria-hidden="true" />
                        Avaa liitetiedosto ({inst.fileName || 'PDF/Teksti'})
                      </button>
                    </div>
                  )}

                  {user.role === 'ADMIN' && inst.receipts && inst.receipts.length > 0 && (
                    <div className="mt-4 border-t border-slate-100 pt-3">
                      <p className="mb-1.5 text-xs font-semibold text-slate-600">Lukukuittaukset:</p>
                      <div className="flex flex-wrap gap-2">
                        {inst.receipts.map((r) => (
                          <span
                            key={r.id}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs text-emerald-900"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                            <strong>{r.user?.name}</strong>
                            <span className="text-emerald-700">
                              ({new Date(r.readAt).toLocaleString('fi-FI')})
                            </span>
                          </span>
                        ))}
                      </div>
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
        title="Lisää uusi ohje ohjekirjastoon"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700">
              {formError}
            </div>
          )}

          <div>
            <label htmlFor={titleId} className="block text-sm font-semibold text-slate-800">
              Ohjeen otsikko
            </label>
            <input
              id={titleId}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="field-input mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
              placeholder="Esim. Lääkehoidon päivitys"
            />
          </div>

          <div>
            <label htmlFor={catId} className="block text-sm font-semibold text-slate-800">
              Kategoria
            </label>
            <select
              id={catId}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
            >
              <option value="Yleinen">Yleinen</option>
              <option value="Lääkehoito">Lääkehoito</option>
              <option value="Hygienia">Hygienia</option>
              <option value="Tietosuoja">Tietosuoja</option>
              <option value="Turvallisuus">Turvallisuus</option>
            </select>
          </div>

          <div>
            <label htmlFor={contentId} className="block text-sm font-semibold text-slate-800">
              Ohjeen tekstisisältö
            </label>
            <textarea
              id={contentId}
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-base"
              placeholder="Kirjoita ohjeen keskeinen sisältö..."
            />
          </div>

          <div>
            <label htmlFor={fileId} className="block text-sm font-semibold text-slate-800">
              Liitetiedosto (.pdf, .txt, .md — valinnainen)
            </label>
            <label
              htmlFor={fileId}
              className="mt-1.5 flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-green-300 bg-green-50/50 px-4 py-2.5 text-sm text-green-950 hover:bg-green-50"
            >
              <Upload className="h-4 w-4 text-green-800" aria-hidden="true" />
              <span>{file ? file.name : 'Valitse PDF- tai tekstitiedosto'}</span>
            </label>
            <input
              id={fileId}
              type="file"
              accept=".pdf,.txt,.md,application/pdf,text/plain"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="visually-hidden"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="min-h-11 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700"
            >
              Peruuta
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 rounded-xl bg-green-800 px-5 py-2 text-sm font-bold text-white hover:bg-green-900 disabled:opacity-60"
            >
              {submitting ? 'Julkaistaan...' : 'Julkaise ohje'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

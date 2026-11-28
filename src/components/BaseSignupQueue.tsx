import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPost, subscribeChanges } from '../lib/api';
import { PROFILES, PROFILE_IDS, type Profile } from '../../server/auth/profiles';

interface Request { id: string; name: string; email: string; createdAt: string }

const fieldCls = 'rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-xs font-medium text-zinc-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white';

/** Quem escolheu esta Base no 1º acesso: o admin da Base escolhe o perfil e libera (ou recusa). */
export const BaseSignupQueue: React.FC<{ onDone?: () => void }> = ({ onDone }) => {
  const [items, setItems] = useState<Request[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setItems(await apiGet<Request[]>('/base-signups')); } catch { /* sem permissão: não mostra */ }
  }, []);

  useEffect(() => {
    load();
    return subscribeChanges((resource) => { if (resource === 'users') load(); });
  }, [load]);

  if (items.length === 0) return null;

  const act = async (r: Request, approve: boolean) => {
    setBusy(r.id);
    try {
      if (approve) {
        const profile = profiles[r.id] ?? 'mecanico';
        await apiPost(`/base-signups/${r.id}/approve`, { profile });
        toast.success(`${r.name} entrou na Base como ${PROFILES[profile].label}.`);
      } else {
        await apiPost(`/base-signups/${r.id}/reject`);
        toast.success(`Pedido de ${r.name} recusado.`);
      }
      setItems(prev => prev.filter(x => x.id !== r.id));
      onDone?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível concluir.');
      load();
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="base-signups-title" className="overflow-hidden rounded-xl border border-amber-200/80 bg-white shadow-xs dark:border-amber-900/50 dark:bg-zinc-900/90">
      <div className="flex items-center gap-2.5 border-b border-amber-100 bg-amber-50/60 px-4 py-2.5 dark:border-amber-900/40 dark:bg-amber-950/20">
        <UserPlus size={15} className="text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <h2 id="base-signups-title" className="text-sm font-semibold text-zinc-900 dark:text-white">Pedidos para entrar nesta Base</h2>
        <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white">{items.length}</span>
      </div>
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {items.map(r => {
          const working = busy === r.id;
          return (
            <li key={r.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-zinc-900 dark:text-white">{r.name}</p>
                <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">{r.email}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor={`bs-profile-${r.id}`} className="sr-only">Perfil de {r.name}</label>
                <select
                  id={`bs-profile-${r.id}`}
                  value={profiles[r.id] ?? 'mecanico'}
                  onChange={e => setProfiles(p => ({ ...p, [r.id]: e.target.value as Profile }))}
                  className={`${fieldCls} cursor-pointer`}
                >
                  {PROFILE_IDS.map(id => <option key={id} value={id}>{PROFILES[id].label}</option>)}
                </select>
                <button type="button" onClick={() => act(r, true)} disabled={working} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 cursor-pointer">
                  {working ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Check size={13} aria-hidden="true" />} Liberar
                </button>
                <button type="button" onClick={() => act(r, false)} disabled={working} aria-label={`Recusar pedido de ${r.name}`} title="Recusar" className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-60 dark:hover:bg-red-950/40 cursor-pointer">
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

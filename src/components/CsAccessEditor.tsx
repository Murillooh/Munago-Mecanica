import React, { useEffect, useState } from 'react';
import { Headset, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiPut } from '../lib/api';

export interface CsUser { id: string; name: string; email: string; workspaceName: string }

/** Admin geral marca quais pessoas do Time CS atendem esta oficina externa (elas trocam para ela pelo seletor de Base). */
export const CsAccessEditor: React.FC<{
  workspaceId: string;
  csUsers: CsUser[];
  selected: string[];
  onSaved: (userIds: string[]) => void;
}> = ({ workspaceId, csUsers, selected, onSaved }) => {
  const [picked, setPicked] = useState<Set<string>>(new Set(selected));
  const [saving, setSaving] = useState(false);
  // A lista chega como array novo a cada render do pai: compara pelo conteúdo.
  const selectedKey = [...selected].sort().join(',');
  useEffect(() => setPicked(new Set(selectedKey ? selectedKey.split(',') : [])), [selectedKey]);

  const dirty = picked.size !== selected.length || selected.some(id => !picked.has(id));
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const save = async () => {
    setSaving(true);
    try {
      const { userIds } = await apiPut<{ userIds: string[] }>(`/admin/workspaces/${workspaceId}/access`, { userIds: [...picked] });
      onSaved(userIds);
      toast.success('Time CS desta oficina atualizado.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className="mb-3 rounded-lg border border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
        <Headset size={13} aria-hidden="true" /> Time CS que atende esta oficina
      </legend>
      {csUsers.length === 0 ? (
        <p className="text-xs text-zinc-500">Ninguém com o perfil "Time CS" ainda. Cadastre o CS numa Base da empresa com esse perfil.</p>
      ) : (
        <>
          <ul className="grid gap-1 sm:grid-cols-2">
            {csUsers.map(u => (
              <li key={u.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <input type="checkbox" checked={picked.has(u.id)} onChange={() => toggle(u.id)} className="accent-blue-600" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-zinc-900 dark:text-white">{u.name}</span>
                    <span className="block truncate text-[11px] text-zinc-500">{u.email} · {u.workspaceName}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-end">
            <button type="button" onClick={save} disabled={!dirty || saving} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 cursor-pointer disabled:cursor-default">
              {saving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />} Salvar
            </button>
          </div>
        </>
      )}
    </fieldset>
  );
};

import React, { useEffect, useState } from 'react';
import { AlertCircle, Building2, Loader2, Store, Wrench } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';

/** partner = trabalha numa mecânica parceira já cadastrada (vai como 'internal' para a API, com a Base dela). */
type Kind = 'internal' | 'partner' | 'external';
type Option = { id: string; name: string; external: boolean };

const fieldCls = 'w-full rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-3 text-sm font-medium text-white placeholder:text-zinc-500 outline-none transition-colors focus:border-blue-500 focus:ring-4 focus:ring-blue-600/15';

/**
 * 1º acesso: a pessoa diz onde vai trabalhar. Base da LocAgora → o admin daquela Base (ou o geral) libera.
 * Mecânica parceira já cadastrada → o dono dela libera. Oficina nova → a LocAgora aprova e cria a Base com ela como dona.
 */
export const SignupRequestForm: React.FC<{
  initial: { workspaceId?: string | null; workshopName?: string | null };
  onSent: () => Promise<void>;
  onCancel?: () => void;
}> = ({ initial, onSent, onCancel }) => {
  const [kind, setKind] = useState<Kind>(initial.workshopName ? 'external' : 'internal');
  const [options, setOptions] = useState<Option[] | null>(null);
  const [workspaceId, setWorkspaceId] = useState(initial.workspaceId ?? '');
  const [workshopName, setWorkshopName] = useState(initial.workshopName ?? '');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    apiGet<Option[]>('/signup-options')
      .then((list) => {
        setOptions(list);
        // Pedido anterior numa mecânica parceira reabre na aba certa.
        if (list.some(o => o.external && o.id === initial.workspaceId)) setKind('partner');
      })
      .catch(() => setOptions([]));
  }, [initial.workspaceId]);

  const bases = options?.filter(o => (kind === 'partner') === !!o.external) ?? null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (kind !== 'external' && !bases?.some(b => b.id === workspaceId)) {
      return setError(kind === 'partner' ? 'Escolha a sua mecânica.' : 'Escolha a sua Base.');
    }
    if (kind === 'external' && workshopName.trim().length < 2) return setError('Informe o nome da sua oficina.');
    setSending(true);
    try {
      await apiPost('/signup-request', kind === 'external'
        ? { kind, workshopName: workshopName.trim() }
        : { kind: 'internal', workspaceId });
      await onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar.');
    } finally {
      setSending(false);
    }
  };

  const option = (value: Kind, Icon: typeof Store, title: string, text: string) => (
    <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition-colors ${kind === value ? 'border-blue-500 bg-blue-500/10' : 'border-zinc-700 bg-zinc-800/40 hover:border-zinc-600'}`}>
      <input type="radio" name="signup-kind" value={value} checked={kind === value} onChange={() => setKind(value)} className="mt-1 accent-blue-500" />
      <Icon size={20} className={kind === value ? 'mt-0.5 shrink-0 text-blue-400' : 'mt-0.5 shrink-0 text-zinc-500'} aria-hidden="true" />
      <span>
        <span className="block text-sm font-semibold text-white">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-zinc-400">{text}</span>
      </span>
    </label>
  );

  return (
    <form onSubmit={submit} className="max-w-md space-y-4" aria-busy={sending}>
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">Onde você vai trabalhar?</h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">Conte para a gente e o seu acesso vai para quem libera.</p>
      </div>

      <fieldset className="space-y-3">
        <legend className="sr-only">Tipo de acesso</legend>
        {option('internal', Building2, 'Trabalho numa Base da LocAgora', 'O administrador da Base libera a sua entrada.')}
        {option('partner', Wrench, 'Trabalho numa mecânica parceira', 'O dono da mecânica libera a sua entrada.')}
        {option('external', Store, 'Tenho uma oficina parceira', 'Cadastre a sua oficina. Depois de aprovada, você mesmo coloca a sua equipe.')}
      </fieldset>

      {kind !== 'external' ? (
        <div className="space-y-1.5">
          <label htmlFor="signup-base" className="ml-1 text-[11px] font-bold text-zinc-400">{kind === 'partner' ? 'Sua mecânica' : 'Sua Base'}</label>
          <select id="signup-base" value={workspaceId} onChange={e => setWorkspaceId(e.target.value)} disabled={!bases} className={`${fieldCls} cursor-pointer`}>
            <option value="">{!bases ? 'Carregando…' : bases.length === 0 ? 'Nenhuma cadastrada ainda' : kind === 'partner' ? 'Escolha a mecânica' : 'Escolha a Base'}</option>
            {bases?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      ) : (
        <div className="space-y-1.5">
          <label htmlFor="signup-workshop" className="ml-1 text-[11px] font-bold text-zinc-400">Nome da oficina</label>
          <input id="signup-workshop" value={workshopName} onChange={e => setWorkshopName(e.target.value)} maxLength={100} placeholder="Ex.: Moto Center Silva" autoComplete="organization" className={fieldCls} />
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-900/40 bg-red-900/20 p-3 text-xs font-bold text-red-400">
          <AlertCircle size={16} aria-hidden="true" /> {error}
        </p>
      )}

      <div className="flex gap-3">
        <button type="submit" disabled={sending} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 cursor-pointer">
          {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : 'Enviar pedido'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-xl border border-zinc-700 bg-zinc-800/60 px-5 py-3.5 text-sm font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 cursor-pointer">
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
};

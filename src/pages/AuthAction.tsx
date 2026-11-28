import React, { useEffect, useState } from 'react';
import { applyActionCode, confirmPasswordReset, verifyPasswordResetCode } from 'firebase/auth';
import { CheckCircle2, AlertCircle, Loader2, Lock, MailCheck, ChevronRight, Eye, EyeOff } from 'lucide-react';
import { AUTH_BG } from '../components/auth/authStyles';
import { auth, authErrorMessage } from '../lib/auth';

/**
 * Página dos links que o Firebase manda por e-mail (confirmar e-mail e criar nova senha).
 * No Firebase › Authentication › Modelos, a "URL de ação" aponta para o site: o link chega como
 * /?mode=verifyEmail|resetPassword&oobCode=... e o App mostra esta tela no lugar do login.
 */
type State =
  | { step: 'loading' }
  | { step: 'newPassword'; email: string }
  | { step: 'done'; title: string; text: string }
  | { step: 'error'; text: string };

const inputClass = 'w-full rounded-xl border border-zinc-700 bg-zinc-800 py-3.5 pl-11 pr-4 text-sm font-medium text-white placeholder:text-zinc-500 outline-none transition-colors focus:border-blue-500 focus:ring-4 focus:ring-blue-600/15';
const linkError = (e: unknown) => {
  const code = (e as { code?: string })?.code;
  if (code === 'auth/expired-action-code') return 'Este link expirou. Peça um novo na tela de login.';
  if (code === 'auth/invalid-action-code') return 'Este link já foi usado ou não é mais válido. Se já confirmou, é só entrar.';
  return authErrorMessage(e);
};

export default function AuthAction({ mode, code }: { mode: string; code: string }) {
  const [state, setState] = useState<State>({ step: 'loading' });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (mode === 'verifyEmail') {
      applyActionCode(auth, code)
        .then(() => setState({ step: 'done', title: 'E-mail confirmado!', text: 'Tudo certo. Volte para o login e entre com seu e-mail e senha.' }))
        .catch((e) => setState({ step: 'error', text: linkError(e) }));
    } else if (mode === 'resetPassword') {
      verifyPasswordResetCode(auth, code)
        .then((email) => setState({ step: 'newPassword', email }))
        .catch((e) => setState({ step: 'error', text: linkError(e) }));
    } else {
      setState({ step: 'error', text: 'Link desconhecido. Volte para o login.' });
    }
  }, [mode, code]);

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (password !== confirm) return setFormError('As senhas não coincidem.');
    setSaving(true);
    try {
      await confirmPasswordReset(auth, code, password);
      setState({ step: 'done', title: 'Senha criada!', text: 'Pronto. Volte para o login e entre com a nova senha.' });
    } catch (err) {
      setFormError(linkError(err));
    } finally {
      setSaving(false);
    }
  };

  // Sai da URL do link (com o código) e volta para o login limpo.
  const goToLogin = () => window.location.replace('/');

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-zinc-950 px-4 py-10 font-sans">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={AUTH_BG.glow} />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={AUTH_BG.grid} />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={AUTH_BG.vignette} />

      <main className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/10 bg-zinc-900 shadow-2xl">
        <div className="bg-blue-600 px-8 py-6">
          <div className="flex items-center gap-3">
            <img src="/brand/locagora-icon.png" alt="" width={44} height={44} className="h-11 w-11 rounded-xl shadow-lg ring-1 ring-white/20" />
            <span className="text-2xl font-bold tracking-tight text-white">LocAgora <span className="text-blue-100">Mecânica</span></span>
          </div>
        </div>

        <div className="px-8 py-8" aria-live="polite">
          {state.step === 'loading' && (
            <div className="flex flex-col items-center gap-3 py-6 text-zinc-400">
              <Loader2 className="h-8 w-8 animate-spin text-blue-500" aria-hidden="true" />
              <p className="text-sm font-medium">Conferindo o link…</p>
            </div>
          )}

          {state.step === 'done' && (
            <div className="text-center">
              <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                {mode === 'verifyEmail' ? <MailCheck size={32} aria-hidden="true" /> : <CheckCircle2 size={32} aria-hidden="true" />}
              </div>
              <h1 className="text-2xl font-bold text-white">{state.title}</h1>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">{state.text}</p>
              <button type="button" onClick={goToLogin} className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white transition-colors hover:bg-blue-700 cursor-pointer">
                Ir para o login <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}

          {state.step === 'error' && (
            <div className="text-center">
              <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-red-500/15 text-red-400">
                <AlertCircle size={32} aria-hidden="true" />
              </div>
              <h1 className="text-2xl font-bold text-white">Não deu certo</h1>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">{state.text}</p>
              <button type="button" onClick={goToLogin} className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-800 py-3.5 text-sm font-bold text-white transition-colors hover:bg-zinc-700 cursor-pointer">
                Voltar para o login
              </button>
            </div>
          )}

          {state.step === 'newPassword' && (
            <form onSubmit={savePassword} className="space-y-4" aria-busy={saving}>
              <div>
                <h1 className="text-2xl font-bold text-white">Criar nova senha</h1>
                <p className="mt-1 text-sm text-zinc-400">Para a conta <span className="font-semibold text-zinc-200">{state.email}</span></p>
              </div>
              {([['new-password', 'Nova senha', password, setPassword], ['confirm-password', 'Confirmar nova senha', confirm, setConfirm]] as const).map(([id, label, value, set]) => (
                <div key={id} className="space-y-1.5">
                  <label htmlFor={id} className="ml-1 text-[11px] font-bold text-zinc-400">{label}</label>
                  <div className="relative">
                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={16} aria-hidden="true" />
                    <input id={id} type={visible[id] ? 'text' : 'password'} autoComplete="new-password" required minLength={8} value={value} onChange={(e) => set(e.target.value)} placeholder="••••••••" aria-invalid={id === 'confirm-password' && formError ? true : undefined} aria-describedby="password-hint" className={`${inputClass} pr-12`} />
                    <button
                      type="button"
                      onClick={() => setVisible(v => ({ ...v, [id]: !v[id] }))}
                      aria-label={visible[id] ? `Ocultar ${label.toLowerCase()}` : `Mostrar ${label.toLowerCase()}`}
                      aria-pressed={!!visible[id]}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-zinc-400 transition-colors hover:bg-zinc-700/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
                    >
                      {visible[id] ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              ))}
              <p id="password-hint" className="ml-1 text-[11px] text-zinc-400">Mínimo de 8 caracteres, com letras minúsculas e números.</p>
              {formError && (
                <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-900/40 bg-red-900/20 p-3 text-xs font-bold text-red-400">
                  <AlertCircle size={16} aria-hidden="true" /> {formError}
                </p>
              )}
              <button type="submit" disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
                {saving ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : 'Salvar nova senha'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}

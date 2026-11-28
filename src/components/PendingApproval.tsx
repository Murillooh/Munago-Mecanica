import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, LogOut, RefreshCw } from 'lucide-react';
import { AUTH_BG, AUTH_CHARACTER_URL, AUTH_PANEL_GRID } from './auth/authStyles';
import { AuthFeatures } from './auth/AuthFeatures';
import { Logo3D } from './Preloader';
import { SignupRequestForm } from './SignupRequestForm';
import { apiGet } from '../lib/api';

const POLL_MS = 15_000;

const STEPS = [
  { label: 'Conta criada', detail: 'Seu acesso já está cadastrado.', state: 'done' },
  { label: 'Aguardando aprovação', detail: 'Quem administra a Base ou a LocAgora analisa o seu pedido.', state: 'current' },
  { label: 'Acesso liberado', detail: 'Você entra direto no sistema, sem recarregar.', state: 'todo' },
] as const;

const SLANT = 64;
const ease = [0.22, 1, 0.36, 1] as const;
const rise = (i: number) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.5, ease, delay: 0.15 + i * 0.08 },
});

/** Topo da tela: só a logo 3D girando (mesma do preload). */
const WaitingEmblem: React.FC = () => (
  <div className="mb-6 -ml-2 flex h-28 w-36 items-center justify-start">
    <Logo3D />
  </div>
);

/** Espera de aprovação: mesmo visual da tela de login, conferindo sozinha se o acesso já foi liberado. */
export const PendingApproval: React.FC<{
  storeName: string;
  email?: string | null;
  /** O que a pessoa pediu no 1º acesso (vazio = ainda não pediu: mostra o formulário). */
  request: { workspaceId?: string | null; workshopName?: string | null };
  onRefresh: () => Promise<void>;
  onLogout: () => void;
}> = ({ storeName, email, request, onRefresh, onLogout }) => {
  const hasRequest = Boolean(request.workspaceId || request.workshopName);
  const [editing, setEditing] = useState(!hasRequest);
  const [baseName, setBaseName] = useState('');
  useEffect(() => {
    if (!request.workspaceId) return;
    apiGet<{ id: string; name: string }[]>('/signup-options')
      .then(list => setBaseName(list.find(b => b.id === request.workspaceId)?.name ?? ''))
      .catch(() => {});
  }, [request.workspaceId]);
  const [checking, setChecking] = useState(false);
  const [nextAt, setNextAt] = useState(() => Date.now() + POLL_MS);
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(false);

  const check = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    try {
      // Se o admin já aprovou, o perfil muda e o App sai desta tela sozinho.
      await onRefresh();
    } catch {
      // Falha de rede: tenta de novo no próximo ciclo.
    } finally {
      busy.current = false;
      setChecking(false);
      setNextAt(Date.now() + POLL_MS);
    }
  }, [onRefresh]);

  // Um relógio de 1 s move a contagem e dispara a verificação quando ela zera.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    window.addEventListener('focus', check);
    return () => { clearInterval(id); window.removeEventListener('focus', check); };
  }, [check]);
  useEffect(() => {
    if (now >= nextAt) check();
  }, [now, nextAt, check]);

  const secondsLeft = Math.max(0, Math.ceil((nextAt - now) / 1000));

  return (
    <div className="min-h-[100dvh] bg-zinc-950 flex flex-col items-center justify-center gap-6 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] md:p-6 relative overflow-hidden font-sans">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0" style={AUTH_BG.glow} />
        <div className="absolute inset-0" style={AUTH_BG.grid} />
        <div className="absolute inset-0" style={AUTH_BG.vignette} />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease }}
        className="w-full max-w-6xl lg:min-h-[680px] flex flex-col lg:flex-row items-stretch relative z-10 bg-zinc-900 border border-white/10 rounded-[2rem] lg:rounded-[3rem] overflow-hidden shadow-[0_0_100px_rgba(0,0,0,0.5)]"
      >
        {/* Painel azul com a mesma divisa diagonal brilhante do login */}
        <div
          className="hidden lg:flex flex-1 bg-blue-600 p-16 flex-col justify-between relative overflow-hidden"
          style={{ clipPath: `polygon(0 0, calc(100% - ${SLANT}px) 0, 100% 100%, 0 100%)` }}
        >
          <div aria-hidden="true" className="absolute inset-0" style={AUTH_PANEL_GRID} />
          <svg aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 z-20 h-full" style={{ width: SLANT }} viewBox={`0 0 ${SLANT} 100`} preserveAspectRatio="none">
            <line
              x1={0} y1={0} x2={SLANT} y2={100}
              stroke="#dbeafe" strokeWidth={4} vectorEffect="non-scaling-stroke"
              style={{ filter: 'drop-shadow(0 0 6px rgba(96,165,250,0.95)) drop-shadow(0 0 14px rgba(59,130,246,0.7))' }}
            />
          </svg>

          <div className="relative z-10">
            <div className="flex items-center gap-3 mb-12">
              <img src="/brand/locagora-icon.png" alt="" width={48} height={48} className="h-12 w-12 rounded-xl shadow-xl ring-1 ring-white/20" />
              <span className="font-bold text-3xl tracking-tighter text-white">LocAgora <span className="text-blue-100">Mecânica</span></span>
            </div>
            <h2 className="text-5xl font-bold text-white leading-[1.1] mb-6">
              Quase lá! <br />
              <span className="text-blue-200">Falta só liberar.</span>
            </h2>
            <p className="text-blue-50 text-lg font-medium max-w-sm leading-relaxed opacity-80">
              Sua conta já existe. Assim que um administrador aprovar, você entra direto no sistema.
            </p>
          </div>

          <AuthFeatures />

          <motion.img
            src={AUTH_CHARACTER_URL}
            alt=""
            className="absolute bottom-[-24px] right-[-8px] w-[220px] h-auto drop-shadow-[0_35px_35px_rgba(0,0,0,0.5)] pointer-events-none"
            animate={{ y: [0, -20, 0] }}
            transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
          />
        </div>

        {/* Lado direito: status da aprovação */}
        <div className="w-full lg:w-[460px] flex flex-col justify-center p-6 sm:p-12 lg:p-14">
          <div className="lg:hidden flex items-center gap-3 mb-8">
            <img src="/brand/locagora-icon.png" alt="" width={36} height={36} className="h-9 w-9 rounded-lg" />
            <span className="font-bold text-xl tracking-tight text-white">LocAgora <span className="text-green-400">Mecânica</span></span>
          </div>

          <motion.div {...rise(0)}><WaitingEmblem /></motion.div>

          {editing ? (
            <motion.div {...rise(1)}>
              <SignupRequestForm
                initial={{ workspaceId: request.workspaceId, workshopName: request.workshopName }}
                onSent={async () => { await onRefresh(); setEditing(false); }}
                onCancel={hasRequest ? () => setEditing(false) : undefined}
              />
              <button type="button" onClick={onLogout} className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-zinc-400 transition-colors hover:text-white cursor-pointer">
                <LogOut size={16} aria-hidden="true" /> Sair
              </button>
            </motion.div>
          ) : (<>
          <motion.h1 {...rise(1)} className="text-3xl sm:text-4xl font-bold tracking-tight text-white">Acesso em análise</motion.h1>
          <motion.p {...rise(2)} className="mt-3 text-sm text-zinc-400 leading-relaxed max-w-md">
            {request.workshopName
              ? <>A LocAgora está analisando o cadastro da oficina <strong className="text-zinc-200">{request.workshopName}</strong>. Depois de aprovada, você mesmo coloca a sua equipe.</>
              : <>Pedido enviado para {baseName ? <strong className="text-zinc-200">{baseName}</strong> : 'a Base escolhida'}. O administrador da Base vai liberar o seu acesso.</>}
          </motion.p>
          <motion.button {...rise(2)} type="button" onClick={() => setEditing(true)} className="mt-2 text-xs font-semibold text-blue-400 underline-offset-2 hover:underline cursor-pointer">
            Alterar pedido
          </motion.button>
          {email && (
            <motion.p {...rise(3)} className="mt-4 inline-flex w-fit items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-1.5 font-mono text-xs text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              {email}
            </motion.p>
          )}

          {/* Linha do tempo: trilho verde até a etapa atual, luz descendo até a próxima */}
          <motion.ol {...rise(4)} className="relative mt-8 space-y-5" aria-label="Andamento da aprovação">
            <span aria-hidden="true" className="absolute left-[13px] top-7 h-[calc(50%-1.75rem)] w-0.5 rounded-full bg-emerald-500/70" />
            <span aria-hidden="true" className="absolute left-[13px] top-1/2 bottom-7 w-0.5 overflow-hidden rounded-full bg-zinc-800">
            </span>
            {STEPS.map((s) => (
              <li key={s.label} className="relative flex items-start gap-4" aria-current={s.state === 'current' ? 'step' : undefined}>
                <span
                  className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 bg-zinc-900 ${
                    s.state === 'done' ? 'border-emerald-500 bg-emerald-500 text-white'
                      : s.state === 'current' ? 'border-blue-400' : 'border-zinc-700'
                  }`}
                >
                  {s.state === 'done' && <Check size={14} strokeWidth={3} aria-hidden="true" />}
                  {s.state === 'current' && (
                    <>
                      <span className="absolute inset-0 rounded-full bg-blue-400/30 motion-safe:animate-ping" aria-hidden="true" />
                      <span className="h-2.5 w-2.5 rounded-full bg-blue-400" aria-hidden="true" />
                    </>
                  )}
                </span>
                <span className="pt-0.5">
                  <span className={`block text-sm ${s.state === 'current' ? 'font-bold text-blue-300' : s.state === 'done' ? 'font-semibold text-zinc-100' : 'font-medium text-zinc-500'}`}>
                    {s.label}
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500">{s.detail}</span>
                </span>
              </li>
            ))}
          </motion.ol>

          {/* Contagem até a próxima verificação automática */}
          <motion.div {...rise(5)} className="mt-8 max-w-md" aria-live="polite">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>{checking ? 'Verificando seu acesso…' : 'Próxima verificação automática'}</span>
              {!checking && <span className="font-mono tabular-nums text-zinc-400">{secondsLeft}s</span>}
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-zinc-800">
              {checking ? (
                <motion.div
                  className="h-full w-1/3 rounded-full bg-blue-500"
                  animate={{ x: ['-100%', '300%'] }}
                  transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
                />
              ) : (
                <motion.div
                  key={nextAt}
                  className="h-full origin-left rounded-full bg-blue-600"
                  initial={{ scaleX: 1 }}
                  animate={{ scaleX: 0 }}
                  transition={{ duration: Math.max(0, nextAt - Date.now()) / 1000, ease: 'linear' }}
                />
              )}
            </div>
          </motion.div>

          <motion.div {...rise(6)} className="mt-5 flex gap-3 max-w-md">
            <button
              type="button"
              onClick={check}
              disabled={checking}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white shadow-lg transition-[background-color,transform] hover:bg-blue-700 active:scale-[0.98] disabled:opacity-70 cursor-pointer"
            >
              <RefreshCw size={16} className={checking ? 'animate-spin' : ''} aria-hidden="true" />
              {checking ? 'Verificando…' : 'Verificar agora'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/60 px-5 py-3.5 text-sm font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 cursor-pointer"
            >
              <LogOut size={16} aria-hidden="true" /> Sair
            </button>
          </motion.div>
          </>)}
        </div>
      </motion.div>

      <div className="relative z-10 flex w-full justify-center">
        <div className="flex flex-col items-center w-full max-w-3xl gap-1.5 px-4 sm:px-6 py-3 rounded-xl bg-black/50 backdrop-blur-md border border-white/10 text-center text-white/70 text-[10px] sm:text-[11px] font-semibold tracking-[0.15em] sm:tracking-[0.3em] ">
          <span className="text-white">Munago Desenvolvedora de Software</span>
          <span>&copy; 2026 • Gestão Operacional • Versão 1.0.1</span>
        </div>
      </div>
    </div>
  );
};

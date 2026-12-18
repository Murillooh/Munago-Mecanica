import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { 
  Lock, 
  Mail, 
  
  Palette, 
  X, 
  User,
  ChevronRight, 
  Loader2, 
  AlertCircle,
  ShieldCheck,
  ArrowLeft,
  Eye,
  EyeOff
} from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';
import { AUTH_BG, AUTH_CHARACTER_URL, AUTH_PANEL_GRID } from '../components/auth/authStyles';
import { AuthFeatures } from '../components/auth/AuthFeatures';
import { useApp } from '../context/AppContext';
import {
  authErrorMessage,
  isGoogleLoginEnabled,
  loginWithGoogle,
  register,
  requestPasswordReset,
  resendRegistrationCode,
} from '../lib/auth';

// Cadastro (tela "Criar Conta"): form = dados + senha | code = código enviado ao e-mail
// form: dados | code: aguardando a confirmação do e-mail (link enviado pelo Firebase)
type SignupStep = 'form' | 'code';

const inputClass = "login-glass-field w-full bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl max-lg:rounded-2xl py-4 max-lg:py-2.5 pl-12 max-lg:pl-11 pr-5 text-zinc-900 dark:text-white max-lg:text-white placeholder:text-zinc-400 focus:ring-4 focus:ring-blue-600/15 focus:border-blue-500 outline-none transition-all text-sm font-medium";
const passwordInputClass = inputClass.replace('pr-5', 'pr-12');

const PasswordToggle: React.FC<{ visible: boolean; onToggle: () => void }> = ({ visible, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
    aria-pressed={visible}
    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-zinc-400 hover:text-blue-600 focus-visible:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40 transition-colors cursor-pointer"
  >
    {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
  </button>
);

const regInputClass = "w-full bg-zinc-50 dark:bg-zinc-800 max-lg:bg-[#181d2a] border border-zinc-200 dark:border-zinc-700 max-lg:border-white/12 rounded-xl max-lg:rounded-2xl py-2.5 pl-10 pr-4 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-600/15 dark:text-white max-lg:text-white font-medium transition-all";
const regPasswordInputClass = regInputClass.replace('pr-4', 'pr-12');
const regLabelClass = "text-[10px] font-bold uppercase tracking-wider text-zinc-400 max-lg:text-zinc-300 ml-1";
const regIconClass = "absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-blue-500";

const SocialDivider: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex items-center gap-3 py-3 lg:py-6">
    <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800 max-lg:bg-white/10 max-lg:dark:bg-white/10" aria-hidden="true" />
    <span className="text-[10px] uppercase tracking-[0.2em] text-zinc-400 font-bold shrink-0">{label}</span>
    <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800 max-lg:bg-white/10 max-lg:dark:bg-white/10" aria-hidden="true" />
  </div>
);

const GoogleButton: React.FC<{ id: string; label: string; onClick: () => void; disabled: boolean }> = ({ id, label, onClick, disabled }) => (
  <button
    id={id}
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="login-glass-btn w-full flex items-center justify-center gap-3 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white max-lg:text-white px-8 py-2.5 lg:py-3.5 rounded-2xl font-bold transition-all border border-zinc-200 dark:border-zinc-700 shadow-sm disabled:opacity-50 cursor-pointer active:scale-95"
  >
    <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.66l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
    <span className="text-sm">{label}</span>
  </button>
);

// Fundo e painel compartilhados com a tela de espera de aprovação.
const LOGIN_BG = AUTH_BG;
const PANEL_GRID = AUTH_PANEL_GRID;

const LegalNotice = () => (
  <p className="mt-2.5 lg:mt-4 text-center text-[10.5px] lg:text-[11px] leading-snug lg:leading-relaxed text-zinc-400 dark:text-zinc-400 max-lg:text-zinc-400">
    Ao continuar com o Google, você aceita os Termos de Uso e a Política de Privacidade.
  </p>
);

/** Balão branco estilo chat ao lado do personagem: alterna entre "..." digitando e "Bem-vindo ao sistema!". */
const WelcomeBubble: React.FC<{ reduceMotion: boolean | null }> = ({ reduceMotion }) => {
  const [typing, setTyping] = useState(true);

  useEffect(() => {
    if (reduceMotion) { setTyping(false); return; }
    let t: number;
    const loop = (isTyping: boolean) => {
      setTyping(isTyping);
      t = window.setTimeout(() => loop(!isTyping), isTyping ? 1700 : 4200);
    };
    loop(true);
    return () => window.clearTimeout(t);
  }, [reduceMotion]);

  return (
    <motion.div
      className="absolute right-3 sm:right-6 top-[calc(env(safe-area-inset-top)+5.75rem)] z-20 pointer-events-none select-none"
      animate={reduceMotion ? undefined : { y: [0, -4, 0] }}
      transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut', delay: 0.15 }}
    >
      <div className="relative bg-white text-zinc-900 rounded-xl px-3 py-1.5 shadow-[0_8px_20px_rgba(0,0,0,0.25)] min-w-[44px] flex items-center justify-center">
        <AnimatePresence mode="wait" initial={false}>
          {typing ? (
            <motion.div
              key="dots"
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.18 }}
              className="flex items-center gap-1 py-1"
              aria-hidden="true"
            >
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="w-1.5 h-1.5 rounded-full bg-zinc-500"
                  animate={{ y: [0, -2.5, 0], opacity: [0.45, 1, 0.45] }}
                  transition={{ duration: 0.8, repeat: Infinity, delay: i * 0.16, ease: 'easeInOut' }}
                />
              ))}
            </motion.div>
          ) : (
            <motion.div
              key="msg"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.2 }}
              className="text-center"
            >
              <p className="text-[9px] font-medium text-zinc-500 leading-tight whitespace-nowrap">Bem-vindo</p>
              <p className="text-[10px] font-extrabold text-zinc-900 leading-tight whitespace-nowrap">ao sistema!</p>
            </motion.div>
          )}
        </AnimatePresence>
        {/* Rabicho branco apontando para o personagem */}
        <svg
          aria-hidden="true"
          viewBox="0 0 12 10"
          className="absolute -bottom-[6px] left-2.5 w-3 h-2.5 text-white fill-current drop-shadow-xs"
        >
          <path d="M0 0 L12 0 L2 10 Z" />
        </svg>
      </div>
    </motion.div>
  );
};

const Login: React.FC = () => {
  const {
    loginEmail,
  } = useApp();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Cadastro de conta
  // Troca de tela: 1 = indo para o cadastro (desliza para a esquerda), -1 = voltando
  const [view, setView] = useState<'login' | 'request'>('login');
  const [direction, setDirection] = useState<1 | -1>(1);
  const [signupStep, setSignupStep] = useState<SignupStep>('form');
  const [signupError, setSignupError] = useState('');
  const [registrationLoading, setRegistrationLoading] = useState(false);
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [regForm, setRegForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: ''
  });

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignupError('');
    if (regForm.password !== regForm.confirmPassword) {
      setSignupError('As senhas não coincidem.');
      return;
    }
    setRegistrationLoading(true);
    try {
      await register(regForm.name, regForm.email, regForm.password);
      setSignupStep('code');
      toast.success(`Enviamos um link de confirmação para ${regForm.email}.`);
    } catch (error) {
      console.error('Signup error:', error);
      setSignupError(authErrorMessage(error));
    } finally {
      setRegistrationLoading(false);
    }
  };

  const handleConfirmSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignupError('');
    setRegistrationLoading(true);
    try {
      // E-mail confirmado pelo link: entra direto. O admin ainda precisa escolher a Base.
      await loginEmail(regForm.email, regForm.password);
      toast.success('Conta criada! Aguarde a liberação do administrador.');
    } catch (error) {
      console.error('Confirm signup error:', error);
      setSignupError(authErrorMessage(error));
    } finally {
      setRegistrationLoading(false);
    }
  };

  const handleResendCode = async () => {
    setSignupError('');
    try {
      await resendRegistrationCode(regForm.email, regForm.password);
      toast.success(`Enviamos um novo link para ${regForm.email}.`);
    } catch (error) {
      setSignupError(authErrorMessage(error));
    }
  };

  const reduceMotion = useReducedMotion();

  // Só transform/opacity (composição na GPU); com "reduzir movimento" fica só o fade.
  // Conteúdo interno só faz fade: o movimento principal é a troca de lado dos painéis.
  const screenVariants = {
    enter: { opacity: 0 },
    center: { opacity: 1 },
    exit: { opacity: 0 },
  };
  const screenTransition = { duration: reduceMotion ? 0.15 : 0.25, ease: [0.22, 1, 0.36, 1] as const };
  // Troca de lado animada via layout (FLIP: anima transform, sem recalcular layout a cada quadro).
  const sideSwapTransition = { duration: reduceMotion ? 0 : 0.75, ease: [0.65, 0, 0.35, 1] as const };

  // Deslize dos painéis: cada um anda (transform) até a posição do outro.
  // Larguras medidas do DOM; no celular o painel azul fica oculto e nada se move.
  const brandPanelRef = useRef<HTMLDivElement>(null);
  const formPanelRef = useRef<HTMLDivElement>(null);
  const [panelWidths, setPanelWidths] = useState({ brand: 0, form: 0 });
  useLayoutEffect(() => {
    const measure = () => setPanelWidths({
      brand: brandPanelRef.current?.offsetWidth ?? 0,
      form: formPanelRef.current?.offsetWidth ?? 0,
    });
    measure();
    const ro = new ResizeObserver(measure);
    if (brandPanelRef.current) ro.observe(brandPanelRef.current);
    if (formPanelRef.current) ro.observe(formPanelRef.current);
    return () => ro.disconnect();
  }, []);
  const swapped = view === 'request' && panelWidths.brand > 0;
  // Painel azul é um paralelogramo de formato fixo (diagonal dos dois lados): só desliza, não se deforma.
  // Ele sobra SLANT + BLEED px para fora do cartão à esquerda (lg:-ml-20, escondido pelo overflow para a borda
  // inativa e o brilho da linha nunca encostarem no canto arredondado) e avança OVERLAP px por baixo do formulário (lg:-mr-32).
  // No login a divisa é a diagonal direita; no cadastro, a esquerda.
  const SLANT = 64;
  const BLEED = 16;
  const OVERLAP = 128;
  const lg = panelWidths.brand > 0;
  const W = panelWidths.brand;
  const brandClip = lg ? `polygon(0px 0px, ${W - SLANT}px 0px, ${W}px 100%, ${SLANT}px 100%)` : undefined;
  const brandX = swapped ? panelWidths.form - OVERLAP + SLANT + BLEED : 0;
  const formX = swapped ? -(panelWidths.brand - OVERLAP - SLANT - BLEED) : 0;
  // Lado coberto pelo painel azul ganha padding extra; o cadastro usa menos padding vertical para caber na mesma altura.
  const formAnim = lg ? {
    x: formX,
    paddingLeft: swapped ? 56 : 144,
    paddingRight: swapped ? 144 : 56,
    paddingTop: swapped ? 16 : 56,
    paddingBottom: swapped ? 16 : 56,
  } : { x: 0 };

  const goTo = (next: 'login' | 'request') => {
    if (next === view) return;
    setDirection(next === 'request' ? 1 : -1);
    setLoginError('');
    setSignupError('');
    setView(next);
  };

  // Leva o foco do teclado para a tela que acabou de entrar.
  const focusCurrentView = () => {
    requestAnimationFrame(() => {
      const target = view === 'request'
        ? (signupStep === 'code' ? 'btn-reg-submit' : 'reg-name-input')
        : 'btn-toggle-auth-mode';
      document.getElementById(target)?.focus();
    });
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setIsLoggingIn(true);
    try {
      await loginEmail(email, password);
      toast.success('Login realizado com sucesso!');
    } catch (error) {
      console.error('Auth error:', error);
      setLoginError(authErrorMessage(error));
    } finally {
      setIsLoggingIn(false);
    }
  };

  // Abre o popup do Google; a sessão nova chega pelo onAuthStateChanged no AppContext.
  // No primeiro acesso o servidor cria a conta com nome e e-mail do Google (pendente de aprovação).
  const handleGoogleLogin = async (setError: (msg: string) => void) => {
    setError('');
    if (!isGoogleLoginEnabled) {
      setError('O login com Google ainda não foi configurado.');
      return;
    }
    setIsLoggingIn(true);
    try {
      await loginWithGoogle();
    } catch (error) {
      console.error('Google login error:', error);
      setError(authErrorMessage(error));
      setIsLoggingIn(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email) {
      setLoginError('Por favor, informe seu e-mail para recuperar a senha.');
      return;
    }
    setLoginError('');
    try {
      await requestPasswordReset(email);
      toast.success('Se o e-mail estiver cadastrado, você receberá um link para criar uma nova senha.');
    } catch (error) {
      setLoginError(authErrorMessage(error));
    }
  };


  return (
    <div id="login-root-container" className="min-h-[100dvh] bg-[#10131d] lg:bg-zinc-950 flex flex-col items-stretch lg:items-center justify-start lg:justify-center lg:gap-6 p-0 lg:p-6 relative overflow-x-hidden lg:overflow-hidden font-sans">
      {/* Fundo desktop: pontilhado sutil que some nas bordas, luz azul parada atrás do card,
          granulação e vinheta. Só CSS: sem imagem externa e sem animação. */}
      <div aria-hidden="true" className="hidden lg:block pointer-events-none absolute inset-0">
        <div className="absolute inset-0" style={LOGIN_BG.glow} />
        <div className="absolute inset-0" style={LOGIN_BG.grid} />
        <div className="absolute inset-0" style={LOGIN_BG.vignette} />
      </div>

      <motion.div
        id="login-card"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-lg:flex-1 lg:min-h-[680px] lg:max-w-6xl flex flex-col lg:flex-row items-stretch relative justify-start lg:justify-center gap-0 z-10 bg-[#10131d] lg:bg-white lg:dark:bg-zinc-900 lg:backdrop-blur-2xl lg:border lg:border-white/10 rounded-none lg:rounded-[3rem] overflow-hidden lg:shadow-[0_0_100px_rgba(0,0,0,0.5)]"
      >
        {/* Hero Azul Mobile/Tablet: flex-1 absorve a sobra da tela; o formulário fica compacto embaixo sem rolar */}
        <div
          id="heroCelular"
          className="lg:hidden relative flex-1 min-h-[15.5rem] overflow-hidden bg-gradient-to-br from-blue-600 to-indigo-700 pt-[calc(env(safe-area-inset-top)+1rem)] px-5 sm:px-8"
        >
          <div aria-hidden="true" className="login-pattern-cubes pointer-events-none absolute inset-0 opacity-60" />

          {/* Logo + nome da marca */}
          <div className="relative z-10 flex items-center gap-2.5">
            <img src="/brand/locagora-icon.png" alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-lg drop-shadow-[0_6px_10px_rgba(15,23,42,0.45)]" />
            <span className="text-[15px] font-black tracking-tight text-white">
              LocAgora <span className="text-blue-200">Mecânica</span>
            </span>
          </div>

          {/* Frase à esquerda */}
          {view === 'login' ? (
            <p className="relative z-10 mt-4 text-[22px] sm:text-3xl font-black leading-[1.15] text-white max-w-[54%]">
              Estoque
              <br />
              e OS
              <br />
              <span className="text-blue-200">
                da sua
                <br />
                Oficina.
              </span>
            </p>
          ) : (
            <p className="relative z-10 mt-4 text-[22px] sm:text-3xl font-black leading-[1.15] text-white max-w-[54%]">
              Cadastre
              <br />
              sua
              <br />
              <span className="text-blue-200">
                oficina
                <br />
                agora.
              </span>
            </p>
          )}

          {/* Personagem com máscara suave na base, encaixado na altura restante do hero */}
          <motion.img
            src={AUTH_CHARACTER_URL}
            alt=""
            className="login-boneco-mask pointer-events-none absolute right-[42px] sm:right-[58px] bottom-0 w-[11.5rem] sm:w-[13.5rem] max-h-[calc(100%-3.5rem)] object-contain object-right-bottom select-none z-10"
            animate={reduceMotion ? undefined : { y: [0, -5, 0] }}
            transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
          />

          {/* Balão branco animado ("..." -> "Bem-vindo ao sistema!") */}
          <WelcomeBubble reduceMotion={reduceMotion} />
        </div>

        {/* Left Side: Branding & Info (Desktop) */}
        <motion.div
          ref={brandPanelRef}
          initial={false}
          animate={{ x: brandX }}
          transition={sideSwapTransition}
          style={{ clipPath: brandClip }}
          className="hidden lg:flex flex-1 lg:-ml-20 lg:-mr-32 bg-blue-600 p-16 lg:pl-36 flex-col justify-between relative overflow-hidden z-10"
        >
          <div aria-hidden="true" className="absolute inset-0" style={PANEL_GRID} />
          {panelWidths.brand > 0 && (
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 h-full w-full" viewBox={`0 0 ${panelWidths.brand} 100`} preserveAspectRatio="none">
              {[[W - SLANT, W], [0, SLANT]].map(([x1, x2]) => (
                <line
                  key={x1}
                  x1={x1} y1={0} x2={x2} y2={100}
                  stroke="#dbeafe" strokeWidth={4} vectorEffect="non-scaling-stroke"
                  style={{ filter: 'drop-shadow(0 0 6px rgba(96,165,250,0.95)) drop-shadow(0 0 14px rgba(59,130,246,0.7))' }}
                />
              ))}
            </svg>
          )}
          
          <div className="relative z-10">
            <div className="flex items-center gap-3 mb-12">
              <img src="/brand/locagora-icon.png" alt="" width={48} height={48} className="h-12 w-12 rounded-xl shadow-xl ring-1 ring-white/20" />
              <span className="font-bold text-3xl tracking-tighter text-white">LocAgora <span className="text-blue-100">Mecânica</span></span>
            </div>
            
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={view}
                initial={{ opacity: 0, y: reduceMotion ? 0 : 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reduceMotion ? 0 : -12 }}
                transition={screenTransition}
              >
                {view === 'login' ? (
                  <>
                    <h2 className="text-5xl font-bold text-white leading-[1.1] mb-6">
                      Estoque e OS <br />
                      <span className="text-blue-200">da sua oficina.</span>
                    </h2>
                    <p className="text-blue-50 text-lg font-medium max-w-md leading-relaxed opacity-80">
                      Peças, ordens de serviço e equipe num lugar só.
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="text-5xl font-bold text-white leading-[1.1] mb-6">
                      Cadastre <br />
                      <span className="text-blue-200">sua oficina.</span>
                    </h2>
                    <p className="text-blue-50 text-lg font-medium max-w-md leading-relaxed opacity-80">
                      Crie sua conta em poucos passos. Assim que um administrador liberar, você já entra no sistema.
                    </p>
                  </>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          <AuthFeatures />

          {/* Floating Character */}
          <motion.img
            src={AUTH_CHARACTER_URL}
            alt=""
            className="absolute bottom-[-24px] right-8 w-[230px] h-auto drop-shadow-[0_35px_35px_rgba(0,0,0,0.5)] pointer-events-none"
            animate={{ y: [0, -20, 0], x: swapped ? 8 : 0 }}
            transition={{ y: { duration: 4, repeat: Infinity, ease: "easeInOut" }, x: sideSwapTransition }}
          />
        </motion.div>

        {/* Right Side: troca animada entre login e solicitação de acesso */}
        <motion.div
          id="login-sheet"
          ref={formPanelRef}
          initial={false}
          animate={formAnim}
          transition={sideSwapTransition}
          className="w-full lg:w-[532px] max-lg:flex-none max-lg:-mt-7 max-lg:relative max-lg:z-20 max-lg:rounded-t-[1.75rem] max-lg:text-white px-5 pt-5 pb-[max(0.5rem,calc(env(safe-area-inset-bottom)-8px))] sm:px-8 lg:p-14 lg:pl-36 flex flex-col justify-start lg:justify-center bg-white dark:bg-zinc-900 overflow-hidden"
        >
          <AnimatePresence mode="wait" initial={false} custom={direction} onExitComplete={focusCurrentView}>
            {view === 'login' ? (
              <motion.div
                key="login"
                custom={direction}
                variants={screenVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={screenTransition}
              >
                <div className="mb-3 lg:mb-10">
                  <h1 className="text-2xl lg:text-3xl font-black text-zinc-900 dark:text-white max-lg:text-white mb-0.5 lg:mb-2 tracking-tight">
                    Acessar Painel
                  </h1>
                  <p className="text-zinc-500 dark:text-zinc-400 max-lg:text-zinc-300 font-medium text-sm">
                    Entre com suas credenciais para continuar
                  </p>
                </div>

                <form onSubmit={handleAuth} className="space-y-2.5 lg:space-y-4" aria-busy={isLoggingIn}>
                  {(
                    <>
                      <div className="space-y-1.5">
                        <label htmlFor="login-email-input" className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 max-lg:text-zinc-300 ml-1">E-mail</label>
                        <div className="relative group">
                          <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-blue-500 transition-colors" size={18} aria-hidden="true" />
                          <input
                            id="login-email-input"
                            type="email"
                            autoComplete="username"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            required
                            placeholder="exemplo@email.com"
                            aria-invalid={!!loginError}
                            aria-describedby={loginError ? 'login-error' : undefined}
                            className={inputClass}
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5 font-sans">
                        <label htmlFor="login-password-input" className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 max-lg:text-zinc-300 ml-1">Senha</label>
                        <div className="relative group">
                          <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-blue-500 transition-colors" size={18} aria-hidden="true" />
                          <input
                            id="login-password-input"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            placeholder="••••••••"
                            aria-invalid={!!loginError}
                            aria-describedby={loginError ? 'login-error' : undefined}
                            className={passwordInputClass}
                          />
                          <PasswordToggle visible={showPassword} onToggle={() => setShowPassword(v => !v)} />
                        </div>
                        <div className="flex justify-end pr-1 pt-0.5">
                          <button
                            id="btn-forgot-password"
                            type="button"
                            onClick={handleForgotPassword}
                            className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 max-lg:text-zinc-300 hover:text-blue-500 transition-colors cursor-pointer"
                          >
                            Esqueceu a senha?
                          </button>
                        </div>
                      </div>
                    </>
                  )}


                  {loginError && (
                    <motion.div
                      id="login-error"
                      role="alert"
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-900/30 p-4 rounded-xl flex items-center gap-3 text-red-600 dark:text-red-400 text-xs font-bold"
                    >
                      <AlertCircle size={16} aria-hidden="true" />
                      <p>{loginError}</p>
                    </motion.div>
                  )}

                  <button
                    id="btn-login-submit"
                    type="submit"
                    disabled={isLoggingIn}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white px-8 py-3 lg:py-4 rounded-2xl font-black uppercase tracking-widest transition-all transform active:scale-95 shadow-[0_6px_12px_-6px_rgba(59,130,246,0.6)] lg:shadow-xl flex items-center justify-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed text-sm mt-3 lg:mt-6 cursor-pointer"
                  >
                    {isLoggingIn ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                        <span className="sr-only">Aguarde...</span>
                      </>
                    ) : (
                      <>
                        <span>Entrar no Sistema</span>
                        <ChevronRight size={18} aria-hidden="true" />
                      </>
                    )}
                  </button>
                </form>

                {(
                  <>
                    <SocialDivider label="Ou continue com" />
                    <GoogleButton
                      id="btn-login-google"
                      label="Conta Google"
                      onClick={() => handleGoogleLogin(setLoginError)}
                      disabled={isLoggingIn}
                    />
                    <LegalNotice />
                    <div className="text-center mt-2 lg:mt-4 flex flex-col items-center gap-1.5">
                      <button
                        id="btn-toggle-auth-mode"
                        type="button"
                        onClick={() => goTo('request')}
                        className="text-xs font-medium text-zinc-500 dark:text-zinc-400 max-lg:text-zinc-300 cursor-pointer"
                      >
                        Não tem uma conta?{' '}
                        <span className="font-bold text-blue-600 dark:text-blue-400 max-lg:text-blue-400 hover:underline">
                          Solicite agora
                        </span>
                      </button>
                      <div className="flex items-center justify-center gap-2 text-[11px] text-zinc-400">
                        <a href="/termos.html" target="_blank" rel="noopener noreferrer" className="hover:text-blue-400 transition-colors">Termos de Uso</a>
                        <span aria-hidden="true">·</span>
                        <a href="/privacidade.html" target="_blank" rel="noopener noreferrer" className="hover:text-blue-400 transition-colors">Política de Privacidade</a>
                      </div>
                    </div>
                  </>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="request"
                custom={direction}
                variants={screenVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={screenTransition}
              >
                <div className="mb-5 flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => (signupStep === 'code' ? (setSignupStep('form'), setSignupError('')) : goTo('login'))}
                    aria-label={signupStep === 'code' ? 'Voltar e corrigir os dados' : 'Voltar para o login'}
                    className="mt-1 p-2 -ml-2 rounded-xl text-zinc-400 hover:text-blue-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    <ArrowLeft size={20} aria-hidden="true" />
                  </button>
                  <div>
                    <h1 className="text-2xl lg:text-3xl font-bold text-zinc-900 dark:text-white max-lg:text-white mb-1.5 lg:mb-2 tracking-tight">
                      {signupStep === 'code' ? 'Confirme seu e-mail' : 'Criar Conta'}
                    </h1>
                    <p className="text-zinc-500 dark:text-zinc-400 max-lg:text-zinc-300 font-medium text-sm">
                      {signupStep === 'code'
                        ? `Abra o e-mail que enviamos para ${regForm.email}, clique no link e volte aqui`
                        : 'Preencha seus dados ou use o Google'}
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={signupStep === 'code' ? handleConfirmSignup : handleSignup}
                  className="space-y-2"
                  aria-busy={registrationLoading}
                >
                  {signupStep === 'form' ? (
                    <>
                      {([
                        { id: 'reg-name-input', key: 'name', label: 'Nome Completo', icon: User, placeholder: 'Seu nome', type: 'text', autoComplete: 'name' },
                        { id: 'reg-email-input', key: 'email', label: 'E-mail', icon: Mail, placeholder: 'seu@email.com', type: 'email', autoComplete: 'email' },
                      ] as const).map(({ id, key, label, icon: Icon, ...input }) => (
                        <div key={id} className="space-y-1">
                          <label htmlFor={id} className={regLabelClass}>{label}</label>
                          <div className="relative group">
                            <Icon className={regIconClass} size={16} aria-hidden="true" />
                            <input
                              id={id}
                              {...input}
                              required
                              value={regForm[key]}
                              onChange={e => setRegForm({ ...regForm, [key]: e.target.value })}
                              className={regInputClass}
                            />
                          </div>
                        </div>
                      ))}

                      <div className="space-y-1">
                        <label htmlFor="reg-password-input" className={regLabelClass}>Senha</label>
                        <div className="relative group">
                          <Lock className={regIconClass} size={16} aria-hidden="true" />
                          <input
                            id="reg-password-input"
                            type={showSignupPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            required
                            minLength={8}
                            placeholder="••••••••"
                            value={regForm.password}
                            onChange={e => setRegForm({ ...regForm, password: e.target.value })}
                            aria-describedby="reg-password-hint"
                            className={regPasswordInputClass}
                          />
                          <PasswordToggle visible={showSignupPassword} onToggle={() => setShowSignupPassword(v => !v)} />
                        </div>
                        <p id="reg-password-hint" className="text-[11px] text-zinc-500 dark:text-zinc-400 ml-1">
                          Mínimo de 8 caracteres, com letras minúsculas e números.
                        </p>
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="reg-confirm-password-input" className={regLabelClass}>Confirmar Senha</label>
                        <div className="relative group">
                          <Lock className={regIconClass} size={16} aria-hidden="true" />
                          <input
                            id="reg-confirm-password-input"
                            type={showSignupPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            required
                            minLength={8}
                            placeholder="••••••••"
                            value={regForm.confirmPassword}
                            onChange={e => setRegForm({ ...regForm, confirmPassword: e.target.value })}
                            className={regPasswordInputClass}
                          />
                          <PasswordToggle visible={showSignupPassword} onToggle={() => setShowSignupPassword(v => !v)} />
                        </div>
                      </div>
                    </>
                  ) : null}

                  {signupError && (
                    <div
                      id="signup-error"
                      role="alert"
                      className="bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-900/30 p-4 rounded-xl flex items-center gap-3 text-red-600 dark:text-red-400 text-xs font-bold"
                    >
                      <AlertCircle size={16} aria-hidden="true" />
                      <p>{signupError}</p>
                    </div>
                  )}

                  <button
                    id="btn-reg-submit"
                    type="submit"
                    disabled={registrationLoading}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white py-4 rounded-xl font-bold transition-all shadow-xl flex items-center justify-center gap-3 disabled:opacity-50 mt-2 cursor-pointer active:scale-95"
                  >
                    {registrationLoading ? (
                      <>
                        <Loader2 className="animate-spin" aria-hidden="true" />
                        <span className="sr-only">Aguarde...</span>
                      </>
                    ) : signupStep === 'code' ? 'Já confirmei, entrar' : 'Criar minha Conta'}
                  </button>

                  {signupStep === 'code' && (
                    <div className="text-center">
                      <button
                        type="button"
                        onClick={handleResendCode}
                        className="text-xs font-bold text-zinc-400 hover:text-blue-600 transition-colors cursor-pointer"
                      >
                        Não recebeu? Reenviar link
                      </button>
                    </div>
                  )}
                </form>

                {signupStep === 'form' && (
                  <>
                    <SocialDivider label="Ou cadastre-se com" />
                    <GoogleButton
                      id="btn-signup-google"
                      label="Conta Google"
                      onClick={() => handleGoogleLogin(setSignupError)}
                      disabled={isLoggingIn || registrationLoading}
                    />
                    <LegalNotice />
                    <p className="mt-3 text-center text-xs text-zinc-400">
                      Já tem uma conta?{' '}
                      <button
                        type="button"
                        onClick={() => goTo('login')}
                        className="font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Faça login
                      </button>
                    </p>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </motion.div>
    </div>
  );
};

export default Login;

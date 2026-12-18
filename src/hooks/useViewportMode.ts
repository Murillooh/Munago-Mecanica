import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Detecta se o usuário está em celular (< 768px), tablet (768–1023px) ou modo compacto (< 1024px),
 * além de expor o prompt nativo de instalação do PWA (Android/Chrome) e detecção de iOS.
 */
export function useViewportMode() {
  const [isCompact, setIsCompact] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false,
  );
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false,
  );
  const [isStandalone, setIsStandalone] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true
      : false,
  );
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const isIOS = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent);

  useEffect(() => {
    const mqCompact = window.matchMedia('(max-width: 1023px)');
    const mqMobile = window.matchMedia('(max-width: 767px)');
    const mqStandalone = window.matchMedia('(display-mode: standalone)');

    const onCompact = (e: MediaQueryListEvent) => setIsCompact(e.matches);
    const onMobile = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    const onStandalone = (e: MediaQueryListEvent) => setIsStandalone(e.matches);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };

    mqCompact.addEventListener('change', onCompact);
    mqMobile.addEventListener('change', onMobile);
    mqStandalone.addEventListener('change', onStandalone);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      mqCompact.removeEventListener('change', onCompact);
      mqMobile.removeEventListener('change', onMobile);
      mqStandalone.removeEventListener('change', onStandalone);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const triggerInstall = async (): Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'> => {
    if (installPrompt) {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      if (outcome === 'accepted') setInstallPrompt(null);
      return outcome;
    }
    if (isIOS && !isStandalone) return 'ios';
    return 'unavailable';
  };

  return {
    isMobile,
    isTablet: isCompact && !isMobile,
    isCompact,
    isStandalone,
    canInstall: !isStandalone && (!!installPrompt || isIOS),
    isIOS,
    triggerInstall,
  };
}

/**
 * Monitoramento nativo de Web Vitals (LCP, INP, CLS e TTFB) usando PerformanceObserver,
 * sem adicionar dependências externas ao bundle. Expõe as métricas atuais em `window.__WEB_VITALS__`.
 */
export interface WebVitalsSnapshot {
  ttfb?: number;
  lcp?: number;
  cls: number;
  inp?: number;
}

declare global {
  interface Window {
    __WEB_VITALS__?: WebVitalsSnapshot;
  }
}

export function initWebVitals() {
  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return;

  const metrics: WebVitalsSnapshot = { cls: 0 };
  window.__WEB_VITALS__ = metrics;

  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav && nav.responseStart > 0) {
      metrics.ttfb = Math.round(nav.responseStart);
    }
  } catch { /* navegador sem navigation timing */ }

  const observe = (type: string, cb: (entries: PerformanceEntryList) => void) => {
    try {
      if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
      const po = new PerformanceObserver((list) => cb(list.getEntries()));
      po.observe({ type, buffered: true } as PerformanceObserverInit);
    } catch { /* tipo não suportado neste navegador */ }
  };

  observe('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1];
    if (last) metrics.lcp = Math.round(last.startTime);
  });

  observe('layout-shift', (entries) => {
    for (const entry of entries as (PerformanceEntry & { hadRecentInput?: boolean; value?: number })[]) {
      if (!entry.hadRecentInput && typeof entry.value === 'number') {
        metrics.cls = Math.round((metrics.cls + entry.value) * 1000) / 1000;
      }
    }
  });

  observe('event', (entries) => {
    for (const entry of entries) {
      const dur = Math.round(entry.duration);
      if (dur > (metrics.inp ?? 0)) metrics.inp = dur;
    }
  });
}

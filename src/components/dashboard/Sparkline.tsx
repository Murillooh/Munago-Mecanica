import React, { useMemo } from 'react';

/** Mini tendência decorativa para cards de indicador (o número do card é a informação principal). */
/** Média móvel: dia a dia oscila demais (domingo zerado) e a linha vira serrote; a tendência é o que importa aqui. */
const smooth = (data: number[]) => {
  const w = Math.max(1, Math.round(data.length / 5));
  return data.map((_, i) => {
    const part = data.slice(Math.max(0, i - w + 1), i + 1);
    return part.reduce((a, v) => a + v, 0) / part.length;
  });
};

export const Sparkline: React.FC<{ data: number[]; color: string; id: string }> = ({ data, color, id }) => {
  const { linePath, areaPath } = useMemo(() => {
    const pts = smooth(data);
    if (pts.length === 0) return { linePath: '', areaPath: '' };
    const W = 120;
    const H = 40;
    const padY = 3;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const range = max - min || 1;
    const coords = pts.map((v, i) => {
      const x = pts.length > 1 ? (i / (pts.length - 1)) * W : W / 2;
      const y = H - padY - ((v - min) / range) * (H - padY * 2);
      return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
    });
    const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
    const area = `${line} L${W},${H} L0,${H} Z`;
    return { linePath: line, areaPath: area };
  }, [data]);

  return (
    <div className="h-10 w-full" aria-hidden="true">
      <svg viewBox="0 0 120 40" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.25} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill={`url(#${id})`} />}
        {linePath && <path d={linePath} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
};

export default Sparkline;

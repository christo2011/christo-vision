import { useEffect, useRef } from 'react';
import { AreaSeries, ColorType, createChart, type UTCTimestamp } from 'lightweight-charts';

interface Props {
  points: { t: number; time_ist: string; equity: number; drawdown_pct: number }[];
  startingCapital: number;
  height?: number;
}

export function EquityCurveChart({ points, startingCapital, height = 260 }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || points.length === 0) return;

    const endEq = points[points.length - 1].equity;
    const isUp = endEq >= startingCapital;

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: { type: ColorType.Solid, color: '#0B0E14' },
        textColor: '#8C96A6',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#161C27' },
        horzLines: { color: '#161C27' },
      },
      rightPriceScale: { borderColor: '#1E2633' },
      timeScale: { borderColor: '#1E2633', timeVisible: true },
    });

    const IST_SHIFT = 5 * 3600 + 30 * 60;
    const series = chart.addSeries(AreaSeries, {
      lineColor: isUp ? '#10B981' : '#EF4444',
      topColor: isUp ? 'rgba(16, 185, 129, 0.25)' : 'rgba(239, 68, 68, 0.25)',
      bottomColor: 'rgba(11, 14, 20, 0.0)',
      lineWidth: 2,
    });

    // Ensure strictly ascending timestamps
    const seen = new Set<number>();
    const data = points
      .map((p) => ({ time: (p.t + IST_SHIFT) as UTCTimestamp, value: p.equity }))
      .filter((p) => {
        if (seen.has(p.time)) return false;
        seen.add(p.time);
        return true;
      })
      .sort((a, b) => a.time - b.time);

    series.setData(data);
    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        chart.applyOptions({ width: Math.floor(entry.contentRect.width) });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [points, startingCapital, height]);

  if (points.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded border border-[#1E2633] bg-[#0B0E14] text-sm text-[#8C96A6]"
        style={{ height }}
      >
        Run a backtest to view the equity curve.
      </div>
    );
  }

  return <div ref={ref} className="w-full overflow-hidden rounded border border-[#1E2633]" style={{ height }} />;
}

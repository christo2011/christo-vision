import { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { AnalysisResult, CandleBar } from '../types';

interface Props {
  bars: CandleBar[];
  analysis: AnalysisResult | null;
  height?: number;
  showEma20?: boolean;
  showEma50?: boolean;
  showEma200?: boolean;
  showVwap?: boolean;
  showScenarioLines?: boolean;
  showSrLines?: boolean;
}

export function CandlestickChart({
  bars,
  analysis,
  height = 420,
  showEma20 = true,
  showEma50 = true,
  showEma200 = false,
  showVwap = false,
  showScenarioLines = true,
  showSrLines = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;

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
      crosshair: {
        vertLine: { color: '#3B82F6', width: 1, style: LineStyle.Dashed },
        horzLine: { color: '#3B82F6', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: '#1E2633',
      },
      timeScale: {
        borderColor: '#1E2633',
        timeVisible: true,
        secondsVisible: false,
      },
      localization: {
        locale: 'en-IN',
      },
    });
    chartRef.current = chart;

    // Shift timestamps to IST (+5:30) for display consistency in axis labels
    const IST_SHIFT_SEC = 5 * 3600 + 30 * 60;

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
    });

    const candleData = bars.map((b) => ({
      time: (b.t + IST_SHIFT_SEC) as UTCTimestamp,
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
    }));
    candleSeries.setData(candleData);

    const indSeries = analysis?.indicators?.series;
    if (indSeries) {
      if (showEma20 && indSeries.ema20?.length) {
        const s = chart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 1, title: 'EMA 20' });
        s.setData(indSeries.ema20.map((p) => ({ time: (p.t + IST_SHIFT_SEC) as UTCTimestamp, value: p.value })));
      }
      if (showEma50 && indSeries.ema50?.length) {
        const s = chart.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, title: 'EMA 50' });
        s.setData(indSeries.ema50.map((p) => ({ time: (p.t + IST_SHIFT_SEC) as UTCTimestamp, value: p.value })));
      }
      if (showEma200 && indSeries.ema200?.length) {
        const s = chart.addSeries(LineSeries, { color: '#A78BFA', lineWidth: 1, title: 'EMA 200' });
        s.setData(indSeries.ema200.map((p) => ({ time: (p.t + IST_SHIFT_SEC) as UTCTimestamp, value: p.value })));
      }
      if (showVwap && indSeries.vwap?.length) {
        const s = chart.addSeries(LineSeries, {
          color: '#EAB308',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          title: 'VWAP',
        });
        s.setData(indSeries.vwap.map((p) => ({ time: (p.t + IST_SHIFT_SEC) as UTCTimestamp, value: p.value })));
      }
    }

    if (showScenarioLines && analysis && analysis.direction !== 'WAIT') {
      if (analysis.entry_zone?.ref) {
        candleSeries.createPriceLine({
          price: analysis.entry_zone.ref,
          color: '#3B82F6',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'Entry',
        });
      }
      if (analysis.stop_loss) {
        candleSeries.createPriceLine({
          price: analysis.stop_loss,
          color: '#EF4444',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'SL',
        });
      }
      if (analysis.target_1) {
        candleSeries.createPriceLine({
          price: analysis.target_1,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'T1',
        });
      }
      if (analysis.target_2) {
        candleSeries.createPriceLine({
          price: analysis.target_2,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: 'T2',
        });
      }
    }

    if (showSrLines && analysis?.indicators?.support_resistance?.available) {
      for (const lv of analysis.indicators.support_resistance.supports.slice(0, 2)) {
        candleSeries.createPriceLine({
          price: lv.price,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'S',
        });
      }
      for (const lv of analysis.indicators.support_resistance.resistances.slice(0, 2)) {
        candleSeries.createPriceLine({
          price: lv.price,
          color: '#F43F5E',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'R',
        });
      }
    }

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
      chartRef.current = null;
    };
  }, [bars, analysis, height, showEma20, showEma50, showEma200, showVwap, showScenarioLines, showSrLines]);

  if (bars.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded border border-[#1E2633] bg-[#0B0E14] text-sm text-[#8C96A6]"
        style={{ height }}
      >
        No candles available for the selected data mode.
      </div>
    );
  }

  return <div ref={containerRef} className="w-full overflow-hidden rounded border border-[#1E2633]" style={{ height }} />;
}

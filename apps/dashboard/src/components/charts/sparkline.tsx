'use client';
import { LineChart, Line, ResponsiveContainer, YAxis, Tooltip } from 'recharts';

/**
 * SparklineChart - Compact mini chart for KPI cards
 */
interface SparklineProps {
  data: number[];
  color?: string;
  width?: number;
  height?: number;
}

export function SparklineChart({ 
  data, 
  color = '#22c55e', 
  width = 80, 
  height = 32 
}: SparklineProps) {
  const chartData = data.map((value, index) => ({ value, index }));
  
  // Calculate min/max for proper scaling
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  return (
    <ResponsiveContainer width={width} height={height}>
      <LineChart data={chartData}>
        <YAxis domain={[min - range * 0.1, max + range * 0.1]} hide />
        <Tooltip 
          content={false}
          formatter={(value: number) => [value.toLocaleString(), '']}
        />
        <Line
          type="monotone"
          dataKey="value"
          stroke={color}
          strokeWidth={1.5}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

/**
 * MiniTrendChart - Small trend indicator with up/down arrow
 */
interface MiniTrendProps {
  data: number[];
  positive?: boolean;
  size?: 'sm' | 'md';
}

export function MiniTrendChart({ data, positive = true, size = 'sm' }: MiniTrendProps) {
  if (!data || data.length < 2) return null;
  
  const latest = data[data.length - 1];
  const previous = data[data.length - 2];
  const isUp = latest >= previous;
  
  // Determine if overall trend is positive or negative based on `positive` prop
  const isGoodTrend = positive ? isUp : !isUp;
  const color = isGoodTrend ? '#22c55e' : '#ef4444';
  
  return (
    <div className="flex items-center gap-1">
      <SparklineChart data={data} color={color} />
      <span className={`text-xs font-medium ${isGoodTrend ? 'text-emerald-400' : 'text-red-400'}`}>
        {isUp ? '↑' : '↓'}%
      </span>
    </div>
  );
}
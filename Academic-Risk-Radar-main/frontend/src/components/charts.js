import { ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, PieChart, Pie, Cell } from "recharts";
import { EmptyState } from "@/components/common";

export const RISK_COLORS = { low: "#2f8a4f", moderate: "#c48a12", high: "#d0611c", critical: "#c22f3d", insufficient: "#8792a6" };
export const PALETTE = ["#1d5fd1", "#0f9b8e", "#d0611c", "#7c5cc4", "#c48a12", "#c22f3d", "#475569"];
const axis = { fontSize: 11, fill: "#64748b" };
const shortWeek = (w) => (w ? new Date(`${w}T00:00:00`).toLocaleDateString(undefined, { day: "2-digit", month: "short" }) : "");

function Wrap({ data, height, children }) {
  if (!data?.length) return <EmptyState title="Data not available" description="There is not enough data for this chart yet." />;
  return <div style={{ height }} data-testid="chart"><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></div>;
}

export function TrendChart({ data, lines, xKey = "week", height = 260, yDomain }) {
  return (
    <Wrap data={data} height={height}>
      <LineChart data={data} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e9f0" />
        <XAxis dataKey={xKey} tick={axis} tickFormatter={xKey === "week" ? shortWeek : undefined} />
        <YAxis tick={axis} domain={yDomain} />
        <Tooltip labelFormatter={xKey === "week" ? (w) => `Week of ${shortWeek(w)}` : undefined} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {lines.map((l, i) => <Line key={l.key} type="monotone" dataKey={l.key} name={l.label} stroke={l.color || PALETTE[i]} strokeWidth={2} dot={false} connectNulls />)}
      </LineChart>
    </Wrap>
  );
}

export function BarsChart({ data, bars, xKey, height = 260, stacked, layout }) {
  const vertical = layout === "vertical";
  return (
    <Wrap data={data} height={height}>
      <BarChart data={data} layout={layout} margin={{ top: 5, right: 10, left: vertical ? 10 : -15, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e9f0" />
        {vertical ? <><XAxis type="number" tick={axis} /><YAxis type="category" dataKey={xKey} tick={axis} width={110} /></> :
          <><XAxis dataKey={xKey} tick={axis} tickFormatter={xKey === "week" ? shortWeek : undefined} /><YAxis tick={axis} allowDecimals={false} /></>}
        <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={{ fill: "#f1f5f9" }} />
        {bars.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
        {bars.map((b, i) => <Bar key={b.key} dataKey={b.key} name={b.label} fill={b.color || PALETTE[i]} stackId={stacked ? "a" : undefined} radius={stacked ? 0 : [4, 4, 0, 0]} maxBarSize={42} />)}
      </BarChart>
    </Wrap>
  );
}

export function DonutChart({ data, nameKey, valueKey = "count", colors, height = 240 }) {
  const has = data?.some((d) => d[valueKey] > 0);
  return (
    <Wrap data={has ? data : []} height={height}>
      <PieChart>
        <Pie data={data} dataKey={valueKey} nameKey={nameKey} innerRadius="55%" outerRadius="80%" paddingAngle={2}>
          {data.map((d, i) => <Cell key={i} fill={colors?.[d[nameKey]] || PALETTE[i % PALETTE.length]} />)}
        </Pie>
        <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
      </PieChart>
    </Wrap>
  );
}

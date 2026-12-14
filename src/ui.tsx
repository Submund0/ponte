// Peças visuais da Ponte: marca, ícones, a placa do valor, gráficos e a linha do tempo do pagamento.
import type { ReactNode } from "react";
import { brl, tr } from "./lib";

/** Marca: um arco de ponte sobre a água, com o tabuleiro em amarelo-placa. */
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#2338b8" />
      <path d="M7 27c3.5-9 9-13.5 13-13.5S29.5 18 33 27" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M13 21v6M20 18v9M27 21v6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M5 27.5h30" stroke="#ffd23a" strokeWidth="3.4" strokeLinecap="round" />
    </svg>
  );
}

const paths: Record<string, ReactNode> = {
  home: <path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />,
  charge: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 18v3" /></>,
  sales: <><path d="M5 20V10M10 20V4M15 20v-7M20 20V8" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  share: <><path d="M12 3v12M7 8l5-5 5 5" /><path d="M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6" /></>,
  open: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  download: <><path d="M12 4v11M7 10l5 5 5-5" /><path d="M5 19h14" /></>,
  back: <path d="M15 5l-7 7 7 7" />,
  wallet: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M16 12.5h2M3 9h15a2 2 0 0 0-2-3H5" /></>,
  pay: <><path d="M21 3 3 10.5l7.5 3L14 21z" /><path d="m10.5 13.5 4-4" /></>,
};
export function Icon({ name }: { name: keyof typeof paths | string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

/** O valor em reais, pintado numa placa amarela, como letreiro de comércio. */
export function Placa({ cents, sub, loja, compact, empty }: { cents: number; sub?: ReactNode; loja?: string; compact?: boolean; empty?: boolean }) {
  const txt = brl(cents).replace(/^R\$\s?/, "");
  return (
    <div className={"placa" + (compact ? " compact" : "") + (empty ? " empty" : "")} aria-live="polite">
      {loja && <span className="loja">{loja}</span>}
      <span className="valor"><span className="rs">R$</span>{txt}</span>
      {sub && <span className="sub">{sub}</span>}
    </div>
  );
}

/** Linha simples de preço (SVG), com área preenchida e o último ponto marcado. */
export function LineChart({ points, height = 120, label }: { points: [number, number][]; height?: number; label: string }) {
  if (points.length < 2) return null;
  const W = 300, H = height;
  const ys = points.map((p) => p[1]);
  const min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => H - 8 - ((v - min) / span) * (H - 20);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label} style={{ height }}>
        <path className="area" d={`${d} L${W},${H} L0,${H} Z`} />
        <line className="base" x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} />
        <path className="line" d={d} />
        <circle className="end" cx={x(points.length - 1)} cy={y(last[1])} r="4.5" />
      </svg>
    </figure>
  );
}

/** Barras dos últimos 7 dias (valor vendido por dia). */
export function Bars({ days }: { days: { label: string; cents: number; today: boolean }[] }) {
  const max = Math.max(1, ...days.map((d) => d.cents));
  return (
    <div className="bars" role="img" aria-label={tr("Vendas dos últimos 7 dias", "Sales over the last 7 days")}>
      {days.map((d, i) => (
        <div key={i}>
          {d.cents > 0 && <em>{brl(d.cents).replace(/,\d\d$/, "")}</em>}
          <i className={d.cents === 0 ? "zero" : d.today ? "today" : ""} style={{ height: `${Math.max(3, (d.cents / max) * 100)}%` }} />
          <span>{d.label}</span>
        </div>
      ))}
    </div>
  );
}

/** A sequência real de um pagamento: gerado → pago → enviando → na carteira. */
export function Steps({ stage, asset }: { stage: 1 | 2 | 3 | 4; asset: string }) {
  const items = [
    [tr("Pix gerado", "Pix created"), tr("Cotação travada por 15 minutos", "Rate locked for 15 minutes")],
    [tr("Cliente paga no banco", "Customer pays in their bank"), tr("Qualquer banco ou carteira com Pix", "Any bank or wallet with Pix")],
    [tr(`Ponte envia o ${asset}`, `Ponte sends the ${asset}`), tr("Direto para a sua carteira Solana", "Straight to your Solana wallet")],
    [tr("Na sua carteira", "In your wallet"), tr("Com recibo público na Solana", "With a public receipt on Solana")],
  ];
  return (
    <ol className="steps">
      {items.map(([t, s], i) => {
        const n = i + 1;
        const cls = n < stage || stage === 4 ? "done" : n === stage ? "now" : "wait";
        return (
          <li key={n} className={cls}>
            <span className="dot">{cls === "done" ? <Icon name="check" /> : n}</span>
            <div><b>{t}</b><span>{s}</span></div>
          </li>
        );
      })}
    </ol>
  );
}

export function Skel({ h = 20, w = "100%" }: { h?: number; w?: string | number }) {
  return <div className="skel" style={{ height: h, width: w }} />;
}

/** Atribuição pedida pelo guia da CoinGecko: texto com link, logo abaixo do dado. */
export const CG_URL = "https://www.coingecko.com/en/api?utm_source=ponte&utm_medium=referral";
export function CgCredit({ before }: { before?: ReactNode }) {
  return (
    <p className="tiny cg">
      {before}{tr("Dados fornecidos pela ", "Data provided by ")}<a href={CG_URL} target="_blank" rel="noreferrer">CoinGecko</a>.
    </p>
  );
}

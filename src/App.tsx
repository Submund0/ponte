import { useEffect, useRef, useState } from "react";
import {
  tr, useLang, setLang, brl, brlPrice, units, pct, digitsToCents, getQuote, createCharge, getStatus, simulate, getCaixa,
  explorerTx, explorerAddr, short, loadShop, saveShop, isSolanaAddress, phantomAddress,
} from "./lib";
import type { Asset, Charge, Market, Quote, Sale, Shop, Status } from "./lib";

type Tab = "cobrar" | "caixa" | "loja";

export default function App() {
  const lang = useLang();
  const [shop, setShop] = useState<Shop | null>(() => loadShop());
  const [tab, setTab] = useState<Tab>("cobrar");
  const update = (s: Shop | null) => { saveShop(s); setShop(s); if (s) setTab("cobrar"); };

  return (
    <div className="app" key={lang}>
      <header className="top">
        <div className="brand"><span className="mark" aria-hidden>⇄</span> Ponte</div>
        <button className="lang" onClick={() => setLang(lang === "pt" ? "en" : "pt")} aria-label={tr("Mudar idioma", "Change language")}>
          {lang === "pt" ? "EN" : "PT"}
        </button>
      </header>
      {!shop ? <Setup onSave={update} /> : (
        <>
          <nav className="tabs" role="tablist">
            {([["cobrar", tr("Cobrar", "Charge")], ["caixa", tr("Caixa", "Sales")], ["loja", tr("Loja", "Shop")]] as [Tab, string][]).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>
            ))}
          </nav>
          {tab === "cobrar" && <Cobrar shop={shop} onAsset={(asset) => update({ ...shop, asset })} />}
          {tab === "caixa" && <Caixa shop={shop} />}
          {tab === "loja" && <Setup shop={shop} onSave={update} />}
        </>
      )}
      <footer className="foot">
        {tr("Devnet e Pix de teste (sandbox do Asaas) · preços da ", "Devnet and test Pix (Asaas sandbox) · prices by ")}
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------- cadastro da loja
function Setup({ shop, onSave }: { shop?: Shop; onSave: (s: Shop | null) => void }) {
  const [name, setName] = useState(shop?.name ?? "");
  const [wallet, setWallet] = useState(shop?.wallet ?? "");
  const [err, setErr] = useState("");
  const valid = isSolanaAddress(wallet);
  const connect = async () => {
    setErr("");
    try {
      const a = await phantomAddress();
      if (a) setWallet(a); else setErr(tr("Phantom não encontrada neste navegador. Cole o endereço da carteira.", "Phantom not found in this browser. Paste the wallet address."));
    } catch { setErr(tr("Conexão cancelada.", "Connection cancelled.")); }
  };
  return (
    <main className="card">
      {!shop && (
        <div className="hero">
          <h1>{tr("Venda em reais. Receba em dólar digital.", "Sell in reais. Get paid in digital dollars.")}</h1>
          <p>{tr("Seu cliente paga um Pix normal, pelo banco dele. Você recebe USDC ou SOL na sua carteira Solana, em segundos.",
            "Your customer pays a regular Pix from their bank. You get USDC or SOL in your Solana wallet, in seconds.")}</p>
        </div>
      )}
      <label className="field">
        <span>{tr("Nome da loja", "Shop name")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Pizzaria do Zé", "Joe's Pizza")} maxLength={40} autoComplete="organization" />
      </label>
      <label className="field">
        <span>{tr("Carteira Solana que recebe", "Solana wallet that receives")}</span>
        <input value={wallet} onChange={(e) => setWallet(e.target.value.trim())} placeholder="7xKX…" spellCheck={false} autoCapitalize="off" autoComplete="off" inputMode="text" />
        {wallet && !valid && <small className="bad">{tr("Esse endereço não parece de uma carteira Solana.", "This doesn't look like a Solana address.")}</small>}
        {err && <small className="bad">{err}</small>}
      </label>
      <button className="ghost" onClick={connect}>{tr("Usar minha Phantom", "Use my Phantom")}</button>
      <p className="hint">{tr("A Ponte só lê o endereço. Ela nunca pede para você assinar nada.", "Ponte only reads the address. It never asks you to sign anything.")}</p>
      <button className="primary" disabled={!valid} onClick={() => onSave({ wallet, name: name.trim() || tr("Minha loja", "My shop"), asset: shop?.asset ?? "USDC" })}>
        {shop ? tr("Salvar", "Save") : tr("Começar a vender", "Start selling")}
      </button>
      {shop && <button className="link danger" onClick={() => onSave(null)}>{tr("Sair desta loja neste aparelho", "Remove this shop from this device")}</button>}
    </main>
  );
}

// ---------------------------------------------------------------- cobrar
function Cobrar({ shop, onAsset }: { shop: Shop; onAsset: (a: Asset) => void }) {
  const [digits, setDigits] = useState("");
  const cents = digitsToCents(digits);
  const asset = shop.asset;
  const [market, setMarket] = useState<Market | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [feeBps, setFeeBps] = useState(100);
  const [qErr, setQErr] = useState("");
  const [charge, setCharge] = useState<Charge | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let dead = false;
    const t = setTimeout(async () => {
      try {
        const r = await getQuote(cents, asset);
        if (dead) return;
        setMarket(r.market); setFeeBps(r.feeBps); setQuote(r.quote ?? null); setQErr("");
      } catch (e: any) { if (!dead) setQErr(e.message); }
    }, 250);
    return () => { dead = true; clearTimeout(t); };
  }, [cents, asset]);

  const press = (k: string) => {
    setErr("");
    if (k === "⌫") setDigits((d) => d.slice(0, -1));
    else if (k === "C") setDigits("");
    else setDigits((d) => (d + k).replace(/^0+/, "").slice(0, 7));
  };
  const go = async () => {
    setBusy(true); setErr("");
    try { setCharge(await createCharge(cents, asset, shop.wallet)); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  if (charge) return <ChargeView charge={charge} shop={shop} onDone={() => { setCharge(null); setDigits(""); }} />;

  const m = market?.[asset];
  const tooLow = cents > 0 && cents < 500;
  return (
    <main className="card">
      <div className="amount" aria-live="polite">
        <small>{tr("Cobrar", "Charge")}</small>
        <strong>{brl(cents)}</strong>
        <div className="get">
          {quote && cents > 0
            ? <>{tr("Você recebe", "You get")} <b>≈ {units(quote.units, asset)} {asset}</b></>
            : <span className="muted">{tr("Digite o valor", "Type the amount")}</span>}
        </div>
      </div>

      <div className="segwrap">
        <span>{tr("Receber em", "Receive in")}</span>
        <div className="seg" role="radiogroup" aria-label={tr("Receber em", "Receive in")}>
          {(["USDC", "SOL"] as Asset[]).map((a) => (
            <button key={a} role="radio" aria-checked={asset === a} className={asset === a ? "on" : ""} onClick={() => onAsset(a)}>
              {a}<small>{a === "USDC" ? tr("dólar digital", "digital dollar") : tr("varia com o mercado", "moves with the market")}</small>
            </button>
          ))}
        </div>
      </div>

      {m && (
        <div className="rates">
          <div><span>{tr("Cotação de mercado", "Market rate")}</span><b>1 {asset} = {brlPrice(m.brl)}</b></div>
          <div><span>{tr("Taxa da Ponte", "Ponte fee")}</span><b>{(feeBps / 100).toLocaleString()}%{quote && cents > 0 ? ` (${brl(quote.feeCents)})` : ""}</b></div>
          {asset === "SOL" && m.change24h !== null && (
            <p className={"warn" + (Math.abs(m.change24h) >= 3 ? " strong" : "")}>
              {tr(`O SOL variou ${pct(m.change24h)} em 24 h. Em USDC o valor não oscila.`, `SOL moved ${pct(m.change24h)} in 24 h. USDC holds its value.`)}
            </p>
          )}
          <p className="src">{tr("Fonte: CoinGecko, ao vivo", "Source: CoinGecko, live")}</p>
        </div>
      )}
      {qErr && <p className="bad">{tr("Cotação indisponível agora: ", "Rate unavailable right now: ")}{qErr}</p>}

      <div className="pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
          <button key={k} onClick={() => press(k)} aria-label={k === "⌫" ? tr("Apagar", "Delete") : k === "C" ? tr("Limpar", "Clear") : k}>{k}</button>
        ))}
      </div>
      {tooLow && <p className="hint">{tr("Valor mínimo: R$ 5,00", "Minimum: R$ 5.00")}</p>}
      {err && <p className="bad">{err}</p>}
      <button className="primary" disabled={!cents || tooLow || busy || !quote} onClick={go}>
        {busy ? tr("Gerando Pix…", "Creating Pix…") : cents ? tr(`Gerar Pix de ${brl(cents)}`, `Create Pix for ${brl(cents)}`) : tr("Gerar Pix", "Create Pix")}
      </button>
    </main>
  );
}

// ---------------------------------------------------------------- cobrança aberta
function ChargeView({ charge, shop, onDone }: { charge: Charge; shop: Shop; onDone: () => void }) {
  const [st, setSt] = useState<Status | null>(null);
  const [copied, setCopied] = useState(false);
  const [simBusy, setSimBusy] = useState(false);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  const stop = useRef(false);

  useEffect(() => {
    stop.current = false;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await getStatus(charge.chargeId);
        setSt(s); setErr("");
        if (s.status === "settled") return;
      } catch (e: any) { setErr(e.message); }
      if (!stop.current) t = setTimeout(tick, 3000);
    };
    tick();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { stop.current = true; clearTimeout(t); clearInterval(clock); };
  }, [charge.chargeId]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(charge.pix.payload); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sem clipboard */ }
  };
  const sim = async () => {
    setSimBusy(true); setErr("");
    try { setSt(await simulate(charge.chargeId)); } catch (e: any) { setErr(e.message); } finally { setSimBusy(false); }
  };

  if (st?.status === "settled") {
    return (
      <main className="card done">
        <div className="check" aria-hidden>✓</div>
        <h2>{tr("Recebido", "Received")} {brl(charge.brlCents)}</h2>
        <p className="big">{units(charge.units, charge.asset)} {charge.asset}</p>
        <p className="muted">{tr("já estão na carteira", "are already in wallet")} <a href={explorerAddr(shop.wallet)} target="_blank" rel="noreferrer">{short(shop.wallet)}</a></p>
        {st.signature && <a className="ghost" href={explorerTx(st.signature)} target="_blank" rel="noreferrer">{tr("Ver recibo na Solana", "View receipt on Solana")}</a>}
        <button className="primary" onClick={onDone}>{tr("Nova cobrança", "New charge")}</button>
      </main>
    );
  }

  const left = Math.max(0, Math.floor((charge.expiresAt - now) / 1000));
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <main className="card">
      <div className="amount small">
        <small>{shop.name}</small>
        <strong>{brl(charge.brlCents)}</strong>
        <div className="get">{tr("Você recebe", "You get")} <b>{units(charge.units, charge.asset)} {charge.asset}</b></div>
      </div>
      <figure className="qr">
        <img src={`data:image/png;base64,${charge.pix.image}`} alt={tr("QR Code do Pix", "Pix QR code")} width={240} height={240} />
        <figcaption>{tr("Peça para o cliente pagar com o app do banco", "Ask the customer to pay with their bank app")}</figcaption>
      </figure>
      <button className="ghost" onClick={copy}>{copied ? tr("Copiado!", "Copied!") : tr("Copiar Pix copia e cola", "Copy Pix code")}</button>
      <div className="wait" aria-live="polite">
        <span className="dot" aria-hidden /> {tr("Aguardando o Pix…", "Waiting for Pix…")}
        <span className="muted">{left > 0 ? tr(`cotação travada por ${mmss}`, `rate locked for ${mmss}`) : tr("cotação expirada", "rate expired")}</span>
      </div>
      {charge.sandbox && (
        <div className="sandbox">
          <p>{tr("Ambiente de teste: o Pix não move dinheiro de verdade.", "Test environment: this Pix moves no real money.")}</p>
          <button className="ghost" onClick={sim} disabled={simBusy}>{simBusy ? tr("Pagando…", "Paying…") : tr("Simular o cliente pagando", "Simulate the customer paying")}</button>
        </div>
      )}
      {st?.status === "error" && <p className="bad">{st.error}</p>}
      {err && <p className="bad">{err}</p>}
      <button className="link" onClick={onDone}>{tr("Cancelar", "Cancel")}</button>
    </main>
  );
}

// ---------------------------------------------------------------- caixa
function Caixa({ shop }: { shop: Shop }) {
  const [data, setData] = useState<{ sales: Sale[]; market: Market | null } | null>(null);
  const [err, setErr] = useState("");
  const load = async () => {
    setErr("");
    try { setData(await getCaixa(shop.wallet)); } catch (e: any) { setErr(e.message); }
  };
  useEffect(() => { load(); }, [shop.wallet]);

  if (err) return <main className="card"><p className="bad">{err}</p><button className="ghost" onClick={load}>{tr("Tentar de novo", "Try again")}</button></main>;
  if (!data) return <main className="card"><div className="skel" /><div className="skel" /><div className="skel" /></main>;
  if (!data.sales.length) return (
    <main className="card empty">
      <h2>{tr("Nenhuma venda ainda", "No sales yet")}</h2>
      <p className="muted">{tr("As vendas pagas por Pix aparecem aqui, lidas direto da Solana.", "Pix sales show up here, read straight from Solana.")}</p>
    </main>
  );

  const m = data.market;
  const totalBrl = data.sales.reduce((s, x) => s + x.brlCents, 0);
  const sum = (a: "USDC" | "SOL") => data.sales.filter((s) => s.asset === a).reduce((s, x) => s + BigInt(x.units), 0n);
  const usdc = sum("USDC"), sol = sum("SOL");
  const nowCents = m ? Math.round((Number(usdc) / 1e6) * m.USDC.brl * 100 + (Number(sol) / 1e9) * m.SOL.brl * 100) : null;
  return (
    <main className="card">
      <div className="totals">
        <div><small>{tr("Vendido no Pix", "Sold via Pix")}</small><strong>{brl(totalBrl)}</strong></div>
        <div><small>{tr("Seu saldo vale hoje", "Your crypto is worth")}</small><strong>{nowCents !== null ? brl(nowCents) : "—"}</strong></div>
      </div>
      <p className="muted center">
        {usdc > 0n && `${units(usdc, "USDC")} USDC`}{usdc > 0n && sol > 0n && " + "}{sol > 0n && `${units(sol, "SOL")} SOL`}
        {nowCents !== null && totalBrl > 0 && <> · <span className={nowCents >= totalBrl ? "good" : "bad"}>{pct(((nowCents - totalBrl) / totalBrl) * 100)}</span></>}
      </p>
      <p className="hint center">{tr("A diferença soma a taxa da Ponte e a variação de preço desde cada venda (cotação CoinGecko).", "The gap is Ponte's fee plus price moves since each sale (CoinGecko rate).")}</p>
      <ul className="sales">
        {data.sales.map((s) => (
          <li key={s.signature}>
            <div>
              <b>{brl(s.brlCents)}</b>
              <small>{s.time ? new Date(s.time * 1000).toLocaleString() : ""}</small>
            </div>
            <a href={explorerTx(s.signature)} target="_blank" rel="noreferrer">{units(s.units, s.asset)} {s.asset} ↗</a>
          </li>
        ))}
      </ul>
      <button className="ghost" onClick={load}>{tr("Atualizar", "Refresh")}</button>
    </main>
  );
}

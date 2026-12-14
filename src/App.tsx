import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  tr, useLang, setLang, brl, brlPrice, units, pct, digitsToCents, getQuote, createCharge, getStatus, simulate, getCaixa,
  getWallet, getHistory, explorerTx, explorerAddr, short, loadShop, saveShop, isSolanaAddress, phantomAddress,
  loadOpenCharge, saveOpenCharge, payLink, demoWallet, dayKey, dayLabel, timeOf, dateTime, weekday, longDate, brlNow, salesCsv,
  payoutQuote, payoutPrepare, payoutSubmit, payoutStatus, signPayment, hasPhantom, pixKeyKind, keyLabel, TEST_PIX_KEYS,
} from "./lib";
import type { Asset, Charge, Market, Quote, Sale, Shop, Status, History, Balance, Payout, PayoutStatus, PayoutQuote } from "./lib";
import { Logo, Icon, Placa, LineChart, Bars, Steps, Skel, CgCredit } from "./ui";

type Screen = "inicio" | "cobrar" | "vendas" | "pagar" | "ajustes";

// ---------------------------------------------------------------- dados compartilhados
function useMarket() {
  const [data, setData] = useState<{ market: Market; feeBps: number } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let dead = false;
    const load = async () => {
      try { const r = await getQuote(0, "USDC"); if (!dead) { setData({ market: r.market, feeBps: r.feeBps }); setErr(""); } }
      catch (e: any) { if (!dead) setErr(e.message); }
    };
    load();
    const t = setInterval(load, 30_000);
    return () => { dead = true; clearInterval(t); };
  }, []);
  return { market: data?.market ?? null, feeBps: data?.feeBps ?? 100, err };
}
type Mk = ReturnType<typeof useMarket>;

function useHistoryData() {
  const [h, setH] = useState<History | null>(null);
  useEffect(() => { getHistory().then(setH).catch(() => setH(null)); }, []);
  return h;
}

function useShopData(wallet: string, refresh: number) {
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [bal, setBal] = useState<Balance | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    setErr("");
    const [c, w] = await Promise.allSettled([getCaixa(wallet), getWallet(wallet)]);
    if (c.status === "fulfilled") setSales(c.value.sales); else setErr(c.reason?.message ?? "erro");
    if (w.status === "fulfilled") setBal(w.value);
  }, [wallet]);
  useEffect(() => { load(); }, [load, refresh]);
  return { sales, bal, err, reload: load };
}

// cada tela nova começa do topo (o botão que abriu ela costuma estar lá embaixo).
// Sem "return": no Chrome novo o scrollTo devolve uma Promise, e o React trataria ela como limpeza do efeito.
const toTop = () => { window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }); };

// ---------------------------------------------------------------- app
export default function App() {
  const lang = useLang();
  const [shop, setShop] = useState<Shop | null>(() => loadShop());
  const [open, setOpen] = useState<Charge | null>(() => loadOpenCharge());
  const [screen, setScreen] = useState<Screen>(() => (loadOpenCharge() ? "cobrar" : "inicio"));
  const [refresh, setRefresh] = useState(0);
  const mk = useMarket();
  const history = useHistoryData();
  const onPaid = useCallback(() => setRefresh((n) => n + 1), []);

  const saveShopAnd = (s: Shop | null, stay = false) => { saveShop(s); setShop(s); if (s && !stay) { setScreen("inicio"); toTop(); } };
  const openCharge = (c: Charge | null) => { saveOpenCharge(c); setOpen(c); toTop(); };
  const go = (s: Screen) => { setScreen(s); toTop(); };

  if (!shop) return <Welcome key={lang} onSave={(s) => saveShopAnd(s)} />;

  const nav: [Screen, string, string][] = [
    ["inicio", tr("Início", "Home"), "home"],
    ["vendas", tr("Vendas", "Sales"), "sales"],
    ["cobrar", tr("Cobrar", "Charge"), "charge"],
    ["pagar", tr("Pagar", "Pay"), "pay"],
    ["ajustes", tr("Ajustes", "Settings"), "settings"],
  ];
  const home = (e: React.MouseEvent) => { e.preventDefault(); go("inicio"); };

  return (
    <div className="shell" key={lang}>
      <aside className="side">
        <a className="brand" href="/" onClick={home}><Logo /><b>Ponte</b></a>
        <nav aria-label={tr("Navegação", "Navigation")}>
          {nav.map(([k, label, icon]) => (
            <button key={k} className={k === "cobrar" ? "key" : ""} aria-current={screen === k ? "page" : undefined} onClick={() => go(k)}>
              <Icon name={icon} />{k === "cobrar" ? tr("Nova cobrança", "New charge") : k === "pagar" ? tr("Pagar um Pix", "Pay a Pix") : label}
            </button>
          ))}
        </nav>
        <div className="shopcard"><b>{shop.name}</b>{short(shop.wallet)}<br />{tr("Rede de teste (devnet)", "Test network (devnet)")}</div>
      </aside>

      <main className="main">
        <div className="topbar">
          <a className="brand" href="/" onClick={home}><Logo size={30} /><b>Ponte</b></a>
          <span className="shopchip">{shop.name}</span>
        </div>
        {screen === "inicio" && <Home shop={shop} mk={mk} history={history} refresh={refresh} go={go} />}
        {screen === "cobrar" && (
          <Cobrar shop={shop} mk={mk} open={open} onOpen={openCharge} onPaid={onPaid} onAsset={(asset) => saveShopAnd({ ...shop, asset }, true)} />
        )}
        {screen === "vendas" && <Vendas shop={shop} mk={mk} refresh={refresh} go={go} />}
        {screen === "pagar" && <Pagar shop={shop} mk={mk} refresh={refresh} onDone={onPaid} go={go} />}
        {screen === "ajustes" && <Ajustes shop={shop} onSave={(s) => saveShopAnd(s, true)} />}
      </main>

      <aside className="rail" aria-label={tr("Cotação ao vivo", "Live rates")}><Rates mk={mk} history={history} /></aside>

      <nav className="bottomnav" aria-label={tr("Navegação", "Navigation")}>
        {nav.map(([k, label, icon]) => (
          <button key={k} className={k === "cobrar" ? "key" : ""} aria-current={screen === k ? "page" : undefined} onClick={() => go(k)}>
            <Icon name={icon} />{label}
          </button>
        ))}
      </nav>
    </div>
  );
}

// ---------------------------------------------------------------- cotação ao vivo (coluna da direita no computador)
function Rates({ mk, history }: { mk: Mk; history: History | null }) {
  return (
    <>
      <h2 className="h2">{tr("Cotação agora", "Rates now")}</h2>
      {(["USDC", "SOL"] as Asset[]).map((a) => {
        const m = mk.market?.[a];
        return (
          <section key={a} className="panel" style={{ gap: 6 }}>
            <div className="row">
              <b>{a === "USDC" ? tr("Dólar digital (USDC)", "Digital dollar (USDC)") : "Solana (SOL)"}</b>
              {m?.change24h != null && <span className={"small " + (m.change24h >= 0 ? "good" : "bad")}>{pct(m.change24h)}</span>}
            </div>
            <div className="stat"><b>{m ? brlPrice(m.brl) : "…"}</b><span>{tr("por unidade, agora", "per unit, now")}</span></div>
            {history?.[a] ? <LineChart points={history[a]} height={64} label={tr(`${a} em reais, 30 dias`, `${a} in reais, 30 days`)} /> : <Skel h={64} />}
          </section>
        );
      })}
      <CgCredit before={tr("Preços atualizados a cada 30 segundos; variação das últimas 24 horas; gráficos dos últimos 30 dias. ",
        "Prices refresh every 30 seconds; change over the last 24 hours; charts over the last 30 days. ")} />
      {mk.err && <p className="err">{tr("Cotação indisponível agora.", "Rates unavailable right now.")}</p>}
    </>
  );
}

// ---------------------------------------------------------------- início
function Home({ shop, mk, history, refresh, go }: { shop: Shop; mk: Mk; history: History | null; refresh: number; go: (s: Screen) => void }) {
  const { sales, bal } = useShopData(shop.wallet, refresh);
  const today = dayKey(new Date());
  const todays = (sales ?? []).filter((s) => s.time && dayKey(new Date(s.time * 1000)) === today);
  const todayCents = todays.reduce((n, s) => n + s.brlCents, 0);
  const walletCents = bal && mk.market ? (brlNow(bal.usdc, "USDC", mk.market) ?? 0) + (brlNow(bal.sol, "SOL", mk.market) ?? 0) : null;

  const usdc = history?.USDC;
  const first = usdc?.[0]?.[1], last = usdc?.[usdc.length - 1]?.[1];
  const kept = first && last ? Math.round((1000 / first) * last) : 1000;

  return (
    <>
      <header className="stack" style={{ gap: 2 }}>
        <h1 className="title">{shop.name}</h1>
        <p className="muted">{longDate(new Date())}</p>
      </header>

      <section className="panel">
        <div className="stats">
          <div className="stat">
            <b>{sales ? brl(todayCents) : "…"}</b>
            <span>{tr(`vendido hoje no Pix, em ${todays.length} ${todays.length === 1 ? "venda" : "vendas"}`, `sold today via Pix, in ${todays.length} ${todays.length === 1 ? "sale" : "sales"}`)}</span>
          </div>
          <div className="stat">
            <b>{walletCents !== null ? brl(walletCents) : "…"}</b>
            <span>
              {tr("na sua carteira: ", "in your wallet: ")}
              {bal ? `${units(bal.usdc, "USDC")} USDC${BigInt(bal.sol) > 0n ? tr(" e ", " and ") + `${units(bal.sol, "SOL")} SOL` : ""}` : "…"}
            </span>
          </div>
        </div>
        <button className="btn sign big" onClick={() => go("cobrar")}><Icon name="charge" />{tr("Nova cobrança", "New charge")}</button>
        <button className="btn ghost" onClick={() => go("pagar")}><Icon name="pay" />{tr("Pagar um Pix com USDC", "Pay a Pix with USDC")}</button>
      </section>

      <section className="panel">
        <h2 className="h3">{tr("Dólar digital contra o real, 30 dias", "Digital dollar against the real, 30 days")}</h2>
        {usdc && first && last ? (
          <>
            <div>
              <LineChart points={usdc} label={tr("Preço do USDC em reais nos últimos 30 dias", "USDC price in reais over the last 30 days")} />
              <div className="chartlabels"><span>{tr("há 30 dias: ", "30 days ago: ")}{brlPrice(first)}</span><span>{tr("hoje: ", "today: ")}{brlPrice(last)}</span></div>
            </div>
            <p className="insight">
              {last >= first
                ? tr(<>Quem guardou R$ 1.000 em USDC há 30 dias tem hoje <b>{brl(kept * 100)}</b>. Em reais, continuaria com R$ 1.000.</>,
                    <>R$ 1,000 kept in USDC 30 days ago is worth <b>{brl(kept * 100)}</b> today. Kept in reais, it would still be R$ 1,000.</>)
                : tr(<>O real se valorizou nos últimos 30 dias: R$ 1.000 guardados em USDC valem hoje <b>{brl(kept * 100)}</b>.</>,
                    <>The real gained over the last 30 days: R$ 1,000 kept in USDC is worth <b>{brl(kept * 100)}</b> today.</>)}
            </p>
            <CgCredit before={tr("Preço do USDC em reais. ", "USDC price in reais. ")} />
          </>
        ) : <Skel h={150} />}
      </section>

      <section className="panel">
        <div className="row"><h2 className="h3">{tr("Últimas vendas", "Latest sales")}</h2>
          {sales && sales.length > 0 && <button className="btn quiet" onClick={() => go("vendas")}>{tr("Ver todas", "See all")}</button>}</div>
        {!sales ? <><Skel h={44} /><Skel h={44} /></> : sales.length === 0 ? (
          <p className="muted">{tr("Ainda não tem vendas. Sua primeira cobrança aparece aqui.", "No sales yet. Your first charge shows up here.")}</p>
        ) : <SaleList sales={sales.slice(0, 4)} mk={mk} />}
      </section>
    </>
  );
}

function SaleList({ sales, mk, timeOnly }: { sales: Sale[]; mk: Mk; timeOnly?: boolean }) {
  return (
    <ul className="list">
      {sales.map((s) => {
        const d = s.time ? new Date(s.time * 1000) : null;
        const now = brlNow(s.units, s.asset, mk.market);
        return (
          <li key={s.signature}>
            <div className="what">
              <b>{brl(s.brlCents)}</b>
              <small>{d ? (timeOnly ? timeOf(d) : `${dayLabel(d)}, ${timeOf(d)}`) : tr("agora", "now")}</small>
            </div>
            <div className="what" style={{ alignItems: "flex-end" }}>
              <a href={explorerTx(s.signature)} target="_blank" rel="noreferrer" title={tr("Ver na Solana", "View on Solana")}>{units(s.units, s.asset)} {s.asset}</a>
              {now !== null && <small>{tr(`vale ${brl(now)} hoje`, `worth ${brl(now)} today`)}</small>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- cobrar
function Cobrar({ shop, mk, open, onOpen, onPaid, onAsset }: {
  shop: Shop; mk: Mk; open: Charge | null; onOpen: (c: Charge | null) => void; onPaid: () => void; onAsset: (a: Asset) => void;
}) {
  const [digits, setDigits] = useState("");
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const cents = digitsToCents(digits);
  const asset = shop.asset;
  const feeBps = mk.feeBps;
  const m = mk.market?.[asset];

  useEffect(() => {
    if (!cents) { setQuote(null); return; }
    let dead = false;
    const t = setTimeout(async () => {
      try { const r = await getQuote(cents, asset); if (!dead) setQuote(r.quote ?? null); } catch { /* o aviso de cotação aparece abaixo */ }
    }, 200);
    return () => { dead = true; clearTimeout(t); };
  }, [cents, asset]);

  const press = useCallback((k: string) => {
    setErr("");
    if (k === "⌫") setDigits((d) => d.slice(0, -1));
    else if (k === "C") setDigits("");
    else setDigits((d) => (d + k).replace(/^0+/, "").slice(0, 7));
  }, []);

  const tooLow = cents > 0 && cents < 500;
  const go = async () => {
    if (!cents || tooLow || busy || !quote) return;
    setBusy(true); setErr("");
    try { onOpen(await createCharge(cents, asset, shop.wallet, shop.name, note)); setDigits(""); setNote(""); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  // no computador, dá para digitar o valor direto no teclado
  const goRef = useRef(go); goRef.current = go;
  useEffect(() => {
    if (open) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("⌫");
      else if (e.key === "Escape") press("C");
      else if (e.key === "Enter") goRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, press]);

  if (open) return <ChargeView charge={open} shop={shop} onClose={() => onOpen(null)} onPaid={onPaid} />;

  return (
    <>
      <h1 className="title">{tr("Nova cobrança", "New charge")}</h1>
      <Placa cents={cents} empty={!cents}
        sub={quote && cents ? <>{tr("Você recebe ", "You get ")}<b>{units(quote.units, asset)} {asset}</b></> : tr("Digite o valor em reais", "Type the amount in reais")} />

      <div className="cobrar">
      <div className="stack" style={{ gap: 12 }}>
      <div className="chips" aria-label={tr("Valores rápidos", "Quick amounts")}>
        {[1000, 2500, 5000, 10000].map((c) => (
          <button key={c} onClick={() => setDigits(String(c))}>{brl(c).replace(/,00$/, "").replace(/\.00$/, "")}</button>
        ))}
      </div>

      <div className="pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
          <button key={k} onClick={() => press(k)} aria-label={k === "⌫" ? tr("Apagar", "Delete") : k === "C" ? tr("Limpar", "Clear") : k}>{k}</button>
        ))}
      </div>
      </div>

      <div className="stack" style={{ gap: 16 }}>
      <label className="field">
        <span>{tr("O que está vendendo? (opcional)", "What are you selling? (optional)")}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} placeholder={tr("Pizza calabresa grande", "Large pepperoni pizza")} />
        <small>{tr("Aparece para o cliente e no seu recibo.", "Shown to the customer and on your receipt.")}</small>
      </label>

      <div className="stack">
        <span className="h3">{tr("Receber em", "Receive in")}</span>
        <div className="choice" role="radiogroup" aria-label={tr("Receber em", "Receive in")}>
          {(["USDC", "SOL"] as Asset[]).map((a) => {
            const q = mk.market?.[a];
            return (
              <button key={a} role="radio" aria-checked={asset === a} onClick={() => onAsset(a)}>
                <b>{a}</b>
                <small>{a === "USDC" ? tr("Dólar digital. Não oscila.", "Digital dollar. Holds its value.") : tr("Varia com o mercado.", "Moves with the market.")}</small>
                <small>{q ? `${brlPrice(q.brl)}${q.change24h != null ? tr(`, ${pct(q.change24h)} em 24 h`, `, ${pct(q.change24h)} in 24 h`) : ""}` : "…"}</small>
              </button>
            );
          })}
        </div>
        {asset === "SOL" && m?.change24h != null && Math.abs(m.change24h) >= 3 && (
          <p className="notice">{tr(`O SOL mudou ${pct(m.change24h)} nas últimas 24 horas. Para um valor que não oscila, receba em USDC.`, `SOL moved ${pct(m.change24h)} in the last 24 hours. For a value that holds, receive USDC.`)}</p>
        )}
      </div>

      {cents > 0 && (
        <dl className="lines panel" style={{ gap: 0 }}>
          <div><dt>{tr("Cliente paga no Pix", "Customer pays via Pix")}</dt><span className="fill" /><dd>{brl(cents)}</dd></div>
          <div><dt>{tr(`Taxa da Ponte (${(feeBps / 100).toLocaleString()}%)`, `Ponte fee (${(feeBps / 100).toLocaleString()}%)`)}</dt><span className="fill" /><dd>− {brl(Math.round((cents * feeBps) / 10_000))}</dd></div>
          <div><dt>{tr("Cotação CoinGecko", "CoinGecko rate")}</dt><span className="fill" /><dd>{m ? `1 ${asset} = ${brlPrice(m.brl)}` : "…"}</dd></div>
          <div className="total"><dt>{tr("Você recebe", "You get")}</dt><span className="fill" /><dd>{quote ? `${units(quote.units, asset)} ${asset}` : "…"}</dd></div>
        </dl>
      )}
      {cents > 0 && <CgCredit before={tr("Cotação ao vivo. ", "Live rate. ")} />}

      {tooLow && <p className="notice">{tr("O valor mínimo é R$ 5,00.", "The minimum is R$ 5.00.")}</p>}
      {mk.err && <p className="err">{tr("Não deu para buscar a cotação agora. Tente de novo em instantes.", "Couldn't fetch the rate right now. Try again in a moment.")}</p>}
      {err && <p className="err">{err}</p>}
      <button className="btn primary big" disabled={!cents || tooLow || busy || !quote} onClick={go}>
        {busy ? tr("Gerando o Pix…", "Creating the Pix…") : cents ? tr(`Gerar Pix de ${brl(cents)}`, `Create Pix for ${brl(cents)}`) : tr("Gerar Pix", "Create Pix")}
      </button>
      </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- cobrança aberta → recibo
function ChargeView({ charge, shop, onClose, onPaid }: { charge: Charge; shop: Shop; onClose: () => void; onPaid: () => void }) {
  const [st, setSt] = useState<Status | null>(null);
  const [copied, setCopied] = useState<"" | "pix" | "link">("");
  const [sim, setSim] = useState(false);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  const paidOnce = useRef(false);

  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await getStatus(charge.chargeId);
        if (stop) return;
        setSt(s); setErr(s.status === "error" ? s.error ?? "" : "");
        if (s.status === "settled") return;
      } catch (e: any) { if (!stop) setErr(e.message); }
      if (!stop) t = setTimeout(tick, 3000);
    };
    tick();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { stop = true; clearTimeout(t); clearInterval(clock); };
  }, [charge.chargeId]);

  useEffect(() => {
    if (st?.status === "settled" && !paidOnce.current) { paidOnce.current = true; onPaid(); }
  }, [st?.status, onPaid]);

  const copy = async (what: "pix" | "link") => {
    const text = what === "pix" ? charge.pix.payload : payLink(charge.chargeId);
    try {
      if (what === "link" && navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: `${shop.name}: ${brl(charge.brlCents)}`, url: text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch { /* cancelado */ }
  };
  const simulatePay = async () => {
    setSim(true); setErr("");
    try { setSt(await simulate(charge.chargeId)); } catch (e: any) { setErr(e.message); } finally { setSim(false); }
  };

  if (st?.status === "settled") return <Receipt charge={charge} shop={shop} signature={st.signature ?? null} onNew={onClose} />;

  const left = Math.min(15 * 60, Math.max(0, Math.floor((charge.expiresAt - now) / 1000))); // o relógio do aparelho pode estar adiantado
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <>
      <div className="row">
        <h1 className="title">{tr("Cobrança aberta", "Open charge")}</h1>
        <button className="btn quiet" onClick={onClose}>{tr("Fechar", "Close")}</button>
      </div>
      <div className="charge">
        <div className="stack" style={{ gap: 16 }}>
          <Placa compact cents={charge.brlCents} loja={shop.name}
            sub={<>{charge.note ? `${charge.note}. ` : ""}{tr("Você recebe ", "You get ")}<b>{units(charge.units, charge.asset)} {charge.asset}</b></>} />
          <section className="panel">
            <Steps stage={sim ? 3 : 2} asset={charge.asset} />
            <p className="tiny">{left > 0
              ? tr(`Cotação travada por mais ${mmss}.`, `Rate locked for ${mmss} more.`)
              : tr("A cotação travada venceu. Se o cliente ainda não pagou, feche e gere uma nova cobrança.", "The locked rate expired. If the customer hasn't paid yet, close this and create a new charge.")}</p>
          </section>
        </div>
        <div className="stack" style={{ gap: 12 }}>
          <figure className="qrbox" style={{ margin: 0 }}>
            <img src={`data:image/png;base64,${charge.pix.image}`} alt={tr("QR Code do Pix", "Pix QR code")} width={260} height={260} />
            <p>{tr("O cliente abre o app do banco, escolhe Pix e lê este código.", "The customer opens their bank app, picks Pix and scans this code.")}</p>
          </figure>
          <div className="btns">
            <button className="btn ghost" onClick={() => copy("pix")}><Icon name="copy" />{copied === "pix" ? tr("Código copiado", "Code copied") : tr("Copiar código Pix", "Copy Pix code")}</button>
            <button className="btn ghost" onClick={() => copy("link")}><Icon name="share" />{copied === "link" ? tr("Link copiado", "Link copied") : tr("Enviar link de pagamento", "Send payment link")}</button>
          </div>
          {charge.sandbox && (
            <div className="sandbox">
              <p>{tr("Ambiente de teste: este Pix não move dinheiro de verdade.", "Test environment: this Pix moves no real money.")}</p>
              <button className="btn ghost" onClick={simulatePay} disabled={sim}>{sim ? tr("Pagando…", "Paying…") : tr("Simular o cliente pagando", "Simulate the customer paying")}</button>
            </div>
          )}
          {err && <p className="err">{err}</p>}
        </div>
      </div>
    </>
  );
}

function Receipt({ charge, shop, signature, onNew }: { charge: Charge; shop: Shop; signature: string | null; onNew: () => void }) {
  const fee = Math.round((charge.brlCents * charge.feeBps) / 10_000);
  const price = Number(charge.priceMicro) / 1e6;
  const [when] = useState(() => new Date());
  useEffect(() => { toTop(); }, []);
  return (
    <>
      <h1 className="title">{tr("Pagamento recebido", "Payment received")}</h1>
      <article className="receipt" aria-label={tr("Recibo", "Receipt")}>
        <div className="head"><b>{shop.name}</b><span>{dateTime(when)}</span></div>
        <dl className="lines">
          {charge.note && <div><dt>{tr("Venda", "Item")}</dt><span className="fill" /><dd>{charge.note}</dd></div>}
          <div><dt>{tr("Pago no Pix", "Paid via Pix")}</dt><span className="fill" /><dd>{brl(charge.brlCents)}</dd></div>
          <div><dt>{tr("Taxa da Ponte", "Ponte fee")}</dt><span className="fill" /><dd>− {brl(fee)}</dd></div>
          <div><dt>{tr("Cotação CoinGecko", "CoinGecko rate")}</dt><span className="fill" /><dd>1 {charge.asset} = {brlPrice(price)}</dd></div>
          <div><dt>{tr("Carteira", "Wallet")}</dt><span className="fill" /><dd><a href={explorerAddr(charge.wallet)} target="_blank" rel="noreferrer">{short(charge.wallet)}</a></dd></div>
          <div><dt>{tr("Cobrança Pix", "Pix charge")}</dt><span className="fill" /><dd>{charge.chargeId.length > 16 ? charge.chargeId.slice(0, 14) + "…" : charge.chargeId}</dd></div>
          {signature && <div><dt>{tr("Transação Solana", "Solana transaction")}</dt><span className="fill" /><dd><a href={explorerTx(signature)} target="_blank" rel="noreferrer">{short(signature)}</a></dd></div>}
        </dl>
        <div className="got"><span className="stamp" aria-hidden="true">{tr("PAGO", "PAID")}</span><b>+{units(charge.units, charge.asset)} {charge.asset}</b><span>{tr("já estão na sua carteira", "are already in your wallet")}</span></div>
      </article>
      <CgCredit before={tr("Cotação travada no momento da cobrança. ", "Rate locked when the charge was created. ")} />
      <div className="btns two">
        <button className="btn primary" onClick={onNew}>{tr("Nova cobrança", "New charge")}</button>
        {signature && <a className="btn ghost" href={explorerTx(signature)} target="_blank" rel="noreferrer"><Icon name="open" />{tr("Ver recibo na Solana", "View receipt on Solana")}</a>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- pagar um Pix com USDC (caminho de volta)
function Pagar({ shop, mk, refresh, onDone, go }: { shop: Shop; mk: Mk; refresh: number; onDone: () => void; go: (s: Screen) => void }) {
  const [digits, setDigits] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"" | "quote" | "sign" | "send">("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ r: PayoutStatus; q: PayoutQuote; token: string } | null>(null);
  const [bal, setBal] = useState<Balance | null>(null);
  const [recent, setRecent] = useState<Payout[] | null>(null);
  const cents = digitsToCents(digits);
  const kind = pixKeyKind(key);
  const m = mk.market?.USDC;
  const feeBps = mk.feeBps;
  // estimativa na tela; o valor exato vem travado do servidor (arredonda para cima, a favor de quem recebe)
  const est = m && cents ? Math.ceil(((cents / 100) / m.brl) * (1 + feeBps / 10_000) * 1e6) : 0;
  const canSign = Boolean(shop.secret) || hasPhantom();
  const short_ = bal && est ? BigInt(bal.usdc) < BigInt(est) : false;
  const tooLow = cents > 0 && cents < 500;

  useEffect(() => {
    let dead = false;
    getWallet(shop.wallet).then((b) => !dead && setBal(b)).catch(() => {});
    getCaixa(shop.wallet).then((c) => !dead && setRecent(c.payouts ?? [])).catch(() => !dead && setRecent([]));
    return () => { dead = true; };
  }, [shop.wallet, refresh, done]);

  const press = useCallback((k: string) => {
    setErr("");
    if (k === "⌫") setDigits((d) => d.slice(0, -1));
    else if (k === "C") setDigits("");
    else setDigits((d) => (d + k).replace(/^0+/, "").slice(0, 7));
  }, []);

  const pay = async () => {
    if (!cents || tooLow || !kind || busy) return;
    setErr(""); setBusy("quote");
    try {
      const q = await payoutQuote(cents, key, shop.wallet);
      setBusy("sign");
      const { message } = await payoutPrepare(q.token);
      const signature = await signPayment(shop, message);
      setBusy("send");
      let r = await payoutSubmit(q.token, message, signature);
      for (let i = 0; i < 4 && (r.status === "usdc_received" || r.status === "processing"); i++) {
        await new Promise((ok) => setTimeout(ok, 2500));
        r = await payoutStatus(q.token);
      }
      setDone({ r, q, token: q.token }); onDone(); toTop();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(""); }
  };

  if (done) return <PayoutReceipt shop={shop} r={done.r} q={done.q} onNew={() => { setDone(null); setDigits(""); setKey(""); toTop(); }} />;

  const label = busy === "quote" ? tr("Travando a cotação…", "Locking the rate…")
    : busy === "sign" ? tr("Assinando o envio de USDC…", "Signing the USDC transfer…")
    : busy === "send" ? tr("Enviando o USDC e o Pix…", "Sending the USDC and the Pix…")
    : cents ? tr(`Pagar ${brl(cents)} com USDC`, `Pay ${brl(cents)} with USDC`) : tr("Pagar com USDC", "Pay with USDC");

  return (
    <>
      <h1 className="title">{tr("Pagar um Pix", "Pay a Pix")}</h1>
      <Placa cents={cents} empty={!cents}
        sub={cents && est ? <>{tr("Você paga ", "You pay ")}<b>{units(String(est), "USDC")} USDC</b></> : tr("Quanto quem recebe vai ganhar, em reais", "How much the recipient gets, in reais")} />

      <div className="cobrar">
      <div className="stack" style={{ gap: 12 }}>
      <div className="pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
          <button key={k} onClick={() => press(k)} aria-label={k === "⌫" ? tr("Apagar", "Delete") : k === "C" ? tr("Limpar", "Clear") : k}>{k}</button>
        ))}
      </div>
      </div>

      <div className="stack" style={{ gap: 16 }}>
      <label className="field">
        <span>{tr("Chave Pix de quem recebe", "Recipient's Pix key")}</span>
        <input value={key} onChange={(e) => { setKey(e.target.value); setErr(""); }} maxLength={77} spellCheck={false} autoCapitalize="off" autoComplete="off"
          placeholder={tr("CPF, CNPJ, e-mail, celular ou chave aleatória", "CPF, CNPJ, email, mobile or random key")} />
        <small className={key && !kind ? "bad" : undefined}>
          {key ? (kind ? tr(`Chave do tipo ${keyLabel(kind)}`, `${keyLabel(kind)} key`) : tr("Essa chave não parece válida.", "This key doesn't look valid."))
            : tr("O Pix sai da Ponte, em reais, na hora.", "The Pix leaves Ponte, in reais, right away.")}
        </small>
      </label>
      <div className="notice">
        {tr("Ambiente de teste: use uma chave fictícia do Banco Central. ", "Test environment: use a fictitious Central Bank key. ")}
        <button className="btn quiet" onClick={() => { setKey(TEST_PIX_KEYS[0].key); setErr(""); }}>{tr(`Usar a chave de ${TEST_PIX_KEYS[0].name}`, `Use ${TEST_PIX_KEYS[0].name}'s key`)}</button>
      </div>

      {cents > 0 && (
        <dl className="lines panel" style={{ gap: 0 }}>
          <div><dt>{tr("Quem recebe ganha no Pix", "Recipient gets via Pix")}</dt><span className="fill" /><dd>{brl(cents)}</dd></div>
          <div><dt>{tr(`Taxa da Ponte (${(feeBps / 100).toLocaleString()}%)`, `Ponte fee (${(feeBps / 100).toLocaleString()}%)`)}</dt><span className="fill" /><dd>+ {brl(Math.round((cents * feeBps) / 10_000))}</dd></div>
          <div><dt>{tr("Cotação CoinGecko", "CoinGecko rate")}</dt><span className="fill" /><dd>{m ? `1 USDC = ${brlPrice(m.brl)}` : "…"}</dd></div>
          <div className="total"><dt>{tr("Você paga", "You pay")}</dt><span className="fill" /><dd>{est ? `${units(String(est), "USDC")} USDC` : "…"}</dd></div>
        </dl>
      )}
      {cents > 0 && <CgCredit before={tr("Cotação ao vivo; o valor exato fica travado quando você confirma. ", "Live rate; the exact amount is locked when you confirm. ")} />}

      <p className="muted small">
        {tr("Sai da sua carteira: ", "From your wallet: ")}<b>{bal ? `${units(bal.usdc, "USDC")} USDC` : "…"}</b>
        {tr(" disponíveis. A taxa da rede Solana é por conta da Ponte.", " available. Ponte pays the Solana network fee.")}
      </p>
      {!canSign && <p className="notice">{tr("Para pagar, a carteira precisa assinar o envio de USDC. Abra a Ponte num navegador com a Phantom, ou crie uma loja com a carteira de teste.",
        "To pay, the wallet has to sign the USDC transfer. Open Ponte in a browser with Phantom, or set up a shop with the test wallet.")}</p>}
      {short_ && <p className="notice">{tr("Saldo de USDC insuficiente. Receba vendas pelo Pix primeiro.", "Not enough USDC. Receive some Pix sales first.")} <button className="btn quiet" onClick={() => go("cobrar")}>{tr("Nova cobrança", "New charge")}</button></p>}
      {tooLow && <p className="notice">{tr("O valor mínimo é R$ 5,00.", "The minimum is R$ 5.00.")}</p>}
      {err && <p className="err">{err}</p>}
      <button className="btn primary big" disabled={!cents || tooLow || !kind || !canSign || short_ || Boolean(busy)} onClick={pay}>{label}</button>
      </div>
      </div>

      <section className="panel">
        <h2 className="h3">{tr("Últimos pagamentos", "Latest payments")}</h2>
        {!recent ? <Skel h={44} /> : recent.length === 0 ? (
          <p className="muted">{tr("Nenhum pagamento ainda. Pague um Pix com o USDC das suas vendas.", "No payments yet. Pay a Pix with the USDC from your sales.")}</p>
        ) : (
          <ul className="list">
            {recent.map((p) => {
              const d = p.time ? new Date(p.time * 1000) : null;
              return (
                <li key={p.ref}>
                  <div className="what"><b>{brl(p.brlCents)}</b><small>{d ? `${dayLabel(d)}, ${timeOf(d)}` : tr("agora", "now")}</small></div>
                  <div className="what" style={{ alignItems: "flex-end" }}>
                    <a href={explorerTx(p.signature)} target="_blank" rel="noreferrer">−{units(p.units, "USDC")} USDC</a>
                    <small>{payoutLabel(p.status)}</small>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

const payoutLabel = (s: Payout["status"]) => ({
  paid: tr("Pix enviado", "Pix sent"), refunded: tr("USDC devolvido", "USDC refunded"), processing: tr("Pix em processamento", "Pix processing"),
  usdc_received: tr("USDC recebido", "USDC received"), awaiting_usdc: tr("Esperando o USDC", "Waiting for USDC"), expired: tr("Expirou", "Expired"),
})[s];

function PayoutReceipt({ shop, r, q, onNew }: { shop: Shop; r: PayoutStatus; q: PayoutQuote; onNew: () => void }) {
  const [when] = useState(() => new Date());
  const fee = Math.round((r.brlCents * r.feeBps) / 10_000);
  const price = Number(r.priceMicro) / 1e6;
  const title = r.status === "paid" ? tr("Pix enviado", "Pix sent") : r.status === "refunded" ? tr("Pix recusado: USDC devolvido", "Pix refused: USDC refunded") : tr("Pix em processamento", "Pix processing");
  return (
    <>
      <h1 className="title">{title}</h1>
      <article className="receipt" aria-label={tr("Comprovante", "Receipt")}>
        <div className="head"><b>{shop.name}</b><span>{dateTime(when)}</span></div>
        <dl className="lines">
          <div><dt>{tr("Pix para", "Pix to")}</dt><span className="fill" /><dd>{r.key.length > 24 ? r.key.slice(0, 22) + "…" : r.key}</dd></div>
          <div><dt>{tr("Tipo de chave", "Key type")}</dt><span className="fill" /><dd>{keyLabel(r.keyType)}</dd></div>
          <div><dt>{tr("Valor do Pix", "Pix amount")}</dt><span className="fill" /><dd>{brl(r.brlCents)}</dd></div>
          <div><dt>{tr("Taxa da Ponte", "Ponte fee")}</dt><span className="fill" /><dd>+ {brl(fee)}</dd></div>
          <div><dt>{tr("Cotação CoinGecko", "CoinGecko rate")}</dt><span className="fill" /><dd>1 USDC = {brlPrice(price)}</dd></div>
          {r.usdcSignature && <div><dt>{tr("Envio de USDC", "USDC transfer")}</dt><span className="fill" /><dd><a href={explorerTx(r.usdcSignature)} target="_blank" rel="noreferrer">{short(r.usdcSignature)}</a></dd></div>}
          {r.transferId && <div><dt>{tr("Pix (Asaas)", "Pix (Asaas)")}</dt><span className="fill" /><dd>{r.transferId.length > 16 ? r.transferId.slice(0, 14) + "…" : r.transferId}</dd></div>}
        </dl>
        <div className="got">
          <span className={"stamp" + (r.status === "paid" ? "" : " back")} aria-hidden="true">{r.status === "paid" ? tr("PAGO", "PAID") : r.status === "refunded" ? tr("DEVOLVIDO", "REFUNDED") : tr("AGUARDE", "WAIT")}</span>
          <b>{r.status === "refunded" ? "+" : "−"}{units(r.units, "USDC")} USDC</b>
          <span>{r.status === "paid" ? tr("saíram da sua carteira e viraram um Pix em reais", "left your wallet and became a Pix in reais")
            : r.status === "refunded" ? tr(`voltaram para a sua carteira. Motivo: ${r.reason ?? "recusado"}`, `are back in your wallet. Reason: ${r.reason ?? "refused"}`)
            : (r.error ?? tr("O USDC chegou; o Pix está sendo enviado.", "The USDC arrived; the Pix is on its way."))}</span>
        </div>
      </article>
      <CgCredit before={tr("Cotação travada quando você confirmou. ", "Rate locked when you confirmed. ")} />
      <div className="btns two">
        <button className="btn primary" onClick={onNew}>{tr("Novo pagamento", "New payment")}</button>
        {r.usdcSignature && <a className="btn ghost" href={explorerTx(r.usdcSignature)} target="_blank" rel="noreferrer"><Icon name="open" />{tr("Ver na Solana", "View on Solana")}</a>}
      </div>
      {q.sandbox && <p className="muted small">{tr("Sandbox do Asaas: o Pix para uma chave fictícia do Banco Central é simulado como concluído, e o valor sai do saldo de teste da Ponte.",
        "Asaas sandbox: a Pix to a fictitious Central Bank key is simulated as completed, and the amount comes out of Ponte's test balance.")}</p>}
    </>
  );
}

// ---------------------------------------------------------------- vendas
function Vendas({ shop, mk, refresh, go }: { shop: Shop; mk: Mk; refresh: number; go: (s: Screen) => void }) {
  const { sales, err, reload } = useShopData(shop.wallet, refresh);

  const days = useMemo(() => {
    const out: { label: string; cents: number; today: boolean }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = dayKey(d);
      out.push({ label: weekday(d), today: i === 0, cents: (sales ?? []).filter((s) => s.time && dayKey(new Date(s.time * 1000)) === k).reduce((n, s) => n + s.brlCents, 0) });
    }
    return out;
  }, [sales]);

  const groups = useMemo(() => {
    const g = new Map<string, { label: string; items: Sale[] }>();
    for (const s of sales ?? []) {
      const d = s.time ? new Date(s.time * 1000) : new Date();
      const k = dayKey(d);
      if (!g.has(k)) g.set(k, { label: dayLabel(d), items: [] });
      g.get(k)!.items.push(s);
    }
    return [...g.values()];
  }, [sales]);

  const download = () => {
    const blob = new Blob([salesCsv(sales ?? [])], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ponte-vendas-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const header = (
    <div className="row"><h1 className="title">{tr("Vendas", "Sales")}</h1>
      <button className="btn quiet" onClick={reload}>{tr("Atualizar", "Refresh")}</button></div>
  );
  if (err && !sales) return (<>{header}<p className="err">{tr("Não deu para ler as vendas agora: ", "Couldn't load sales right now: ")}{err}</p><button className="btn ghost" onClick={reload}>{tr("Tentar de novo", "Try again")}</button></>);

  const total = (sales ?? []).reduce((n, s) => n + s.brlCents, 0);
  const sum = (a: Asset) => (sales ?? []).filter((s) => s.asset === a).reduce((n, s) => n + BigInt(s.units), 0n);
  const usdc = sum("USDC"), sol = sum("SOL");
  const nowCents = mk.market ? (brlNow(usdc, "USDC", mk.market) ?? 0) + (brlNow(sol, "SOL", mk.market) ?? 0) : null;

  return (
    <>
      {header}
      {!sales ? <><Skel h={120} /><Skel h={170} /></> : sales.length === 0 ? (
        <section className="panel">
          <h2 className="h3">{tr("Nenhuma venda ainda", "No sales yet")}</h2>
          <p className="muted">{tr("Cada Pix pago vira uma venda aqui, lida direto da Solana.", "Every paid Pix becomes a sale here, read straight from Solana.")}</p>
          <button className="btn sign" onClick={() => go("cobrar")}>{tr("Fazer a primeira cobrança", "Make your first charge")}</button>
        </section>
      ) : (
        <>
          <section className="panel">
            <div className="stats">
              <div className="stat"><b>{brl(total)}</b><span>{tr(`vendido no Pix, em ${sales.length} ${sales.length === 1 ? "venda" : "vendas"}`, `sold via Pix, in ${sales.length} ${sales.length === 1 ? "sale" : "sales"}`)}</span></div>
              <div className="stat"><b>{nowCents !== null ? brl(nowCents) : "…"}</b>
                <span>{tr("é quanto vale hoje o que você recebeu", "is what you received is worth today")}{nowCents !== null && total > 0 ? <> (<span className={nowCents >= total ? "good" : "bad"}>{pct(((nowCents - total) / total) * 100)}</span>)</> : null}</span></div>
            </div>
            <p className="tiny">
              {tr("Recebido: ", "Received: ")}{usdc > 0n && `${units(usdc, "USDC")} USDC`}{usdc > 0n && sol > 0n && tr(" e ", " and ")}{sol > 0n && `${units(sol, "SOL")} SOL`}.
              {" "}{tr("A diferença soma a taxa da Ponte e a variação de preço desde cada venda.", "The gap is Ponte's fee plus price moves since each sale.")}
            </p>
            <CgCredit />
          </section>
          <section className="panel">
            <h2 className="h3">{tr("Últimos 7 dias", "Last 7 days")}</h2>
            <Bars days={days} />
          </section>
          <section className="panel" style={{ gap: 4 }}>
            {groups.map((g) => (
              <div key={g.label}>
                <p className="daylabel">{g.label}</p>
                <SaleList sales={g.items} mk={mk} timeOnly />
              </div>
            ))}
          </section>
          <button className="btn ghost" onClick={download}><Icon name="download" />{tr("Baixar planilha (CSV)", "Download spreadsheet (CSV)")}</button>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- ajustes
function Ajustes({ shop, onSave }: { shop: Shop; onSave: (s: Shop | null) => void }) {
  const lang = useLang();
  const [name, setName] = useState(shop.name);
  const [wallet, setWallet] = useState(shop.wallet);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");
  const valid = isSolanaAddress(wallet);
  const save = () => {
    const same = wallet === shop.wallet;
    onSave({ ...shop, name: name.trim() || shop.name, wallet, demo: shop.demo && same, secret: same ? shop.secret : undefined });
    setSaved(true);
  };
  const connect = async () => {
    setErr("");
    try { const a = await phantomAddress(); if (a) { setWallet(a); setSaved(false); } else setErr(tr("Não encontramos a Phantom neste navegador. Cole o endereço da carteira.", "Phantom isn't in this browser. Paste the wallet address.")); }
    catch { setErr(tr("Conexão cancelada.", "Connection cancelled.")); }
  };
  return (
    <>
      <h1 className="title">{tr("Ajustes", "Settings")}</h1>
      <section className="panel">
        <h2 className="h3">{tr("Sua loja", "Your shop")}</h2>
        <label className="field"><span>{tr("Nome da loja", "Shop name")}</span>
          <input value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} maxLength={40} autoComplete="organization" /></label>
        <label className="field"><span>{tr("Carteira Solana que recebe", "Solana wallet that receives")}</span>
          <input value={wallet} onChange={(e) => { setWallet(e.target.value.trim()); setSaved(false); }} spellCheck={false} autoCapitalize="off" autoComplete="off" />
          {!valid && <small className="bad">{tr("Esse endereço não parece de uma carteira Solana.", "This doesn't look like a Solana address.")}</small>}
          {err && <small className="bad">{err}</small>}
          {shop.demo && wallet === shop.wallet && <small>{shop.secret
            ? tr("Carteira de teste deste navegador (devnet): recebe e paga com USDC de teste. A chave fica só neste aparelho. Para usar a sua, cole o endereço ou use a Phantom.",
                "This browser's test wallet (devnet): it receives and pays with test USDC. Its key stays on this device. To use yours, paste your address or use Phantom.")
            : tr("Esta é uma carteira de exemplo: recebe os USDC de teste, mas ninguém tem a chave dela. Para receber na sua, cole o endereço ou use a Phantom.",
                "This is a sample wallet: it receives the test USDC, but nobody holds its key. To receive in yours, paste your address or use Phantom.")}</small>}
        </label>
        <div className="btns two">
          <button className="btn ghost" onClick={connect}><Icon name="wallet" />{tr("Usar minha Phantom", "Use my Phantom")}</button>
          <button className="btn primary" disabled={!valid} onClick={save}>{saved ? tr("Salvo", "Saved") : tr("Salvar", "Save")}</button>
        </div>
      </section>
      <section className="panel">
        <h2 className="h3">{tr("Idioma", "Language")}</h2>
        <div className="choice" role="radiogroup" aria-label={tr("Idioma", "Language")}>
          <button role="radio" aria-checked={lang === "pt"} onClick={() => setLang("pt")}><b>Português</b><small>Brasil</small></button>
          <button role="radio" aria-checked={lang === "en"} onClick={() => setLang("en")}><b>English</b><small>{tr("Inglês", "English")}</small></button>
        </div>
      </section>
      <section className="panel">
        <h2 className="h3">{tr("Sobre este ambiente", "About this environment")}</h2>
        <p className="muted small">{tr("A Ponte está em teste: os pagamentos usam o Pix de teste do Asaas e a rede de teste da Solana (devnet). Nenhum dinheiro real circula. Cotações: CoinGecko API.",
          "Ponte is in testing: payments use Asaas' test Pix and Solana's test network (devnet). No real money moves. Rates: CoinGecko API.")}</p>
        <a className="btn ghost" href={explorerAddr(shop.wallet)} target="_blank" rel="noreferrer"><Icon name="open" />{tr("Ver minha carteira na Solana", "View my wallet on Solana")}</a>
      </section>
      <button className="btn danger" onClick={() => onSave(null)}>{tr("Remover esta loja deste aparelho", "Remove this shop from this device")}</button>
    </>
  );
}

// ---------------------------------------------------------------- boas-vindas
function Welcome({ onSave }: { onSave: (s: Shop) => void }) {
  const lang = useLang();
  const [name, setName] = useState("");
  const [wallet, setWallet] = useState("");
  const [asset, setAsset] = useState<Asset>("USDC");
  const [err, setErr] = useState("");
  const valid = isSolanaAddress(wallet);
  const connect = async () => {
    setErr("");
    try { const a = await phantomAddress(); if (a) setWallet(a); else setErr(tr("Não encontramos a Phantom neste navegador. Cole o endereço da carteira.", "Phantom isn't in this browser. Paste the wallet address.")); }
    catch { setErr(tr("Conexão cancelada.", "Connection cancelled.")); }
  };
  return (
    <div className="welcome">
      <section className="hero">
        <div className="row">
          <span className="brand"><Logo /><b>Ponte</b></span>
          <button className="btn quiet" onClick={() => setLang(lang === "pt" ? "en" : "pt")}>{lang === "pt" ? "English" : "Português"}</button>
        </div>
        <h1>{tr("Seu cliente paga no Pix. Você recebe em dólar digital.", "Your customer pays with Pix. You get paid in digital dollars.")}</h1>
        <p className="lead">{tr("A Ponte transforma cada Pix em USDC na sua carteira Solana, na hora, pela cotação da CoinGecko e com a taxa à vista.",
          "Ponte turns every Pix into USDC in your Solana wallet, instantly, at the CoinGecko rate and with the fee in plain sight.")}</p>
        <ol className="seq">
          <li><div><b>{tr("Você digita o valor em reais", "You type the amount in reais")}</b><span>{tr("A tela mostra quanto você recebe antes de cobrar.", "The screen shows what you'll get before you charge.")}</span></div></li>
          <li><div><b>{tr("O cliente paga com o app do banco", "The customer pays with their bank app")}</b><span>{tr("Um Pix comum. Ele não precisa saber nada de cripto.", "A regular Pix. No crypto knowledge needed.")}</span></div></li>
          <li><div><b>{tr("O USDC cai na sua carteira", "The USDC lands in your wallet")}</b><span>{tr("Em segundos, com recibo público na Solana.", "In seconds, with a public receipt on Solana.")}</span></div></li>
          <li><div><b>{tr("E o caminho de volta", "And the way back")}</b><span>{tr("Pague qualquer Pix com o seu USDC, como o do fornecedor. Quem recebe ganha reais.", "Pay any Pix with your USDC, like your supplier's. They get reais.")}</span></div></li>
        </ol>
      </section>
      <section className="panel">
        <h2 className="h2">{tr("Cadastre sua loja", "Set up your shop")}</h2>
        <label className="field"><span>{tr("Nome da loja", "Shop name")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Pizzaria do Zé", "Joe's Pizza")} maxLength={40} autoComplete="organization" /></label>
        <label className="field"><span>{tr("Carteira Solana que recebe", "Solana wallet that receives")}</span>
          <input value={wallet} onChange={(e) => setWallet(e.target.value.trim())} placeholder={tr("Cole o endereço da carteira", "Paste the wallet address")} spellCheck={false} autoCapitalize="off" autoComplete="off" />
          {wallet && !valid && <small className="bad">{tr("Esse endereço não parece de uma carteira Solana.", "This doesn't look like a Solana address.")}</small>}
          {err && <small className="bad">{err}</small>}
          <small>{tr("A Ponte só lê o endereço. Ela nunca pede para você assinar nada.", "Ponte only reads the address. It never asks you to sign anything.")}</small>
        </label>
        <button className="btn ghost" onClick={connect}><Icon name="wallet" />{tr("Usar minha Phantom", "Use my Phantom")}</button>
        <div className="stack">
          <span className="h3">{tr("Receber em", "Receive in")}</span>
          <div className="choice" role="radiogroup" aria-label={tr("Receber em", "Receive in")}>
            <button role="radio" aria-checked={asset === "USDC"} onClick={() => setAsset("USDC")}><b>USDC</b><small>{tr("Dólar digital. Não oscila.", "Digital dollar. Holds its value.")}</small></button>
            <button role="radio" aria-checked={asset === "SOL"} onClick={() => setAsset("SOL")}><b>SOL</b><small>{tr("Varia com o mercado.", "Moves with the market.")}</small></button>
          </div>
        </div>
        <button className="btn primary big" disabled={!valid} onClick={() => onSave({ wallet, name: name.trim() || tr("Minha loja", "My shop"), asset })}>{tr("Começar a vender", "Start selling")}</button>
        <button className="btn ghost" onClick={() => onSave({ ...demoWallet(), name: name.trim() || tr("Pizzaria do Zé", "Joe's Pizza"), asset, demo: true })}>
          {tr("Testar com uma carteira de teste", "Try it with a test wallet")}
        </button>
        <p className="notice">{tr("Ambiente de teste: Pix do sandbox do Asaas e devnet da Solana. Nenhum dinheiro real circula.", "Test environment: Asaas sandbox Pix and Solana devnet. No real money moves.")}</p>
      </section>
    </div>
  );
}

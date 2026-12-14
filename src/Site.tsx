// Site da Ponte para pessoas: o lojista que recebe Pix e quem quer pagar Pix com dólar digital.
// Fica em /site; o app continua na raiz. As imagens são telas reais do app (public/telas).
import { useEffect, useState } from "react";
import { tr, useLang, setLang, getQuote, brl, brlPrice, units } from "./lib";
import type { Quote } from "./lib";
import { Logo, CG_URL } from "./ui";
import "./site.css";

const REPO = "https://github.com/Submund0/ponte";
const MIN = 500, MAX = 100_000; // limites da cobrança na versão de teste (centavos)

export default function Site() {
  const lang = useLang();
  useEffect(() => {
    document.body.classList.add("site-body");
    return () => document.body.classList.remove("site-body");
  }, []);
  useEffect(() => {
    document.title = tr("Ponte: receba no Pix, guarde em dólar", "Ponte: get paid by Pix, keep it in dollars");
  }, [lang]);

  const app = "/" + (lang === "en" ? "?lang=en" : "");
  const tela = (n: string) => `/telas/${lang === "en" ? "en" : "pt"}-${n}.webp`;
  const testNote = tr("Versão de teste: nenhum dinheiro de verdade circula.", "Test version: no real money moves.");

  return (
    <div className="site">
      <header className="s-nav">
        <div className="s-wrap s-nav-row">
          <a className="s-brand" href={"/site" + (lang === "en" ? "?lang=en" : "")}><Logo size={34} /><b>Ponte</b></a>
          <nav className="s-links" aria-label={tr("Seções", "Sections")}>
            <a href="#como-funciona">{tr("Como funciona", "How it works")}</a>
            <a href="#quanto-custa">{tr("Quanto custa", "Pricing")}</a>
            <a href="#pagar">{tr("Pagar um Pix", "Pay a Pix")}</a>
            <a href="#duvidas">{tr("Dúvidas", "FAQ")}</a>
          </nav>
          <div className="s-nav-cta">
            <button className="s-lang" onClick={() => setLang(lang === "pt" ? "en" : "pt")} aria-label={lang === "pt" ? "Switch to English" : "Mudar para português"}>
              {lang === "pt" ? "EN" : "PT"}
            </button>
            <a className="s-btn s-btn-pen s-btn-small" href={app}>{tr("Abrir o app", "Open the app")}</a>
          </div>
        </div>
      </header>

      <main>
        <section className="s-hero">
          <div className="s-wrap s-hero-grid">
            <div>
              <h1><span>{tr("Receba no Pix.", "Get paid by Pix.")}</span> <span>{tr("Guarde em dólar.", "Keep it in dollars.")}</span></h1>
              <p className="s-lead">{tr(
                "Seu cliente paga o Pix de sempre, pelo app do banco. Em segundos, você recebe em dólar digital. E quando precisar pagar alguém, paga qualquer Pix com esse dólar.",
                "Your customer pays the usual Pix from their bank app. Seconds later, you get digital dollars. And when you need to pay someone, you pay any Pix with those dollars.")}</p>
              <div className="s-ctas">
                <a className="s-btn s-btn-pen" href={app}>{tr("Testar agora, sem cadastro", "Try it now, no sign-up")}</a>
                <a className="s-link" href="#como-funciona">{tr("Ver como funciona", "See how it works")}</a>
              </div>
              <p className="s-test">{testNote}</p>
            </div>
            <div className="s-duo">
              <Phone src={tela("cobranca")} eager alt={tr(
                "Tela do app: cobrança aberta de R$ 45,90 com o QR do Pix. A loja vai receber 8,37 USDC.",
                "App screen: an open R$ 45.90 charge with the Pix QR. The shop will get 8.37 USDC.")} />
              <Phone src={tela("recebido")} eager alt={tr(
                "Tela do app: pagamento recebido. O recibo mostra R$ 45,90 pagos no Pix, a taxa, a cotação e +8,37 USDC na carteira.",
                "App screen: payment received. The receipt shows R$ 45.90 paid by Pix, the fee, the rate and +8.37 USDC in the wallet.")} />
            </div>
          </div>
        </section>

        <section className="s-how" id="como-funciona">
          <div className="s-wrap">
            <h2>{tr("Três passos, do jeito que você já cobra.", "Three steps, the way you already charge.")}</h2>
            <ol className="s-steps">
              <li>
                <Phone src={tela("valor")} alt={tr("Tela do app: nova cobrança de R$ 45,90. A placa amarela mostra que a loja recebe 8,37 USDC.", "App screen: new R$ 45.90 charge. The yellow sign shows the shop gets 8.37 USDC.")} />
                <h3><span className="s-num" aria-hidden="true">1</span>{tr("Você digita o valor.", "You type the amount.")}</h3>
                <p>{tr("O app mostra na hora quanto você vai receber em dólar.", "The app shows right away how many dollars you'll get.")}</p>
              </li>
              <li>
                <Phone src={tela("cliente")} alt={tr("Tela do cliente: Pizzaria do Zé, R$ 45,90, com o QR do Pix e o botão de copiar o código.", "Customer's screen: Joe's Pizza, R$ 45.90, with the Pix QR and a button to copy the code.")} />
                <h3><span className="s-num" aria-hidden="true">2</span>{tr("O cliente paga no app do banco.", "The customer pays in their bank app.")}</h3>
                <p>{tr("Ele lê o QR ou abre o link que você mandou. Não precisa ter cripto nem baixar nada.", "They scan the QR or open the link you sent. No crypto, no downloads.")}</p>
              </li>
              <li>
                <Phone src={tela("recebido")} alt={tr("Tela do app: pagamento recebido, com o carimbo PAGO e +8,37 USDC na carteira.", "App screen: payment received, with the PAID stamp and +8.37 USDC in the wallet.")} />
                <h3><span className="s-num" aria-hidden="true">3</span>{tr("O dólar cai na sua carteira.", "The dollars land in your wallet.")}</h3>
                <p>{tr("Com um recibo que mostra o valor, a taxa e a cotação.", "With a receipt that shows the amount, the fee and the rate.")}</p>
              </li>
            </ol>
          </div>
        </section>

        <section className="s-price" id="quanto-custa">
          <div className="s-wrap s-price-grid">
            <div className="s-price-text">
              <h2>{tr("Você sabe quanto recebe antes de cobrar.", "Know what you get before you charge.")}</h2>
              <p className="s-body">{tr("A Ponte cobra 1% em cada venda e em cada pagamento. A taxa e a cotação aparecem antes de você confirmar. Sem mensalidade e sem taxa escondida.",
                "Ponte charges 1% on each sale and each payment. The fee and the rate show up before you confirm. No monthly fee, no hidden fees.")}</p>
            </div>
            <Calculator />
          </div>
        </section>

        <section className="s-back" id="pagar">
          <div className="s-wrap s-back-grid">
            <div>
              <h2>{tr("Precisa de reais? Pague qualquer Pix com o seu dólar.", "Need reais? Pay any Pix with your dollars.")}</h2>
              <p className="s-body">{tr(
                "Fornecedor, funcionário, aluguel ou a sua própria conta no banco: digite a chave Pix e o valor. Quem recebe ganha reais na hora.",
                "A supplier, an employee, rent or your own bank account: type the Pix key and the amount. The recipient gets reais right away.")}</p>
              <ul className="s-ticks">
                <li>{tr("Você vê quanto vai sair antes de confirmar.", "You see what leaves your wallet before you confirm.")}</li>
                <li>{tr("Só o 1% da Ponte, mais nada.", "Just Ponte's 1%, nothing else.")}</li>
                <li>{tr("Se o Pix for recusado, o dólar volta sozinho para a sua carteira.", "If the Pix is refused, the dollars go back to your wallet on their own.")}</li>
              </ul>
              <a className="s-btn s-btn-pen" href={app}>{tr("Testar o caminho de volta", "Try the way back")}</a>
            </div>
            <div className="s-duo s-duo-back">
              <Phone src={tela("pagar")} alt={tr("Tela do app: pagar um Pix de R$ 20,00. A placa mostra que saem 3,72 USDC.", "App screen: pay a R$ 20.00 Pix. The sign shows 3.72 USDC will leave the wallet.")} />
              <Phone src={tela("enviado")} alt={tr("Tela do app: Pix enviado, com o carimbo PAGO e −3,72 USDC que viraram um Pix em reais.", "App screen: Pix sent, with the PAID stamp and −3.72 USDC that became a Pix in reais.")} />
            </div>
          </div>
        </section>

        <section className="s-who" id="para-quem">
          <div className="s-wrap">
            <h2>{tr("Para quem vende e para quem guarda em dólar.", "For people who sell and people who save in dollars.")}</h2>
            <div className="s-who-grid">
              <article>
                <h3>{tr("Tem um comércio", "You run a shop")}</h3>
                <p>{tr("Cobre no balcão com o QR e guarde o caixa em dólar. Sem trocar de banco e sem maquininha nova.", "Charge at the counter with the QR and keep your till in dollars. No new bank, no new card machine.")}</p>
              </article>
              <article>
                <h3>{tr("Vende pela internet", "You sell online")}</h3>
                <p>{tr("Mande o link de pagamento pelo WhatsApp ou pelo Instagram. O cliente paga no Pix e você recebe em dólar.", "Send the payment link on WhatsApp or Instagram. The customer pays by Pix and you get dollars.")}</p>
              </article>
              <article>
                <h3>{tr("Já recebe em dólar digital", "You already earn digital dollars")}</h3>
                <p>{tr("Trabalha para clientes de fora e recebe em USDC? Pague aluguel, fornecedores e a sua conta no banco pelo Pix.", "Work for clients abroad and get paid in USDC? Pay rent, suppliers and your own bank account by Pix.")}</p>
              </article>
            </div>
          </div>
        </section>

        <section className="s-faq" id="duvidas">
          <div className="s-wrap s-faq-grid">
            <h2>{tr("Dúvidas", "Questions")}</h2>
            <div className="s-faq-list">
              <Faq q={tr("Preciso entender de cripto?", "Do I need to understand crypto?")}
                a={tr("Não. Você digita o valor em reais e mostra o QR. O app faz a conversão e mostra tudo em reais e em dólar.", "No. You type the amount in reais and show the QR. The app converts it and shows everything in reais and dollars.")} />
              <Faq q={tr("Meu cliente precisa ter cripto?", "Does my customer need crypto?")}
                a={tr("Não. Para ele é um Pix normal, pago no app do banco de sempre.", "No. For them it's a normal Pix, paid from their usual bank app.")} />
              <Faq q={tr("O que é dólar digital?", "What are digital dollars?")}
                a={tr("É o USDC, uma moeda digital feita para valer sempre 1 dólar americano. Ele fica numa carteira digital que só você controla, na rede Solana.", "USDC, a digital currency designed to always be worth 1 US dollar. It sits in a digital wallet only you control, on the Solana network.")} />
              <Faq q={tr("E quando eu precisar dos reais?", "What if I need reais?")}
                a={tr("Pague um Pix para a sua própria chave. O valor cai na sua conta do banco na hora, com o mesmo 1% de taxa.", "Pay a Pix to your own key. The money lands in your bank account right away, with the same 1% fee.")} />
              <Faq q={tr("Preciso de uma carteira?", "Do I need a wallet?")}
                a={tr("Para testar, não: o app cria uma carteira de teste em um toque. Se você já usa a Phantom, pode conectar a sua.", "Not to try it: the app creates a test wallet in one tap. If you already use Phantom, you can connect yours.")} />
              <Faq q={tr("Como sei que deu certo?", "How do I know it worked?")}
                a={tr("Cada venda e cada pagamento geram um recibo no app e um registro público na Solana, que qualquer pessoa pode conferir.", "Every sale and every payment creates a receipt in the app and a public record on Solana that anyone can check.")} />
              <Faq q={tr("Já posso usar com dinheiro de verdade?", "Can I use it with real money yet?")}
                a={tr("Ainda não. Hoje a Ponte é uma versão de teste: o Pix vem do ambiente de teste do Asaas e o dólar, da rede de testes da Solana. Para movimentar dinheiro de verdade, a Ponte vai precisar de autorização do Banco Central.",
                  "Not yet. Today Ponte is a test version: the Pix comes from Asaas's test environment and the dollars from Solana's test network. To move real money, Ponte will need authorization from Brazil's Central Bank.")} />
            </div>
          </div>
        </section>

        <section className="s-end">
          <div className="s-wrap">
            <h2>{tr("Teste em um minuto.", "Try it in a minute.")}</h2>
            <p className="s-body">{tr("Abra o app, toque em “Testar com uma carteira de teste” e faça a sua primeira cobrança.", "Open the app, tap “Try it with a test wallet” and make your first charge.")}</p>
            <div className="s-ctas">
              <a className="s-btn s-btn-pen" href={app}>{tr("Abrir o app", "Open the app")}</a>
            </div>
            <p className="s-test">{testNote}</p>
          </div>
        </section>
      </main>

      <footer className="s-foot">
        <div className="s-wrap s-foot-grid">
          <a className="s-brand" href="#top" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0 }); }}><Logo size={28} /><b>Ponte</b></a>
          <div className="s-foot-text">
            <p>{tr("Para empresas e desenvolvedores: tudo o que o app faz está disponível numa API. ", "For businesses and developers: everything the app does is available through an API. ")}
              <a href={`${REPO}#bridge-api`} target="_blank" rel="noreferrer">{tr("Ler a documentação", "Read the docs")}</a></p>
            <p>{tr("Cotações: dados fornecidos pela ", "Rates: data provided by ")}<a href={CG_URL} target="_blank" rel="noreferrer">CoinGecko</a>
              {tr(". Pix: ambiente de teste do Asaas. Dólar digital: rede de testes da Solana.", ". Pix: Asaas test environment. Digital dollars: Solana test network.")}</p>
            <p>{tr("Protótipo feito para o hackathon Long Tail, da CoinGecko API com a Superteam.", "Prototype built for the Long Tail hackathon by CoinGecko API and Superteam.")}</p>
          </div>
          <nav className="s-foot-links" aria-label={tr("Links", "Links")}>
            <a href={app}>App</a>
            <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function Phone({ src, alt, eager }: { src: string; alt: string; eager?: boolean }) {
  return (
    <div className="s-phone">
      <img src={src} alt={alt} width={390} height={844} loading={eager ? "eager" : "lazy"} decoding="async" />
    </div>
  );
}

function Faq({ q, a }: { q: string; a: string }) {
  return (
    <details className="s-q">
      <summary>{q}</summary>
      <p>{a}</p>
    </details>
  );
}

/** A placa amarela do app, editável: quanto a loja recebe numa venda, com a cotação de agora. */
function Calculator() {
  const lang = useLang();
  const [cents, setCents] = useState(10_000);
  const [res, setRes] = useState<{ quote: Quote; feeBps: number } | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [tick, setTick] = useState(0);
  const tooLow = cents < MIN, tooHigh = cents > MAX;

  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (tooLow || tooHigh) return;
    let dead = false;
    const t = setTimeout(() => {
      getQuote(cents, "USDC")
        .then((r) => { if (dead) return; if (r.quote) { setRes({ quote: r.quote, feeBps: r.feeBps }); setState("ok"); } else setState("error"); })
        .catch(() => { if (!dead) setState("error"); });
    }, 300);
    return () => { dead = true; clearTimeout(t); };
  }, [cents, tooLow, tooHigh, tick]);

  const locale = lang === "en" ? "en-US" : "pt-BR";
  const shown = (cents / 100).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const q = res && res.quote.brlCents === cents && !tooLow && !tooHigh ? res.quote : null;
  const feePct = res ? (res.feeBps / 100).toLocaleString(locale) : "1";
  const chips = [1_000, 5_000, 10_000, 50_000];

  return (
    <div className="s-calc">
      <div className="s-placa">
        <label htmlFor="s-valor">{tr("Se você vender", "If you sell")}</label>
        <div className="s-amount">
          <span className="rs" aria-hidden="true">R$</span>
          <span className="s-autosize" data-value={shown}>
            <input id="s-valor" inputMode="numeric" autoComplete="off" value={shown} size={1}
              aria-describedby="s-valor-dica"
              onChange={(e) => setCents(Math.min(99_999_999, Number(e.target.value.replace(/\D/g, "").slice(-9)) || 0))} />
          </span>
        </div>
        <p className="s-gets" aria-live="polite">
          {tooLow ? tr("O mínimo é R$ 5,00.", "The minimum is R$ 5.00.")
            : tooHigh ? tr("Na versão de teste, o máximo é R$ 1.000,00 por cobrança.", "In the test version, the maximum is R$ 1,000.00 per charge.")
            : q ? <>{tr("você recebe ", "you get ")}<b>{units(q.units, "USDC")} USDC</b></>
            : state === "error" ? tr("Não deu para buscar a cotação agora. Tente de novo em instantes.", "Couldn't fetch the rate right now. Try again in a moment.")
            : tr("Calculando…", "Calculating…")}
        </p>
      </div>
      <div className="s-chips" role="group" aria-label={tr("Valores prontos", "Quick amounts")}>
        {chips.map((c) => (
          <button key={c} aria-pressed={cents === c} onClick={() => setCents(c)}>{brl(c).replace(/[,.]00$/, "")}</button>
        ))}
      </div>
      <p id="s-valor-dica" className="s-hint">{tr("Digite qualquer valor de R$ 5 a R$ 1.000.", "Type any amount from R$ 5 to R$ 1,000.")}</p>
      <div className="s-receipt">
        <dl>
          <div><dt>{tr("Venda no Pix", "Pix sale")}</dt><span className="fill" /><dd>{brl(cents)}</dd></div>
          <div><dt>{tr(`Taxa da Ponte (${feePct}%)`, `Ponte fee (${feePct}%)`)}</dt><span className="fill" /><dd>{q ? `− ${brl(q.feeCents)}` : "…"}</dd></div>
          <div><dt>{tr("Cotação agora", "Rate now")}</dt><span className="fill" /><dd>{q ? `1 USDC = ${brlPrice(Number(q.priceMicro) / 1e6)}` : "…"}</dd></div>
          <div className="total"><dt>{tr("Você recebe", "You get")}</dt><span className="fill" /><dd>{q ? `${units(q.units, "USDC")} USDC` : "…"}</dd></div>
        </dl>
      </div>
      <p className="s-hint">
        {tr("Cotação ao vivo. Dados fornecidos pela ", "Live rate. Data provided by ")}<a href={CG_URL} target="_blank" rel="noreferrer">CoinGecko</a>.
        {tr(" Quando você gera o Pix, ela fica travada por 15 minutos.", " When you create the Pix, it's locked for 15 minutes.")}
      </p>
    </div>
  );
}

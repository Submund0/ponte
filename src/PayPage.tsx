// Página do cliente: o link de pagamento que a loja manda pelo WhatsApp.
// Mostra a loja, o que foi vendido, o valor e o QR Pix; avisa quando o pagamento cai.
import { useEffect, useState } from "react";
import { tr, useLang, setLang, brl, getPay, getStatus } from "./lib";
import type { PayInfo } from "./lib";
import { Logo, Icon, Placa, Skel } from "./ui";

export default function PayPage({ id }: { id: string }) {
  const lang = useLang();
  const [info, setInfo] = useState<PayInfo | null>(null);
  const [paid, setPaid] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getPay(id).then((p) => { setInfo(p); if (p.status === "paid") setPaid(true); }).catch((e) => setErr(e.message));
  }, [id]);

  // enquanto estiver aberto, confere o pagamento (e já libera o envio para a loja quando o Pix cai)
  useEffect(() => {
    if (!info || info.status !== "pending" || paid) return;
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try { const s = await getStatus(id); if (!stop && s.status === "settled") { setPaid(true); return; } } catch { /* tenta de novo */ }
      if (!stop) t = setTimeout(tick, 4000);
    };
    t = setTimeout(tick, 2000);
    return () => { stop = true; clearTimeout(t); };
  }, [info, paid, id]);

  const copy = async () => {
    if (!info?.pix) return;
    try { await navigator.clipboard.writeText(info.pix.payload); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* sem área de transferência */ }
  };

  return (
    <div className="paypage" key={lang}>
      <div className="row">
        <span className="brand"><Logo size={30} /><b>Ponte</b></span>
        <button className="btn quiet" onClick={() => setLang(lang === "pt" ? "en" : "pt")}>{lang === "pt" ? "English" : "Português"}</button>
      </div>

      {err && <p className="err">{tr("Não encontramos esta cobrança. Confira o link com quem te enviou.", "We couldn't find this charge. Check the link with whoever sent it.")}</p>}
      {!info && !err && <><Skel h={140} /><Skel h={300} /></>}

      {info && (
        <>
          <Placa cents={info.brlCents} loja={info.shop || tr("Pagamento", "Payment")} sub={info.note || undefined} />
          {paid ? (
            <section className="panel" style={{ alignItems: "center", textAlign: "center" }}>
              <span className="steps"><span className="dot" style={{ width: 56, height: 56, background: "var(--ok)", borderColor: "var(--ok)", color: "#fff" }}><Icon name="check" /></span></span>
              <h1 className="h2">{tr("Pagamento confirmado", "Payment confirmed")}</h1>
              <p className="muted">{tr(`Seu Pix de ${brl(info.brlCents)} chegou para ${info.shop || "a loja"}. Pode fechar esta página.`, `Your ${brl(info.brlCents)} Pix reached ${info.shop || "the shop"}. You can close this page.`)}</p>
            </section>
          ) : info.status === "closed" ? (
            <section className="panel"><p className="muted">{tr("Esta cobrança não está mais aberta. Peça um novo link para a loja.", "This charge is no longer open. Ask the shop for a new link.")}</p></section>
          ) : (
            <>
              <figure className="qrbox" style={{ margin: 0 }}>
                {info.pix && <img src={`data:image/png;base64,${info.pix.image}`} alt={tr("QR Code do Pix", "Pix QR code")} width={260} height={260} />}
                <p>{tr("Abra o app do seu banco, escolha Pix e leia o código. Ou copie o código e use o Pix copia e cola.", "Open your bank app, choose Pix and scan the code. Or copy the code and use Pix copy-and-paste.")}</p>
              </figure>
              <button className="btn primary big" onClick={copy}><Icon name="copy" />{copied ? tr("Código copiado", "Code copied") : tr("Copiar código Pix", "Copy Pix code")}</button>
              <p className="live" style={{ justifyContent: "center" }}>{tr("Esperando o seu Pix", "Waiting for your Pix")}</p>
              {info.sandbox && <p className="notice">{tr("Ambiente de teste: este Pix não move dinheiro de verdade.", "Test environment: this Pix moves no real money.")}</p>}
            </>
          )}
        </>
      )}
      <p className="foot">{tr("Pagamento processado pela Ponte. A loja recebe em dólar digital na Solana.", "Payment processed by Ponte. The shop gets paid in digital dollars on Solana.")}</p>
    </div>
  );
}

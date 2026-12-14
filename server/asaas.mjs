// Cliente mínimo da API do Asaas (Pix). A chave fica só no servidor (ASAAS_API_KEY).
// Sandbox: https://api-sandbox.asaas.com/v3 · Produção: https://api.asaas.com/v3

// Pix pago de verdade. "RECEIVED_IN_CASH" (baixa manual) só vale no sandbox, onde é o jeito de simular o pagamento.
export const PAID = new Set(["RECEIVED", "CONFIRMED"]);
export const isPaid = (status, { acceptCash = false } = {}) => PAID.has(status) || (acceptCash && status === "RECEIVED_IN_CASH");

export function asaasBase(env = process.env) {
  return (env.ASAAS_ENV || "sandbox") === "production" ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3";
}
export const isSandbox = (env = process.env) => (env.ASAAS_ENV || "sandbox") !== "production";

/** CPF válido gerado a partir de 9 dígitos (só para o cliente de testes do sandbox). */
export function cpfFrom9(nine) {
  const d = String(nine).padStart(9, "0").slice(0, 9).split("").map(Number);
  const dv = (arr) => {
    const s = arr.reduce((acc, n, i) => acc + n * (arr.length + 1 - i), 0);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  d.push(dv(d));
  d.push(dv(d));
  return d.join("");
}

/** Data de hoje no fuso de São Paulo, no formato que o Asaas pede (AAAA-MM-DD). */
export function todaySP(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
}

export function makeAsaas(env = process.env, fetchImpl = fetch) {
  const key = env.ASAAS_API_KEY;
  const base = asaasBase(env);
  async function call(method, path, body) {
    if (!key) throw Object.assign(new Error("ASAAS_API_KEY não configurada no servidor"), { code: "config" });
    const r = await fetchImpl(base + path, {
      method,
      headers: { accept: "application/json", "content-type": "application/json", access_token: key, "user-agent": "ponte/1.0" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12_000),
    });
    const text = await r.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch { /* resposta não-JSON */ }
    if (!r.ok) {
      const msg = j?.errors?.map((e) => e.description).join("; ") || `Asaas respondeu ${r.status}`;
      throw Object.assign(new Error(msg), { status: r.status });
    }
    return j;
  }

  let customerId = env.ASAAS_CUSTOMER_ID || null;
  async function ensureCustomer() {
    if (customerId) return customerId;
    const ref = "ponte-cliente-pix";
    const found = await call("GET", `/customers?externalReference=${ref}&limit=1`);
    if (found?.data?.length) return (customerId = found.data[0].id);
    const c = await call("POST", "/customers", {
      name: "Cliente Ponte (Pix)",
      cpfCnpj: cpfFrom9("529982247"),
      externalReference: ref,
      notificationDisabled: true,
    });
    return (customerId = c.id);
  }

  /**
   * A conta precisa de uma chave Pix para emitir cobranças Pix. Se não houver nenhuma, cria uma chave
   * aleatória (a única que a API permite criar). Se já existir uma sendo ativada, só avisa.
   */
  async function ensurePixKey() {
    const list = await call("GET", "/pix/addressKeys?limit=20");
    const keys = list?.data ?? [];
    if (keys.some((k) => k.status === "ACTIVE")) return "active";
    if (keys.some((k) => !/DELETED|ERROR|REMOVED|AWAITING_DELETION/i.test(String(k.status)))) return "activating";
    await call("POST", "/pix/addressKeys", { type: "EVP" });
    return "created";
  }

  const pid = (id) => encodeURIComponent(id);
  const getPixQr = (id) => call("GET", `/payments/${pid(id)}/pixQrCode`);

  async function createPixCharge({ valueCents, description, externalReference }) {
    const customer = await ensureCustomer();
    return call("POST", "/payments", {
      customer,
      billingType: "PIX",
      value: valueCents / 100,
      dueDate: todaySP(),
      description,
      externalReference,
    });
  }

  /** Cria a cobrança e busca o QR. Sem chave Pix na conta, cria a chave e tenta de novo uma vez. */
  async function createPix(args) {
    const attempt = async () => {
      const p = await createPixCharge(args);
      try {
        return { payment: p, qr: await getPixQr(p.id) };
      } catch (e) {
        await call("DELETE", `/payments/${pid(p.id)}`).catch(() => {}); // não deixa cobrança sem QR para trás
        throw e;
      }
    };
    try {
      return await attempt();
    } catch (e) {
      if (!/chave pix/i.test(String(e?.message))) throw e;
      const k = await ensurePixKey();
      if (k !== "active") await new Promise((r) => setTimeout(r, 2500));
      try {
        return await attempt();
      } catch (e2) {
        if (/chave pix/i.test(String(e2?.message))) {
          throw Object.assign(new Error("A chave Pix da conta está sendo ativada. Tente gerar o Pix de novo em 1 minuto."), { status: 503 });
        }
        throw e2;
      }
    }
  }

  return {
    call,
    ensureCustomer,
    ensurePixKey,
    createPixCharge,
    createPix,
    getPayment: (id) => call("GET", `/payments/${pid(id)}`),
    /** Pix de saída (caminho de volta): transfere do saldo da conta Asaas para uma chave Pix. */
    transferPix: (body) => call("POST", "/transfers", body),
    getTransfer: (id) => call("GET", `/transfers/${pid(id)}`),
    getPixQr,
    /**
     * Só no sandbox: simula o cliente pagando. Tenta a confirmação de sandbox e, se ela não existir,
     * usa a baixa manual (receiveInCash), que o sandbox aceita como pagamento.
     */
    async sandboxConfirm(id, value) {
      try {
        // A confirmação de sandbox credita o saldo de teste (é o que paga o caminho de volta no sandbox).
        return { ...(await call("POST", `/sandbox/payment/${pid(id)}/confirm`)), via: "confirm" };
      } catch (e) {
        if (![400, 404, 405].includes(e?.status)) throw e;
        const r = await call("POST", `/payments/${pid(id)}/receiveInCash`, { paymentDate: todaySP(), value, notifyCustomer: false });
        return { ...r, via: "receiveInCash", confirmError: `${e.status}: ${String(e.message).slice(0, 160)}` };
      }
    },
  };
}

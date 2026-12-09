// Cliente mínimo da API do Asaas (Pix). A chave fica só no servidor (ASAAS_API_KEY).
// Sandbox: https://api-sandbox.asaas.com/v3 · Produção: https://api.asaas.com/v3

export const PAID = new Set(["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"]);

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

  return {
    call,
    ensureCustomer,
    async createPixCharge({ valueCents, description, externalReference }) {
      const customer = await ensureCustomer();
      return call("POST", "/payments", {
        customer,
        billingType: "PIX",
        value: valueCents / 100,
        dueDate: todaySP(),
        description,
        externalReference,
      });
    },
    getPayment: (id) => call("GET", `/payments/${encodeURIComponent(id)}`),
    getPixQr: (id) => call("GET", `/payments/${encodeURIComponent(id)}/pixQrCode`),
    /** Só no sandbox: simula o cliente pagando o Pix. */
    sandboxConfirm: (id) => call("POST", `/sandbox/payment/${encodeURIComponent(id)}/confirm`),
  };
}

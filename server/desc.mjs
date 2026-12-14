// A descrição da cobrança no Asaas guarda o nome da loja e o que foi vendido.
// É o que o cliente vê na página de pagamento e o que aparece no painel do Asaas.
//   "Ponte | Pizzaria do Zé | Pizza calabresa | R$ 50,00 → 9,00 USDC"

const clean = (s, max) => String(s ?? "").replace(/[|\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function composeDescription({ shop, note, summary }) {
  const parts = ["Ponte", clean(shop, 40) || "Loja"];
  const n = clean(note, 60);
  if (n) parts.push(n);
  if (summary) parts.push(clean(summary, 80));
  return parts.join(" | ");
}

export function parseDescription(desc) {
  const p = String(desc ?? "").split(" | ");
  if (p[0] !== "Ponte" || p.length < 2) return { shop: "", note: "" };
  return { shop: p[1] ?? "", note: p.length >= 4 ? p[2] : "" };
}

export const cleanShop = (s) => clean(s, 40);
export const cleanNote = (s) => clean(s, 60);

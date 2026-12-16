// Fatura → texto do eDoc. Lê os dados da fatura (texto do PDF ou OCR), encontra o contrato no mapa de Fornecimentos
// e escreve o texto da etapa «Validar Documento Financeiro». Tudo corre no browser; nada é enviado para fora.

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const NIF_CMM = "501305912"; // NIF do Município: aparece em todas as faturas como cliente

// «209,05», «1.234,56», «1 234,56», «209.05» → 209.05
function valor(s) {
  let t = String(s || "").replace(/[€\s ]/g, "");
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/\.\d{3}(\.|$)/.test(t) && !/\.\d{1,2}$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}
function dataPt(s) {
  const m = String(s).match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/) || null;
  if (m) return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}`;
  const i = String(s).match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  return i ? `${i[3].padStart(2, "0")}/${i[2].padStart(2, "0")}/${i[1]}` : "";
}

// Lê os campos da fatura a partir do texto (pdf.js ou OCR).
export function lerFatura(texto) {
  const t = String(texto || "").replace(/\r/g, "");
  const linhas = t.split(/\n/).map((l) => l.trim()).filter(Boolean);
  const f = { fornecedor: "", nif: "", numero: "", data: "", total: null, requisicao: "", texto: t.slice(0, 6000) };
  f.matriculas = [...new Set([...t.toUpperCase().matchAll(/\b([A-Z0-9]{2})-([A-Z0-9]{2})-([A-Z0-9]{2})\b/g)].map((m) => m.slice(1).join("-")).filter((m) => /[A-Z]/.test(m) && /\d/.test(m)))];
  // fornecedor: primeira linha com letras, antes de moradas/NIF, que não seja título
  const LIXO = /^(fatura|factura|original|duplicado|triplicado|p[aá]gina|exmo|nif|contribuinte|cliente|c[oó]digo|descri[cç][aã]o|encomenda|data|vend|sede|condi[cç]|pagamento|moeda|euro|iva|atcud|n[º°o]\b|tel|e-?mail|www\.|rua|av\.|avenida|travessa|largo|lugar|\d)/i;
  const mun = (l) => /munic[ií]pio|c[aâ]mara municipal/i.test(l);
  // 1.º a linha com a forma jurídica da empresa («…, LDA», «S.A.», «UNIP.»); senão a primeira linha com letras que não seja cabeçalho
  const juridica = linhas.find((l) => /\b(lda|limitada|s\.?\s?a\.?|unip\.?|unipessoal|sociedade)\b/i.test(l) && !mun(l) && !LIXO.test(l) && /[a-z]{3}/i.test(l));
  f.fornecedor = (juridica || linhas.find((l) => /[a-z]{3}/i.test(l) && !mun(l) && !LIXO.test(l)) || "").replace(/\s{2,}.*/, "").slice(0, 80);
  if (!juridica) { const dom = (t.match(/@([a-z0-9-]+)\.(?:pt|com|eu|net|org)\b/i) || [])[1]; if (dom && !/gmail|hotmail|outlook|sapo|cm-matosinhos/i.test(dom) && !norm(f.fornecedor).replace(/[^a-z0-9]/g, "").includes(dom.toLowerCase().replace(/-/g, ""))) f.fornecedor = dom.toUpperCase() + (f.fornecedor ? " " + f.fornecedor : ""); }
  // NIF do fornecedor: o primeiro que não é o do Município
  // (os telefones e faxes também têm 9 dígitos e começam por 2: não contam; o NIF escrito com «NIF»/«Contribuinte» tem prioridade)
  const nifs = [...t.matchAll(/\b([125689]\d{8})\b/g)]
    .filter((m) => !/(?:t[eé]l[a-z.]*|tlf|tlm|telem[oó]vel|fax|phone)[^\d\n]{0,6}(?:\d{9}\s+){0,2}$/i.test(t.slice(Math.max(0, m.index - 40), m.index)))
    .map((m) => m[1]).filter((n) => n !== NIF_CMM);
  const nifDito = [...t.matchAll(/(?:nif|nipc|contribuinte)[^\d\n]{0,25}([125689]\d{8})\b/gi)].map((m) => m[1]).find((n) => n !== NIF_CMM);
  f.nif = nifDito || nifs[0] || "";
  // número: «Fatura Nº FAO04 FO2604/2954», «Fatura FT 2026/123», «Fatura-Recibo FR A/45»
  // NOTA DE CRÉDITO: «Nota de Crédito NC 2026A100/15», «N/Crédito», «Credit note»; guarda a fatura a que se refere
  f.credito = /nota\s+de\s+cr[eé]dito|n\/\s*cr[eé]dito|credit\s+note|\bNC\s+[A-Z0-9.\-]*\/\d+/i.test(t) && !/^\s*fatura\b/im.test(linhas.slice(0, 3).join("\n"));
  if (f.credito) {
    const nc = t.match(/\b(NC|NCR|NCD)\s+([A-Z0-9.\-]+\/\d+)\b/) || t.match(/nota\s+de\s+cr[eé]dito\s*(?:n\.?\s*[º°o]?|n[uú]mero)?\s*[:.]?\s*((?:[A-Z0-9.\-]+\s+){0,2}[A-Z0-9.\-]*\/\d+)/i);
    if (nc) { if (nc[2]) { f.numero = nc[2]; f.numeroCompleto = `${nc[1]} ${nc[2]}`; } else { const tk = nc[1].trim().split(/\s+/); f.numero = tk[tk.length - 1]; f.numeroCompleto = nc[1].trim(); } }
    const fo = t.match(/\b(FT|FR|FS|FA|FAC)\s+([A-Z0-9.\-]+\/\d+)\b/) || t.match(/(?:fatura|factura|doc(?:umento)?\.?\s+(?:de\s+)?origem|ref(?:er[eê]ncia)?\.?)\s*(?:n\.?\s*[º°o]?)?\s*[:.]?\s*((?:[A-Z]{1,4}\s+)?[A-Z0-9.\-]*\/\d+)/i);
    if (fo) f.faturaOrigem = fo[2] ? `${fo[1]} ${fo[2]}` : fo[1].trim();
  }
  // o número certificado «FT 2026A25/1234» vale mais do que «fatura 1218/26» citada no texto (diferenças, faturas anteriores)
  const mft = f.credito ? null : t.match(/\b(FT|FR|FS|FA|FAC|FTR)\s+([A-Z0-9.\-]*\d[A-Z0-9.\-]*\/\d+)\b/);
  if (mft) { f.numero = mft[2]; f.numeroCompleto = `${mft[1]} ${mft[2]}`; }
  const mn = f.credito || mft ? null : t.match(/fa[c]?tura(?:[- ]recibo)?\s*(?:n\.?\s*[º°o]?|n[uú]mero)?\s*[:.]?\s*((?:[A-Z0-9.\-]+\s+){0,2}[A-Z0-9.\-]*\/\d+)/i);
  if (mn) { const tokens = mn[1].trim().split(/\s+/); f.numero = tokens[tokens.length - 1]; f.numeroCompleto = mn[1].trim(); }
  // «FT 2026A100/2081», «FR 2026/45», «FS A/12» numa linha à parte (programas de faturação certificados)
  if (!f.numero && !f.credito) { const ms = t.match(/\b(FT|FR|FS|FA|FAC|FTR)\s+([A-Z0-9.\-]+\/\d+)\b/); if (ms) { f.numero = ms[2]; f.numeroCompleto = `${ms[1]} ${ms[2]}`; } }
  // data: na linha a seguir ao cabeçalho que começa por «Data» (o OCR às vezes perde um traço: «2611-2026»);
  // senão «Data …: dd-mm-aaaa»; senão a primeira data do documento
  const RXD = /(\d{1,2})[-/.]?(\d{2})[-/.](\d{4})|(\d{4})-(\d{2})-(\d{2})/;
  const dd = (m) => { if (!m) return ""; const [d, mm] = m[4] ? [+m[6], +m[5]] : [+m[1], +m[2]]; if (d < 1 || d > 31 || mm < 1 || mm > 12) return ""; return m[4] ? `${m[6]}/${m[5]}/${m[4]}` : `${m[1].padStart(2, "0")}/${m[2]}/${m[3]}`; };
  const RXD2 = /(?<![\d/])(\d{1,2})[-/.]?(\d{2})[-/.](\d{4})(?!\d)|(\d{4})-(\d{2})-(\d{2})/;
  // DATA: sempre a de emissão da fatura (nunca a de vencimento, limite, entrega ou pagamento)
  const NAO_EMISSAO = /venc|limite|entrega|pagamento|validade|servi[cç]o|per[ií]odo|in[ií]cio|fim|carga|descarga|contrato/i;
  // 1) dita expressamente: «Data de emissão», «Data do documento», «Emitida em»
  const me = t.match(/(?:data\s+(?:de\s+)?emiss[aã]o|data\s+(?:do\s+)?doc(?:umento|\.)?|data\s+da\s+fatura|emitid[ao](?:\s+em)?)\s*[:.]?\s*\n?\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}-\d{2}-\d{2})/i);
  if (me) f.data = dataPt(me[1]);
  // 2) cabeçalho «Data» simples (na mesma linha ou na de baixo), desde que não seja vencimento & c.
  for (let i = 0; i < linhas.length && !f.data; i++) {
    if (!/^[^a-z0-9]*data\b/i.test(linhas[i]) || NAO_EMISSAO.test(linhas[i].split(/\s+/).slice(0, 4).join(" ") + " " + (linhas[i + 1] || "").split(/\s+/)[0])) continue;
    f.data = dd(linhas[i].replace(/^[^a-z0-9]*data[^\d]*/i, "").match(RXD2)) || (i + 1 < linhas.length ? dd(linhas[i + 1].match(RXD2)) : "");
  }
  // 3) sem indicação: a data mais antiga do documento que não esteja junto de «vencimento», «limite»… (contratos antigos de anos atrás não contam)
  if (!f.data) {
    const ds = [...t.matchAll(/(?<![\d/.-])(\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}|20\d{2}-\d{2}-\d{2})(?![\d/.-])/g)]
      .filter((m) => { const antes = t.slice(Math.max(0, m.index - 40), m.index); return !NAO_EMISSAO.test(antes.slice(antes.lastIndexOf("\n") + 1)); })
      .map((m) => dataPt(m[1])).filter((d) => { const [a, b] = d.split("/").map(Number); return a >= 1 && a <= 31 && b >= 1 && b <= 12; })
      .map((d) => d.split("/").reverse().join("-")).sort();
    // a data que está na linha do contribuinte do Município (cabeçalho «Contribuinte | Data | …» destes programas) ou escrita aaaa-mm-dd é a de emissão
    const naLinhaCliente = linhas.filter((l) => l.includes(NIF_CMM)).map((l) => l.match(/(20\d{2}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2})/)).find(Boolean);
    const isoDoc = linhas.filter((l) => !NAO_EMISSAO.test(l)).map((l) => l.match(/(?<![\d-])(20\d{2}-\d{2}-\d{2})(?![\d-])/)).find(Boolean);
    if (naLinhaCliente) f.data = dataPt(naLinhaCliente[1]);
    else if (isoDoc) f.data = dataPt(isoDoc[1]);
    else if (ds.length) { const ult = ds[ds.length - 1], lim = new Date(Date.parse(ult + "T00:00:00Z") - 150 * 864e5).toISOString().slice(0, 10); const d = ds.find((x) => x >= lim) || ds[0]; f.data = d.split("-").reverse().join("/"); }
  }
  // total: «Total (EURO)», «Total a pagar», «Total do documento», «Total geral»; senão o maior valor com «Total»
  // Faturas com várias folhas: os totais de cada folha («Transporte», «A transportar», «Total da página») não contam,
  // e o total do documento é o último que aparece (está na última folha).
  const tTot = t.split("\n").filter((l) => !/transport|da\s+p[aá]gina|desta\s+p[aá]gina|subtotal|sub-total/i.test(l)).join("\n");
  const mts = [...tTot.matchAll(/total\s*(?:\(\s*eur[o]?\s*\)|a\s+pagar|do\s+documento|geral|€)[^\d\n]*\n?[^\d\n]*([\d.\s ]*\d,\d{2}|\d+\.\d{2})/gi)];
  const mt = mts[mts.length - 1];
  if (mt) f.total = valor(mt[1]);
  if (f.total === null) {
    const vs = [...tTot.matchAll(/total[^\n\d]*([\d.\s]*\d,\d{2})/gi)].map((m) => valor(m[1])).filter((x) => x !== null);
    if (vs.length) f.total = Math.max(...vs);
  }
  // Base (sem IVA) + IVA = total: procura no documento três valores que batam certo (IVA a 23 %, 13 % ou 6 %).
  // Muitos programas põem as etiquetas longe dos valores, por isso é a conta que decide qual é o total com IVA e qual é a base.
  const vals = [...new Set([...t.matchAll(/(?<![\d,.])(\d{1,3}(?:[.\s ]\d{3})*,\d{2}|\d+\.\d{2})(?![\d%])/g)].map((m) => valor(m[1])).filter((v) => v > 0))];
  const TAXAS = [0.23, 0.13, 0.06], trios = [];
  for (const b of vals) for (const i of vals) {
    if (i >= b) continue;
    const tx = TAXAS.find((r) => Math.abs(b * r - i) <= Math.max(0.02, b * r * 0.002)); if (tx === undefined) continue;
    const tot = Math.round((b + i) * 100) / 100;
    if (vals.some((v) => Math.abs(v - tot) <= 0.01)) trios.push({ b, i, tot, tx });
  }
  if (trios.length) {
    const doTotal = trios.filter((x) => f.total != null && Math.abs(x.tot - f.total) <= 0.01);
    const best = (doTotal.length ? doTotal : trios).sort((a, b) => b.tot - a.tot)[0];
    f.total = best.tot; f.semIva = best.b; f.iva = best.i;
  } else {
    // etiquetas explícitas: «Total s/ IVA», «Base tributável», «Incidência», «Total ilíquido», «Valor líquido»
    const ms = t.match(/(?:total\s+s\/?\s*iva|sem\s+iva|base\s+(?:tribut[aá]vel|de\s+incid[eê]ncia)|incid[eê]ncia|total\s+il[ií]quido|valor\s+l[ií]quido|total\s+l[ií]quido|total\s+mercadoria)[^\d\n]*\n?[^\d\n]*([\d.\s ]*\d,\d{2}|\d+\.\d{2})/i);
    const v = ms ? valor(ms[1]) : null;
    if (v != null && (f.total == null || v <= f.total)) f.semIva = v;
    // IVA isento (0 %): o total já é sem IVA
    else if (f.total != null && /isen[tç]|art\.?\s*9\.?º|autoliquida|iva\s*0[,.]?0*\s*%|0,00\s*%\s*iva/i.test(t) && !/23[,.]?0*\s*%|13[,.]?0*\s*%|6[,.]?0*\s*%/.test(t)) f.semIva = f.total;
  }
  // requisição: «Requisição: 830/2026» ou, em tabela, o valor na linha a seguir ao cabeçalho («830_2026», «830 2026»)
  // REC / requisição: «Requisição: 830/2026», «REC n.º 528/2026», «Req. 528-2026», «V/ Requisição Externa 528/2026», «Nota de encomenda 528/2026»
  const mr = t.match(/(?:\brec\b|\breq\b\.?|requisi[cç][aã]o(?:\s+externa)?|nota\s+de\s+encomenda|encomenda)\s*(?:n\.?\s*[º°o]?\.?)?\s*[:.]?\s*(\d{1,6})\s*[_/\-]\s*(20\d{2})\b/i);
  if (mr) f.requisicao = `${+mr[1]}/${mr[2]}`;
  else { const m1 = t.match(/(?:\brec\b|\breq\b\.?|requisi[cç][aã]o(?:\s+externa)?)\s*(?:n\.?\s*[º°o]?\.?)?\s*[:.]?\s*(\d{1,6})\b(?!\s*[_/\-.,]\s*\d)/i); if (m1) f.recNum = String(+m1[1]); }
  for (let i = 0; i < linhas.length - 1 && !f.requisicao; i++) {
    if (!/requisi[cç][aã]o/i.test(linhas[i])) continue;
    const prox = linhas[i + 1].replace(/\d{1,2}[-/.]?\d{2}[-/.]\d{4}/g, " ").replace(/\b\d{9}\b/g, " ");
    const m = prox.match(/\b(\d{2,5})[ _/\-](20\d{2})\b/); if (m) f.requisicao = `${+m[1]}/${m[2]}`;
  }
  if (!f.requisicao) { const m2 = t.match(/\b(\d{2,5})_(20\d{2})\b/); if (m2) f.requisicao = `${+m2[1]}/${m2[2]}`; }
  // compromisso: «Compromisso n.º 1234/2023», «N.º Compromisso: 1234»
  // também escrito com o ano à frente: «V/ Compromisso Nº 2025/2310» → 2310/2025
  const mca = t.match(/compromisso\s*(?:n\.?\s*[º°o]?)?\s*[:.]?\s*(20\d{2})\s*[_/\-]\s*(\d{1,7})\b/i);
  const mc = t.match(/compromisso\s*(?:n\.?\s*[º°o]?)?\s*[:.]?\s*(\d{1,7})(?:\s*[_/\-]\s*(20\d{2}))?/i);
  if (mca && !(mc && mc[2])) f.compromisso = `${+mca[2]}/${mca[1]}`;
  else if (mc) f.compromisso = mc[2] ? `${+mc[1]}/${mc[2]}` : String(+mc[1]);
  // todas as referências «número/ano» do documento (processo, contrato, eDoc…), sem as datas
  f.refs = [...new Set([...t.replace(/\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/g, " ").matchAll(/\b(\d{1,6})\s*[_/]\s*(20\d{2})\b/g)].map((m) => `${+m[1]}/${m[2]}`))];
  return f;
}

// Palavras que identificam a empresa («Carpneu, S.A.» ↔ «CARPNEU-SOC.COM.PNEUS…, S.A.»)
const VAZIAS = new Set(["sa", "s", "a", "lda", "limitada", "unipessoal", "soc", "sociedade", "comercial", "com", "de", "da", "do", "das", "dos", "e", "portugal", "the"]);
const palavras = (s) => norm(s).replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 3 && !VAZIAS.has(w));
function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
const parecida = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a) || lev(a, b) <= 1));
export function semelhanca(fornecedor, adj) {
  const p = palavras(fornecedor), q = palavras(adj);
  if (!p.length || !q.length) return 0;
  let s = 0; for (const w of p) if (q.some((x) => parecida(w, x))) s++;
  // a marca pesa mais; «SPARKOFF» = «SPARK OFF» = «Spark-Off»
  const junta = (l) => [l[0] || "", (l[0] || "") + (l[1] || "")];
  const [p1, p2] = junta(p), [q1, q2] = junta(q);
  if (parecida(p1, q1) || parecida(p2, q1) || parecida(p1, q2) || parecida(p2, q2)) s += 1;
  else if (p1.length >= 4 && q1.length >= 4 && (p2.startsWith(q2) || q2.startsWith(p2))) s += 1;
  const r = s / (p.length + 1);
  // «Spark Off» (só a marca) contra o nome completo da fatura
  return (parecida(p2, q2) || parecida(p1, q2) || parecida(p2, q1)) && q.length <= 2 ? Math.max(r, 0.6) : r;
}

// Processo «00646/24IE», folha «00646_24IE - SPARK OFF» → «646/24»
export const chaveProc = (v) => { const m = String(v || "").match(/(\d{2,6})\s*[_/\-]\s*(\d{2})(?!\d)\s*IE?/i) || String(v || "").match(/(\d{2,6})\s*[_/]\s*(\d{2})(?!\d)/); return m ? `${+m[1]}/${m[2]}` : ""; };

// Junta as folhas próprias ao contrato do mapa anual (mesmo processo): a REC, o compromisso e o eDoc em vigor vêm da folha própria.
// As folhas próprias sem contrato nas folhas anuais entram como contratos.
export function juntarProprias(linhas, proprias) {
  const P = new Map(); for (const p of proprias || []) { const k = chaveProc(p.nproc) || chaveProc(p._f); if (k) P.set(k, p); }
  const usadas = new Set();
  const out = (linhas || []).filter(Boolean).map((x) => {
    const p = P.get(chaveProc(x.nproc)); if (!p) return x;
    usadas.add(p);
    // folha desalinhada (colunas trocadas): só serve para abrir a folha, os dados ficam os do mapa anual
    // o mesmo processo pode ter vários adjudicatários (lotes): a folha só é deste contrato se a empresa bater certo (com a da folha ou com o nome da folha)
    const mesma = semelhanca(p.adj || "", x.adj || "") >= 0.34, peloNome = semelhanca(p._f.replace(/^[\d_\-\s]*IE\s*-?/i, ""), x.adj || "") >= 0.34;
    if (!mesma && !peloNome) { usadas.delete(p); return x; }
    if (!mesma || !/\d\/20\d\d/.test(p.rec || "")) return { ...x, _propria: p._f, _prox: p._prox };
    return { ...x, rec: p.rec || x.rec, comp: p.comp || x.comp, edoc: p.edoc || x.edoc, gestor: p.gestor || x.gestor, _propria: p._f, _prox: p._prox, _recMapa: x.rec };
  });
  for (const p of proprias || []) if (!usadas.has(p)) out.push({ ...p, _propria: p._f });
  return out;
}

// «EDOC/2023/1234», «1234/2023», «Proc. 45/2024» → ["1234/2023"]; «1234» → ["1234"]
function refsDe(v) {
  const t = String(v || "");
  const r = [...t.matchAll(/(\d{1,7})\s*[_/]\s*(20\d{2})\b/g)].map((m) => `${+m[1]}/${m[2]}`);
  for (const m of t.matchAll(/\b(20\d{2})\s*[_/]\s*(\d{1,7})\b/g)) r.push(`${+m[2]}/${m[1]}`);
  if (!r.length && /^\s*\d{1,7}\s*$/.test(t)) r.push(String(+t));
  return r;
}
const iso = (d) => { const m = String(d || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
const maisDias = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// Contratos possíveis para a fatura, do mais provável para o menos provável.
// A mesma empresa pode ter vários contratos (de 2023, 2024, 2025…): o que decide é o que a fatura diz
// (requisição, compromisso, n.º do processo ou do eDoc), depois o valor por faturar e as datas do contrato.
// Cada candidato vem com «_certo» quando a fatura o identifica sem dúvida.
export function candidatos(fat, linhas) {
  const dFat = iso(fat.data);
  const refsFat = new Set([...(fat.refs || []), fat.requisicao, fat.compromisso].filter(Boolean));
  // REC ou compromisso escritos só com o número («Compromisso 2150», «REC 528»): compara o número com o do mapa
  const soNum = [fat.recNum, /^\d+$/.test(fat.compromisso || "") ? fat.compromisso : ""].filter(Boolean);
  const numDe = (v) => refsDe(v).map((r) => r.split("/")[0]);
  // procura sempre por empresa OU pela REC OU pelo compromisso (ou processo) que a fatura indica
  const refsBatem = (x) => [...refsDe(x.rec), ...refsDe(x.comp), ...refsDe(x.nproc), ...refsDe(x.edoc)].some((r) => refsFat.has(r)) || (soNum.length && [...numDe(x.rec), ...numDe(x.comp)].some((n) => soNum.includes(n)));
  const r = (linhas || [])
    .map((x) => ({ x, s: semelhanca(fat.fornecedor, x.adj) }))
    .filter((c) => (c.s >= 0.34 || refsBatem(c.x)) && c.x.est !== "canc")
    .map((c) => {
      const x = c.x; let p = (c.s >= 0.6 ? 0.8 : c.s) * 10, certo = false; // a mesma empresa escrita de outra forma não deve decidir o contrato
      // o que a fatura diz sobre o contrato
      if (x.rec && fat.requisicao && String(x.rec).replace(/\s/g, "") === fat.requisicao) { p += 25; certo = true; }
      const refsX = [...refsDe(x.rec), ...refsDe(x.comp), ...refsDe(x.nproc), ...refsDe(x.edoc)];
      if (refsX.some((r) => refsFat.has(r))) { p += 20; certo = true; }
      else if (soNum.length && [...numDe(x.rec), ...numDe(x.comp)].some((n) => soNum.includes(n))) { p += c.s >= 0.34 ? 15 : 8; if (c.s >= 0.34) certo = true; }
      if (x.comp && fat.compromisso && String(x.comp).replace(/\s/g, "") === fat.compromisso) { p += 25; certo = true; }
      if ((fat.matriculas || []).some((m) => norm(x.des).toUpperCase().includes(m))) p += 6;
      // dinheiro: um contrato sem valor por faturar suficiente quase nunca é o certo
      if (x.porFat != null && fat.total != null) p += x.porFat + 0.005 >= fat.total ? 2 : -4;
      // datas: a fatura não pode ser anterior ao contrato; muito depois do fim também é pouco provável
      const ini = x.ini || x.dCont;
      if (dFat && ini && dFat < ini) p -= 5;
      if (dFat && ini && dFat >= ini && (!x.concl || dFat <= maisDias(x.concl, 120))) p += 2;
      if (x.est === "exec") p += 1;
      const corpo = norm(fat.texto || ""), ws = palavras(x.des).filter((w) => w.length >= 5);
      p += Math.min(6, ws.filter((w) => corpo.includes(w)).length * 1.2);
      return { ...c, p, certo };
    })
    .sort((a, b) => b.p - a.p);
  // concluídos sem valor por faturar só ficam se a fatura os indicar, ou se a empresa não tiver mais nenhum contrato
  const vivos = r.filter((c) => c.certo || !(c.x.est === "conc" && !(c.x.porFat > 0)));
  return (vivos.length ? vivos : r).map((c) => ({ ...c.x, _p: c.p, _certo: c.certo }));
}

const eur = (v) => v == null ? "" : v.toFixed(2);
export function textoEdoc(fat, x) {
  if (fat.credito) return [
    `Nota de crédito n.º ${fat.numeroCompleto || fat.numero || "[n.º]"} de ${fat.data || "[data]"}, no valor de ${eur(fat.total) || "[valor]"}€, (IVA incluído), referente à fatura ${fat.faturaOrigem || "[fatura]"} da prestação de serviço constante do processo ${x.nproc || "[processo]"} .`,
    `Autorização de Despesa decorrida pelo ${String(x.edoc || "[AQUISICAO]").trim()}, anexado nos antecedentes e com a REC ${x.rec || "[REC]"}`,
    `Remete-se o assunto à Competente Análise Técnica`,
  ].join("\n");
  return [
    `Fatura n.º FT ${fat.numero || "[n.º]"} de ${fat.data || "[data]"}, no valor de ${eur(fat.total) || "[valor]"}€, (IVA incluído), referente à prestação de serviço constante do processo ${x.nproc || "[processo]"} .`,
    `Autorização de Despesa decorrida pelo ${String(x.edoc || "[AQUISICAO]").trim()}, anexado nos antecedentes e com a REC ${x.rec || "[REC]"}`,
    `Remete-se o assunto à Competente Análise Técnica`,
  ].join("\n");
}

export function avisos(fat, x, cands = []) {
  const a = [];
  if (cands.length > 1 && !x._certo && !x._manual) {
    const anos = [...new Set(cands.slice(0, 6).map((c) => c.ano).filter(Boolean))].sort().join(", ");
    a.push(`Este fornecedor tem ${cands.length} contratos no mapa${anos ? ` (${anos})` : ""} e a fatura não indica a requisição, o compromisso nem o processo: confirme o contrato na lista antes de copiar.`);
  }
  if (fat.requisicao && x.rec && String(x.rec).replace(/\s/g, "") !== fat.requisicao)
    a.push(`Para informação: a fatura indica a requisição ${fat.requisicao}; no texto vai a REC do mapa (${x.rec}).`);
  if (fat.total != null && x.porFat != null && fat.total > x.porFat + 0.005)
    a.push(`A fatura (${eur(fat.total)} €) é maior do que o valor por faturar no mapa (${eur(x.porFat)} €).`);
  if (x.est && x.est !== "exec") a.push(`O contrato está como «${x.estado || x.est}» no mapa.`);
  if (x.concl && x.concl < new Date().toISOString().slice(0, 10)) a.push(`O prazo do contrato terminou a ${x.concl.split("-").reverse().join("/")}.`);
  if (!fat.numero || !fat.data || fat.total == null) a.push("Não consegui ler todos os dados da fatura: confirme o número, a data e o valor.");
  return a;
}

// Folha própria de faturação («Carpeneu - 2026») quando o ponto de situação diz que as faturas vão noutra folha.
export function folhaPropria(x, nomes) {
  if (x._propria) return x._propria;
  const k = chaveProc(x.nproc); if (k) { const n = (nomes || []).find((n) => chaveProc(n) === k); if (n) return n; }
  if (!/folha/i.test(x.ponto || "")) return "";
  const marca = palavras(x.adj)[0] || "";
  const ano = String(x.ano || "");
  const c = (nomes || []).filter((n) => palavras(n).some((w) => parecida(w, marca)));
  return c.find((n) => n.includes(ano)) || c[0] || "";
}

// Endereço do Excel no SharePoint, aberto na célula certa (Excel na Web aceita activeCell)
export function linkCelula(link, folha, celula) {
  if (!link) return "";
  const sep = link.includes("?") ? "&" : "?";
  return `${link}${sep}activeCell=${encodeURIComponent(`'${folha}'!${celula}`)}`;
}

export const nomeProprio = (s) => String(s || "").toLowerCase().replace(/(^|\s)([a-zà-ú])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase());

// ---------------- Faturas de autos de medição (empreitadas) ----------------
// «AUTO DE MEDIÇÃO Nº7 - OUTUBRO 2026», «Empreitada 84/25», «Contrato nº 51/2026»: a fatura é de um auto de uma empreitada.
const chaveObra = (v) => { const m = String(v || "").match(/(\d{1,5})\s*\/\s*(\d{2,4})(?!\d)/); return m ? `${+m[1]}/${m[2].slice(-2)}` : ""; };
const loteDe = (s) => (norm(s).match(/\blote\s*n?\.?\s*o?\s*(\d+)/) || [])[1] || "";
export function lerAuto(texto) {
  const t = String(texto || "").replace(/\r/g, "");
  const ma = t.match(/auto\s+(?:de\s+)?medi[cç][aã]o\s*(?:n\.?\s*[º°o]?|n[uú]mero)?\s*[:.]?\s*(\d+)/i) || t.match(/\bauto\s*n\.?\s*[º°o]\s*(\d+)/i);
  const me = t.match(/empreitada\s*(?:n\.?\s*[º°o]?)?\s*[:.]?\s*(\d{1,5}\s*\/\s*\d{2,4})/i);
  if (!ma && !me) return null;
  const a = { auto: ma ? ma[1] : "", obra: me ? chaveObra(me[1]) : "", contrato: (t.match(/contrato\s*(?:n\.?\s*[º°o]?)?\s*[:.]?\s*(\d{1,5}\s*\/\s*\d{4})/i) || [])[1] || "", designacao: "" };
  a.mes = ((t.match(/auto\s+(?:de\s+)?medi[cç][aã]o[^\n]*?[-–]\s*([A-Za-zÀ-ú]+\s+\d{4})/i) || [])[1] || "").trim();
  // designação: as linhas entre as referências (Empreitada, Contrato, EDOC, GOP) e a linha do auto
  const ls = t.split("\n").map((l) => l.replace(/\s{2,}/g, " ").trim()).filter(Boolean);
  const iA = ls.findIndex((l) => /auto\s+(?:de\s+)?medi[cç][aã]o/i.test(l));
  if (iA > 0) {
    let i0 = iA - 1; const ref = /empreitada\s*\d|contrato\s*n|^edoc\/|gop|econ[oó]mica|refer[eê]ncia|designa[cç][aã]o/i;
    while (i0 >= 0 && !ref.test(ls[i0]) && iA - i0 <= 6) i0--;
    const des = ls.slice(i0 + 1, iA).filter((l) => /[a-zà-ú]{3}/i.test(l) && !/qtd|pr\.?\s*unit|tx iva|total/i.test(l));
    a.designacao = des.reduce((s, l) => !s ? l : /,$/.test(s) ? `${s} ${l}` : `${s} - ${l}`, "").slice(0, 300);
  }
  return a;
}
// Empreitada do mapa: pelo n.º de obra; senão pela empresa, pelo lote e pelas palavras da designação
export function candidatosEmp(fat, a, linhas) {
  const lA = loteDe(a.designacao || fat.texto), corpoW = palavras(a.designacao || fat.texto || "");
  return (linhas || []).map((x) => {
    let p = 0, certo = false;
    if (a.obra && chaveObra(x.obra) === a.obra) { p += 30; certo = true; }
    const s = semelhanca(fat.fornecedor, x.adj); p += s * 10;
    const lX = loteDe(x.des); if (lA && lX) p += lA === lX ? 8 : -8;
    // palavras da designação, com tolerância a uma letra trocada ou em falta (e sem contar «de», «da», «do»…):
    // conta a parte da designação da fatura que está no mapa e a parte da do mapa que está na fatura
    // (assim «Implementação de posturas… com obras de construção civil associadas, compreendendo…» perde para o nome igual ao da fatura)
    const ws = palavras(x.des).filter((w) => w.length >= 4), fw = corpoW.filter((w) => w.length >= 4);
    if (ws.length && fw.length) {
      const naFat = fw.filter((w) => ws.some((c) => parecida(w, c))).length / fw.length;
      const noMapa = ws.filter((w) => fw.some((c) => parecida(w, c))).length / ws.length;
      p += naFat * 12 + noMapa * 10;
    }
    if (x.est === "exec") p += 1;
    return { x, p, certo, s };
  }).filter((c) => c.certo || c.s >= 0.34 || c.p >= 6).sort((b, c) => c.p - b.p).slice(0, 15).map((c) => ({ ...c.x, _p: c.p, _certo: c.certo }));
}
// Texto do auto: dois pontos, «Auto em anexo…» e «EDOC…», cada um com a linha que vem a seguir por baixo (como no eDoc)
export function textoAutoPontos(a, x) { const l = textoAuto(a, x).split("\n"); return [[l[0], l[1]], [l[2], l[3]]]; }
export function textoAuto(a, x) {
  const des = a.designacao || x.des || "[designação da empreitada]";
  return [
    `Auto em anexo  - Auto nº ${a.auto || "[n.º]"} - ${des}`,
    `adjudicação tratada pelo:`,
    `${String(x.edoc || "[EDOC da adjudicação]").trim()} - ${des}`,
    `anexado nos "Outros Dados"`,
  ].join("\n");
}

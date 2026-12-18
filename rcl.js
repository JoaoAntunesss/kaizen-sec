// Relatório Detalhado da Distribuição (eDoc) → linha do Mapa de Registo RCL.
// As colunas factuais saem do relatório por regras (as do guia de preenchimento);
// as que pedem leitura (tipologia, descrição, local…) são propostas pela IA e validadas contra as listas do mapa.
import { LISTAS, PARES, EXEMPLOS } from "./rcl-dados.js?v=1";

// ---------------- colunas do mapa (tabela «RCL», folha Registo) ----------------
export const COLUNAS = [
  ["A", "Departamento"], ["B", "Divisão"], ["C", "Unidade / equipa"], ["D", "ID Edoc do registo"], ["E", "ID processo/ocorrência principal"],
  ["F", "Relação com o processo"], ["G", "Canal de entrada"], ["H", "Classificação original"], ["I", "Natureza apurada"], ["J", "Tipologia de assunto"],
  ["K", "Subtipologia"], ["L", "Descrição objetiva"], ["M", "Local / referência não pessoal"], ["N", "Motivo da reclamação"], ["O", "Data entrada do registo"],
  ["P", "Data pedido original"], ["Q", "Data primeira resposta"], ["R", "Data resolução efetiva"], ["S", "Data fecho Edoc"], ["T", "Estado da resposta"],
  ["U", "Estado da situação"], ["V", "Estado Edoc"], ["W", "Reincidência após resolução?"], ["X", "ID ocorrência anterior"], ["Y", "Serviço responsável"],
  ["Z", "Outros serviços / terceiros"], ["AA", "Tratamento / evidência"], ["AB", "Causa do atraso / bloqueio"], ["AC", "Próxima ação"], ["AD", "Prazo previsto"],
  ["AE", "Proposta de melhoria"], ["AF", "Dias até resposta"], ["AG", "Dias até resolução"], ["AH", "Idade pendência (dias)"], ["AI", "Validação de dados"],
  ["AJ", "Equipa operacional"], ["AK", "Freguesia"], ["AL", "Data de chegada à Secretaria"], ["AM", "Registado por (iniciais)"], ["AN", "Motivo registado pela Loja"],
  ["AO", "Tipo de bloqueio"], ["AP", "Situação atual no Edoc"], ["AQ", "Outros intervenientes (detalhe)"],
];
export const CALCULADAS = new Set(["B", "AF", "AG", "AH", "AI"]); // B leva a sigla da C ao colar
export const DATAS = new Set(["O", "P", "Q", "R", "S", "AD", "AL"]);
export const OBRIGATORIAS = new Set(["A", "C", "D", "E", "F", "I", "J", "O", "T", "U", "V", "W"]);
export { LISTAS };

const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const dt = (s) => { const m = String(s || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[1]}/${m[2]}/${m[3]}` : ""; };
const dObj = (s) => { const m = String(s || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\D+(\d{2}):(\d{2}))?/); return m ? new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : null; };
const fmt = (d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
const dias = (a, b) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
const lista = (xs) => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}`;
const unicos = (xs) => [...new Set(xs.filter(Boolean))];
const RX_EDOC = /\b(?:OD|PART_VP|RCL_GERAL|RCL_LIVRO|EDOC|MOB_VP|PART|RCL)\/\d{4}\/\d+\b/g;
const chaveEdoc = (c) => { const m = c.match(/\/(\d{4})\/(\d+)/); return m ? +m[1] * 1e7 + +m[2] : 0; };

// ---------------- leitura do texto do PDF ----------------
// «texto» vem do pdf.js com as linhas reconstruídas pela posição (ver textoRelatorio na app)
export function lerRelatorio(texto) {
  const id = (String(texto).match(/Relatório Detalhado da Distribuição\s+(\S+)/) || [])[1] || "";
  // cabeçalho e rodapé de cada folha
  const t = String(texto).split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => !/^\s*(Relatório Detalhado da Distribuição\b.*|PÚBLICO|P[aá]gina \d+.*)$/i.test(l)).join("\n");
  const r = { id, processos: [], antecedentes: [], registos: [], conhecimentos: [], campos: {}, etapas: [] };
  r.assunto = ((t.match(/^\s*Assunto:\s+(.+)$/m) || [])[1] || "").trim();
  r.estado = ((t.match(/^\s*Estado:\s+(\S+)/m) || [])[1] || "").trim();
  const sec = (ini, fim) => { const a = t.search(ini); if (a < 0) return ""; const resto = t.slice(a).replace(ini, ""); const b = resto.search(fim); return b < 0 ? resto : resto.slice(0, b); };
  const FIM = /^\s*(Processos|Antecedentes|Registos Associados|Conhecimentos|Campos Adicionais:|Lista de Etapas)\s*$/m;
  for (const l of sec(/^\s*Processos\s*$/m, FIM).split("\n")) {
    const m = l.trim().match(/^(\d{3,6}\/\d{2}[A-Z]{1,5})\s{2,}(.*?)(?:\s{2,}(\S+))?$/); if (m) r.processos.push({ codigo: m[1], assunto: m[2].trim(), estado: m[3] || "" });
  }
  for (const l of sec(/^\s*Antecedentes\s*$/m, FIM).split("\n")) {
    const m = l.trim().match(/^([A-Z_]+\/\d{4}\/\d+)\s*(.*?)(?:\s{2,}(\d{2}\/\d{2}\/\d{4}))?$/); if (m) r.antecedentes.push({ codigo: m[1], assunto: m[2].trim(), data: m[3] || "" });
  }
  const reg = sec(/^\s*Registos Associados\s*$/m, FIM); r.registosTexto = reg;
  for (const l of reg.split("\n")) { const m = l.trim().match(/^([A-Za-z_]+\/\d{4}\/\d+)\b.*?(\d{2}\/\d{2}\/\d{4})?$/); if (m) r.registos.push({ codigo: m[1], data: m[2] || "" }); }
  for (const l of sec(/^\s*Conhecimentos\s*$/m, FIM).split("\n")) { const m = l.trim().match(/^(\S+)\s{2,}(.+?)\s{2,}(\d{2}\/\d{2}\/\d{4})/); if (m && !/^Perfil/.test(l.trim())) r.conhecimentos.push({ nome: m[1], autor: m[2], data: m[3] }); }
  // campos adicionais do registo (os primeiros, antes da lista de etapas)
  for (const l of sec(/^\s*Campos Adicionais:\s*$/m, /^\s*Lista de Etapas\s*$/m).split("\n")) {
    const m = l.trim().match(/^(.+?)\s*:\s+(.+)$/); if (m && !/^Data Entrada da Reclama/.test(m[1])) r.campos[m[1].trim()] = m[2].trim();
  }
  // etapas
  const et = t.slice(Math.max(0, t.search(/^\s*Lista de Etapas\s*$/m)));
  const blocos = et.split(/^\s*Etapa nº:\s*/m).slice(1);
  for (const b of blocos) {
    const ls = b.split("\n"), e = { n: +(ls[0].match(/\d+/) || [0])[0], ops: [], notas: "", docs: "" };
    const campo = (nome) => { const m = b.match(new RegExp(`^\\s*${nome}:[ \\t]*(.*)$`, "m")); return m ? m[1].trim() : ""; };
    e.nome = campo("Nome"); e.percurso = campo("Percurso"); e.estado = campo("Estado"); e.fase = campo("Fase");
    e.interveniente = campo("Interveniente"); e.executante = campo("Executante"); e.leitura = campo("Data de Leitura"); e.envio = campo("Envio"); e.assinada = campo("Assinada");
    for (const m of b.matchAll(/^\s*(\S*)\s*em (\d{2}\/\d{2}\/\d{4}) às (\d{2}:\d{2}(?::\d{2})?) por (.+)$/gm)) e.ops.push({ op: m[1], data: m[2], hora: m[3], por: m[4].trim() });
    const iN = ls.findIndex((l) => /^\s*Notas:/.test(l));
    if (iN >= 0) {
      const fim = ls.findIndex((l, i) => i > iN && /^\s*(Campos Adicionais:|Etapa nº:)/.test(l));
      e.notas = [ls[iN].replace(/^\s*Notas:\s*/, ""), ...ls.slice(iN + 1, fim < 0 ? undefined : fim)].join("\n").replace(/^\s*-\s*$/gm, "").trim();
    }
    const iD = ls.findIndex((l) => /^\s*Documentos:/.test(l));
    if (iD >= 0) e.docs = ls.slice(iD, iN > iD ? iN : iD + 1).join(" ").replace(/^\s*Documentos:\s*/, "").trim();
    r.etapas.push(e);
  }
  r.submissoes = unicos([...t.matchAll(/\b\d{4}-CMM-\s?\d{3,6}\b/g)].map((m) => m[0].replace(/\s/g, "")));
  r.oficios = [];
  for (const m of t.matchAll(/\b(saida_[A-Za-z]+\/\d{4}\/\d+)\b[^\n]*?(\d{2}\/\d{2}\/\d{4})?/g)) if (!r.oficios.some((o) => o.codigo === m[1])) r.oficios.push({ codigo: m[1], data: m[2] || "" });
  return r;
}

// ---------------- quem é quem (nomes → serviço, como no guia) ----------------
const SECRETARIA = ["edoc_DMASA_SEC", "Cristina Delca", "João Antunes", "Daniela Rodrigues", "Isabel Pereira", "Inês Miranda", "Bárbara Dias", "Carlos Ribeiro", "Sandra Peixoto"];
const SERV = [
  [["Ricardo Jorge Teixeira", "Ricardo Teixeira"], "Direção do Departamento"],
  [SECRETARIA, "Subunidade orgânica de Conservação (Secretaria)"],
  [["edoc_aud_RCL", "edoc_GESTAO_RECLAMACOES"], "Gestão de Reclamações"],
  [["Carlos Costa", "edoc_DGEPAP_INDEMNIZ"], "Indemnizações (DGEPAP)"],
  [["Paulo Florêncio", "Emília Moreira", "Pedro Pinto", "Helena Ferreira"], "técnicos da divisão"],
  [["Carla Alves"], "chefia da divisão"],
  [["Pedro Matos Silva", "Carla Ferreira"], "USETE"],
  [["Sílvia Mano", "Jacinta Baptista"], "GCRP (respostas ao Livro)"],
];
const REGISTO = /^(SISTEMA|_edocsys_|edoc_BackOffice|edoc_LOJA|Loja)/i;
export function servico(e) {
  const quem = [e.interveniente, e.executante].filter(Boolean);
  for (const [nomes, s] of SERV) if (quem.some((q) => nomes.some((n) => norm(q) === norm(n)))) return s;
  if (quem.some((q) => /UIO/i.test(q))) return "UIO";
  return "";
}
// unidade pela regra do guia: conta quem fica a tratar no fim
function unidadePorRegra(etapas) {
  for (const e of [...etapas].reverse()) {
    const q = norm([e.interveniente, e.executante].join(" "));
    if (/carla ferreira|pedro matos silva/.test(q)) return "DSETE";
    if (/carla alves|paulo florencio|emilia moreira|pedro pinto|helena ferreira/.test(q)) return "DCEPSP";
  }
  return "";
}
const em = (s) => /^Direção/.test(s) ? `na ${s}` : /^Indemnizações/.test(s) ? `nas ${s}` : `em ${s}`;
function fase(e, ant, ultima, terminada) {
  const s = servico(e), n = norm(`${(ant && ant.notas) || ""} ${e.nome}`);
  if (s.startsWith("Subunidade")) {
    if (/assinad|assinatura/.test(norm(e.nome)) || e.assinada === "Sim") return "assinatura de ofício";
    if (ultima && terminada) return "encerramento";
    if (/informar|relatorio/.test(n)) return "relatório da secretaria";
    if (/oficiar|oficio/.test(n)) return "preparar ofício";
    if (/enviar|responder|resposta/.test(n)) return "envio da resposta";
    return "análise / despacho";
  }
  if (ultima && terminada) return "encerramento";
  if (/local|vistoria/.test(norm(e.notas))) return "verificação no local";
  return "análise / despacho";
}

// ---------------- linha do mapa a partir do relatório ----------------
// hoje: Date; iniciais: do utilizador. Devolve { v: {col: valor}, origem: {col: "rel"|"regra"|"ia"|"vazio"}, avisos: [] }
export function montarLinha(r, hoje = new Date(), iniciais = "") {
  const v = {}, o = {}, avisos = [];
  const set = (c, x, origem = "rel") => { v[c] = x ?? ""; o[c] = x ? origem : "vazio"; };
  const terminada = /terminad/i.test(r.estado);
  const etapas = r.etapas.filter((e) => e.estado); // as etapas sem estado ainda não começaram
  set("A", "Conservação", "regra");
  set("D", r.id);
  // antecedentes: o mais antigo é o processo principal
  const ants = unicos(r.antecedentes.map((a) => a.codigo)).sort((a, b) => chaveEdoc(a) - chaveEdoc(b));
  set("E", ants[0] || r.id, ants.length ? "rel" : "regra");
  set("F", "Principal", "regra");
  if (ants.length) avisos.push(`Tem antecedentes (${ants.join(", ")}): veja no mapa se o ${ants[0]} já tem linha. Se tiver, a coluna F passa a Insistência.`);
  const canal = norm(r.campos["Canal de Entrada"] || "");
  const pref = r.id.split("/")[0];
  set("G", /livro/.test(canal) || pref === "RCL_LIVRO" || (pref === "EDOC" && /livro/i.test(r.assunto)) ? "Livro de reclamações" : /mail/.test(canal) ? "Correio eletrónico" : /presencial|balcao|loja/.test(canal) ? "Loja do Munícipe presencial"
    : /online|onlinedesk/.test(canal) ? "Loja do Munícipe online" : /telefon/.test(canal) ? "Telefone" : /portal da queixa/.test(canal) ? "Portal da Queixa" : /website|site/.test(canal) ? "Website - participação" : canal ? "Outro" : "Por confirmar");
  if (!canal && v.G === "Por confirmar") o.G = "vazio";
  set("H", /^RCL_/.test(pref) ? "RSL · Registo de reclamação" : pref === "PART_VP" ? "PART VP · Participação Anomalias na Via Pública" : pref === "MOB_VP" ? "MOB VP · Pedido de mobilidade"
    : pref === "EDOC" && /livro/i.test(r.assunto + " " + (r.campos["Tipo de Procedimento"] || "")) ? "EDOC · Reclamação (Livro de Reclamações)"
    : pref === "OD" ? (/gen[eé]rico/i.test(r.assunto) ? "OD · Pedido Genérico" : "OD · Participação-Exposição-Sugestão") : "Outro", "regra");
  if (ants.length && /ponto de situa|insist|novamente|ainda n[aã]o|continua/i.test(etapas.map((e) => e.notas).join(" "))) set("I", "Insistência", "regra");
  // datas
  const e1 = r.etapas[0] || {};
  set("O", dt(e1.leitura) || dt(e1.envio) || dt((r.registos[0] || {}).data));
  const ofs = r.oficios.filter((x) => x.data).sort((a, b) => dObj(a.data) - dObj(b.data));
  const respNota = etapas.map((e) => (e.notas.match(/(?:resposta|of[ií]cio|e-?mail)[^.\n]{0,40}?envi\w+[^.\n]{0,15}?(\d{2}\/\d{2}\/\d{4})/i) || [])[1]).filter(Boolean);
  const q = [...ofs.map((x) => x.data), ...respNota].sort((a, b) => dObj(a) - dObj(b))[0] || "";
  set("Q", q); set("T", q || r.oficios.length ? "Respondido" : "Sem resposta", "regra");
  if (r.oficios.length && !q) avisos.push(`Há ofícios de saída (${r.oficios.map((x) => x.codigo).join(", ")}) sem data no relatório: ponha a data da primeira resposta na coluna Q.`);
  const ultEnvio = [...etapas].reverse().find((e) => dt(e.envio));
  set("S", terminada && ultEnvio ? dt(ultEnvio.envio) : "");
  set("V", terminada ? "Fechado" : /pendente|suspens/i.test(r.estado) ? "Aberto" : "Por confirmar", "regra");
  set("W", "Não", "regra"); set("X", ""); set("P", ""); set("R", ""); set("AD", "");
  // unidade
  const uni = unidadePorRegra(etapas);
  if (uni) set("C", uni, "regra"); else set("C", "");
  // percurso: chegada de cada etapa = envio da anterior; maior espera fora do registo inicial
  const esperas = [];
  etapas.forEach((e, i) => {
    const ant = etapas[i - 1]; if (!ant) return;
    const chegada = dObj(ant.envio) || dObj(e.leitura); if (!chegada) return;
    const pend = /pendente|suspens/i.test(e.estado);
    const saida = pend ? hoje : dObj(e.envio); if (!saida) return;
    const s = servico(e); if (!s || REGISTO.test(e.interveniente)) return;
    esperas.push({ e, i, s, dias: dias(chegada, saida), pend, chegada, fase: fase(e, ant, i === etapas.length - 1, terminada) });
  });
  const iSec = etapas.findIndex((e, i) => i > 0 && servico(e).startsWith("Subunidade"));
  set("AL", iSec > 0 ? dt(etapas[iSec - 1].envio) || dt(etapas[iSec].leitura) : "");
  const maior = esperas.slice().sort((a, b) => b.dias - a.dias)[0];
  const txtMaior = maior && maior.dias > 0 ? `Maior espera: ${maior.dias} dias ${em(maior.s)} – ${maior.fase} (etapa ${maior.e.n})${maior.pend ? " – ainda pendente" : ""}` : "Sem esperas relevantes";
  v._maior = txtMaior; set("AB", txtMaior, "regra");
  const pend = esperas.find((x) => x.pend);
  const sitTxt = pend ? `${/suspens/i.test(pend.e.estado) ? "Suspensa" : "Pendente"} ${em(pend.s)} (${pend.fase}) desde ${fmt(pend.chegada)}` : "";
  set("AP", terminada ? "" : sitTxt, "regra");
  if (!terminada && !pend) avisos.push("Não encontrei a etapa pendente: preencha a coluna AP à mão.");
  set("AO", !maior || maior.dias <= 3 ? "Sem bloqueio relevante" : maior.s.startsWith("Subunidade") ? "Tramitação na Secretaria" : maior.s.startsWith("Direção") ? "Despacho da direção"
    : /técnicos|chefia/.test(maior.s) ? "Análise técnica" : "Dependência de terceiros", "regra");
  // outros intervenientes: serviços por onde passou, fora da Secretaria, da Direção e dos técnicos da divisão
  const outros = unicos([...etapas.map(servico), ...r.conhecimentos.map((c) => servico({ interveniente: c.nome })),
    ...r.etapas.filter((e) => !e.estado).map(servico)]).filter((s) => s && !/^Subunidade|^Direção|^técnicos|^chefia/.test(s))
    .map((s) => s === "GCRP (respostas ao Livro)" ? "GCRP (respostas ao Livro de Reclamações)" : s);
  set("AQ", outros.join("; "), "regra");
  // tratamento: a parte da evidência (a frase do que foi feito vem da IA)
  const regs = unicos([...ants, ...(r.registosTexto.match(RX_EDOC) || [])]).filter((c) => c !== r.id);
  const subs = r.submissoes;
  const ev = [];
  const p1 = [regs.join("; "), subs.length ? `${subs.length > 1 ? "submissões" : "submissão"} ${lista(subs)}` : ""].filter(Boolean).join("; ");
  if (p1) ev.push(`Registos associados: ${p1}.`);
  ev.push(`Edoc registado a ${v.O || "?"}, ${r.etapas.length} etapas${r.oficios.length ? `; Ofícios de saída: ${r.oficios.map((x) => x.codigo + (x.data ? ` (${x.data})` : "")).join(", ")}` : ""}${r.processos.length ? `; Processos: ${r.processos.map((p) => p.codigo).join(", ")}` : ""}.`);
  v._evidencia = ev.join(" ");
  set("AA", (v.T === "Sem resposta" ? "Sem resposta ao munícipe nesta distribuição. " : "") + v._evidencia, "regra");
  set("AC", terminada ? "Concluído" : v.T === "Sem resposta" ? "Concluir tratamento e responder ao munícipe" : "Acompanhar até à resolução e encerrar o Edoc", "regra");
  set("AM", iniciais, "regra"); set("AN", "Por confirmar", "regra");
  for (const c of ["I", "J", "K", "L", "M", "N", "U", "Z", "AE", "AJ", "AK"]) if (!(c in v)) set(c, "");
  set("U", terminada ? "" : "Em tratamento", "regra");
  set("Y", v.C, o.C); set("B", v.C, o.C);
  return { v, origem: o, avisos };
}

// ---------------- IA: o que pede leitura ----------------
// tira o que identifica pessoas antes de enviar o texto: nome do reclamante, contactos, NIF, números de porta
export function anonimizar(s, r) {
  let t = String(s || "");
  const nome = r && r.campos["Nome do Reclamante"];
  if (nome && nome.length > 2) for (const p of [nome, ...nome.split(/\s+/).filter((w) => w.length > 3 && !/^(lda|s\.?a\.?|unipessoal)$/i.test(w))]) t = t.split(p).join("[reclamante]");
  return t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").replace(/\b(?:\+351\s?)?[29]\d{2}\s?\d{3}\s?\d{3}\b/g, "[telefone]")
    .replace(/\bNIF:?\s*\d{9}\b/gi, "NIF [..]").replace(/\b(n\.?\s?º|nº|número|n\.)\s*\d+[A-Za-z]?\b(?![-\/])/gi, "n.º [..]")
    .replace(/((?:Rua|Avenida|Av\.|Travessa|Praceta|Largo|Praça|Estrada|Caminho|Alameda|Beco|Viela)\b[^,\n]{2,50}?),?\s+\d{1,4}[A-Za-z]?\b(?![\/\-.]\d)/g, "$1");
}
export function resumoParaIA(r) {
  const L = [`Distribuição: ${r.id} (${r.assunto}); estado ${r.estado}.`];
  if (r.processos.length) L.push(`Processos: ${r.processos.map((p) => `${p.codigo} «${p.assunto}»`).join("; ")}.`);
  if (r.antecedentes.length) L.push(`Antecedentes: ${r.antecedentes.map((a) => `${a.codigo} (${a.assunto})`).join("; ")}.`);
  if (r.registosTexto.trim()) L.push(`Registos associados (texto da tabela, em colunas): ${r.registosTexto.replace(/^\s*Código\s+Assunto.*$/m, "").replace(/\s+/g, " ").trim().slice(0, 900)}`);
  const campos = Object.entries(r.campos).filter(([k]) => !/nome|reclamante|contacto|telefone|email|nif/i.test(k)).map(([k, x]) => `${k}: ${x}`);
  if (campos.length) L.push(`Campos: ${campos.join("; ")}.`);
  L.push("Etapas:");
  r.etapas.forEach((e, i) => {
    if (!e.estado) return;
    const s = servico(e) || (i === 0 || REGISTO.test(e.interveniente) ? "registo" : "outro serviço");
    L.push(`- etapa ${e.n} · ${s}${e.nome ? ` · ${e.nome}` : ""} · ${e.estado}${e.envio ? ` · enviada ${dt(e.envio)}` : ""}${e.notas ? `\n  notas: ${e.notas.replace(/\s+/g, " ")}` : ""}`);
  });
  return anonimizar(L.join("\n"), r).slice(0, 6000);
}
export function promptIA(r, linha) {
  const L = LISTAS, ex = EXEMPLOS.slice(0, 6).map((x) => JSON.stringify({ ...x, AA: String(x.AA || "").slice(0, 170) })).join("\n");
  return `És da Secretaria da Subunidade Orgânica de Conservação (Câmara Municipal de Matosinhos). Preenches o Mapa de Registo RCL a partir do relatório de uma distribuição do eDoc (reclamação, participação ou insistência de um munícipe). Escreve em português de Portugal, de forma objetiva.

REGRAS
- Nunca escrevas nomes de pessoas (munícipes ou funcionários) nem números de porta. Usa os nomes dos serviços.
- Nos campos com lista, usa EXATAMENTE um dos valores da lista, letra a letra. Se não houver dados, usa "Por confirmar".
- C (unidade): sigla da unidade que fica a tratar. Via pública, pavimentos, passeios, pilaretes, tampas, sumidouros, inundações e indemnizações de quedas/danos → DCEPSP. Iluminação pública e E-Redes quando tratado pela USETE → DSETE. Ocupação do espaço público, licenças, praias e sinalização/trânsito tratados pelo licenciamento/trânsito → DGOTDPM. A UIO só regista ocorrências: unidade DCEPSP e "UIO" vai para Z. Unidade já decidida pela regra: ${linha.v.C || "nenhuma, decide tu"}.
- I (natureza): "Insistência" quando pede ponto de situação de um pedido anterior; senão Reclamação, Pedido de informação, Denúncia, etc.
- L: uma frase curta do pedido, sem nomes (máx. 140 caracteres).
- M: rua e freguesia (ex.: "Rua da Amieira, S. Mamede de Infesta"), sem número de porta. O nome do processo CSI costuma dizer a rua. Se a rua não for certa, acrescenta " (por confirmar)"; sem dados, "Por confirmar".
- AK: freguesia da lista; se os dados se contradizem ou faltam, "Por confirmar".
- N: Morosidade / Falta de resposta só se o munícipe se queixar disso; senão "Não aplicável".
- U: estado da situação no terreno (Resolvido só se as notas disserem que foi feito/reparado; então dá a data em R).
- Z: principal entidade de fora que intervém (E-Redes, Indaqua, Indemnizações (DGEPAP), UIO, GCRP…) ou "Nenhum".
- AA: o que foi feito, numa ou duas frases, com datas dd/mm/aaaa (ex.: "Sem resposta ao munícipe nesta distribuição; pedido de ponto de situação do OD/2026/42666."). Não repitas registos associados nem processos.
- AB: só a causa do atraso, em poucas palavras (ex.: "Aguarda parecer técnico"), ou "" se não houver.
- AD: data prevista se um técnico a indicar, senão "".

LISTAS
C: ${L.C.join(" | ")}
I: ${L.I.join(" | ")}
J: ${L.J.join(" | ")}
K (subtipologia; pares já usados no mapa): ${Object.entries(PARES).map(([j, ks]) => `${j} → ${ks.join(" / ")}`).join("; ")}. Outras: ${L.K.filter((k) => !Object.values(PARES).flat().includes(k)).join(" | ")}
N: ${L.N.join(" | ")}
U: ${L.U.join(" | ")}
Z: ${L.Z.join(" | ")}
AJ (equipa operacional): ${L.AJ.join(" | ")}
AK: ${L.AK.join(" | ")}

EXEMPLOS DE LINHAS JÁ FEITAS
${ex}

RELATÓRIO (anonimizado)
${resumoParaIA(r)}

Responde só com JSON: {"C":"","I":"","J":"","K":"","L":"","M":"","N":"","U":"","R":"","Z":"","AA":"","AB":"","AD":"","AJ":"","AK":""}`;
}
// valor da lista igual (sem ligar a acentos/maiúsculas) ou nada
export function daLista(col, x) {
  const l = LISTAS[col]; if (!l) return String(x || "").trim();
  const n = norm(x); return l.find((y) => norm(y) === n) || "";
}
// junta a resposta da IA à linha: só aceita valores das listas; o resto fica assinalado
export function aplicarIA(linha, j) {
  const { v, origem: o, avisos } = linha;
  const put = (c, x) => { if (x) { v[c] = x; o[c] = "ia"; } };
  for (const c of ["I", "J", "K", "N", "U", "Z", "AJ", "AK"]) {
    if (c === "I" && o.I === "regra") continue;
    const x = daLista(c, j[c]);
    if (j[c] && !x) avisos.push(`A IA propôs «${String(j[c]).slice(0, 60)}» na coluna ${c}, que não está na lista do mapa: escolha um valor.`);
    put(c, x);
  }
  if (!v.C) { const x = daLista("C", j.C); put("C", x); v.Y = v.B = v.C; o.Y = o.B = o.C; }
  if (v.J && v.K && v.K !== "Por confirmar" && PARES[v.J] && !PARES[v.J].includes(v.K)) avisos.push(`A subtipologia «${v.K}» ainda não foi usada com «${v.J}» no mapa: confirme se está certa.`);
  const limpa = (s) => anonimizar(String(s || "").replace(/\s+/g, " ").trim());
  put("L", limpa(j.L).slice(0, 200)); put("M", limpa(j.M));
  if (j.AA) { v.AA = `${limpa(j.AA).replace(/\.?$/, ".")} ${v._evidencia}`; o.AA = "ia"; }
  if (j.AB) { v.AB = `${limpa(j.AB).replace(/[.;]$/, "")}; ${v._maior}`; o.AB = "ia"; }
  if (dt(j.R) && v.U === "Resolvido") put("R", dt(j.R));
  if (dt(j.AD)) put("AD", dt(j.AD));
  if (v.U === "Resolvido" && !v.R) avisos.push("Estado da situação «Resolvido» sem data de resolução: ponha a data na coluna R.");
  return linha;
}

// ---------------- copiar para o Excel ----------------
const COLS = COLUNAS.map((c) => c[0]);
export function tsv(v, de, ate) {
  const a = COLS.indexOf(de), b = COLS.indexOf(ate);
  // datas como n.º de série do Excel (dias desde 30/12/1899): é um número inteiro, por isso o Excel não o interpreta
  // pelo idioma de quem cola (dd/mm/aaaa num Excel em inglês fica trocado ou vira texto e dá #VALOR!); a coluna mostra-o como data
  const iso = (x) => { const m = String(x).match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? String(Math.round((Date.UTC(+m[3], +m[2] - 1, +m[1]) - Date.UTC(1899, 11, 30)) / 864e5)) : x; };
  return COLS.slice(a, b + 1).map((c) => { const x = String(c === "B" ? v.C || "" : v[c] ?? "").replace(/[\t\r\n]+/g, " ").trim(); return DATAS.has(c) ? iso(x) : x; }).join("\t");
}
// campos obrigatórios em falta (como a coluna AI do mapa)
export function emFalta(v) { return [...OBRIGATORIAS].filter((c) => !v[c] || v[c] === "Por confirmar" && c !== "C"); }

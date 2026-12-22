import { GROQ_API_KEY, FIREBASE_CONFIG, COL_REUNIOES, COL_FOTOS, EQUIPA as EQUIPA_INICIAL, POWERBI_URL, MAPAS } from "./config.js";
import { MODELOS_OFICIO, modelosRelevantes } from "./modelos-oficio.js";
import { CONTACTOS_BASE } from "./contactos-base.js";
import { MANUAL_BASE, AREAS_MANUAL, procedimentosRelevantes } from "./manual-base.js";
import { lerValor, valorCompleto, fmtEuros, eurosPorExtenso } from "./extenso.js";
import { lerMapa, lerAntigas, lerProprias, tipoMapa, indicadores, ESTADOS, ANO_INICIO, procurar, proximaFatura } from "./mapas-dados.js?v=3";
import { lerRelatorio, montarLinha, promptIA, aplicarIA, tsv, emFalta, COLUNAS, CALCULADAS, DATAS, OBRIGATORIAS, LISTAS as RCL_LISTAS } from "./rcl.js?v=3";
import { lerFatura, candidatos, textoEdoc, avisos as avisosFatura, folhaPropria, juntarProprias, linkCelula, nomeProprio, lerAuto, candidatosEmp, textoAuto, textoAutoPontos } from "./faturas.js?v=3";
const COL_EQUIPA = "kaizen_equipa";
const COL_URGENTES = "kaizen_urgentes";
const COL_MAPAS = "kaizen_mapas";
const COL_REGRAS = "kaizen_regras";
const COL_CONTACTOS = "kaizen_contactos";
const COL_RECADOS = "kaizen_recados";
const COL_TEMAS = "kaizen_temas"; // assuntos a levar à próxima reunião Kaizen
const COL_HORARIO = "kaizen_horario";
const COL_HIST = "kaizen_historico";
const COL_MANUAL = "kaizen_manual";
const COL_DOCS = "kaizen_docs"; // apresentações em PDF do Manual (só para quem tem sessão iniciada)
// Equipa: vem da base de dados (editável na app); enquanto não houver, usa a lista do config.js
let EQUIPA = EQUIPA_INICIAL.map((p) => ({ ...p }));

const FB = "https://www.gstatic.com/firebasejs/10.12.2/";
// Colunas do quadro «Plano de ações» (Kaizen Institute). Reuniões antigas: «A fazer» → Planeado, «Pendente» → Necessário escalar.
const COLS = ["Planeado", "Em curso", "Concluído", "Necessário escalar"];
const COL_VAR = ["--s1", "--s2", "--s3", "--s0"];
const COL_CORES = COL_VAR.map((v) => `var(${v})`);
const COL_ANTIGA = { "A fazer": "Planeado", "Pendente": "Necessário escalar" };
const colNorm = (c) => COL_ANTIGA[c] || (COLS.includes(c) ? c : "Planeado");
const MODELOS_VISAO = ["qwen/qwen3.8-27b", "qwen/qwen3.6-27b", "meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct", "meta-models/muse-spark-open"];
const EST_PRES = { P: "Presente", F: "Falta", J: "Justificada" };

const $ = (id) => document.getElementById(id);


const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const isoData = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const fmt = (s) => { if (!isoData(s)) return s || ""; const [a, m, d] = s.split("-"); return `${d}/${m}/${a}`; };
const fmtCurto = (s) => isoData(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : s || "";
const semanaISO = (s) => { const d = new Date(s + "T12:00:00"); if (isNaN(d)) return ""; d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); const w1 = new Date(d.getFullYear(), 0, 4); return 1 + Math.round(((d - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7); };
const colIdx = (c) => Math.max(0, COLS.indexOf(colNorm(c)));
const emAtraso = (t, ref) => t.coluna !== "Concluído" && isoData(t.prazo) && t.prazo < ref;

const est = { user: null, urgentes: [], mapas: [], reunioes: [], abertaId: null, tab: "presencas", editId: null, fotos: {}, linhas: [], pres: {}, stream: null, temas: [], temasSel: new Set() };
const TIPOS_FOTO = { postits: "quadro de post-its", presencas: "folha de presenças", acoes: "folha de ações", notas: "folha de apontamentos" };
const temFotoDe = (r, k) => !!((r.fotos && r.fotos[k]) || (k === "postits" && r.temFoto));
let fb = null;

/* ---------------- Menu: setas para deslizar quando não cabe ---------------- */
function navSetas() {
  const n = $("mainNav"), w = $("navWrap"); if (!n || !w) return;
  const cabe = n.scrollWidth <= n.clientWidth + 4;
  if (cabe && n.scrollLeft) n.scrollLeft = 0;
  w.classList.toggle("pode-esq", !cabe && n.scrollLeft > 4);
  w.classList.toggle("pode-dir", n.scrollLeft + n.clientWidth < n.scrollWidth - 4);
}
$("navEsq").addEventListener("click", () => { $("mainNav").scrollBy({ left: -$("mainNav").clientWidth * 0.7 }); });
$("navDir").addEventListener("click", () => { $("mainNav").scrollBy({ left: $("mainNav").clientWidth * 0.7 }); });
$("mainNav").addEventListener("scroll", navSetas, { passive: true });
// roda do rato por cima do menu: desliza para o lado
$("mainNav").addEventListener("wheel", (e) => { const n = $("mainNav"); if (n.scrollWidth > n.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); n.scrollLeft += e.deltaY; } }, { passive: false });
window.addEventListener("resize", navSetas);
new MutationObserver(navSetas).observe($("mainNav"), { attributes: true, attributeFilter: ["hidden"] });

/* ---------------- Vistas ---------------- */
const VISTAS = ["vLogin", "vConfig", "vPainel", "vReuniao", "vRegistar", "vImprimir", "vEquipa", "vRelatorio", "vPowerBI", "vDiario", "vMapas", "vOficios", "vRegras", "vManual", "vContactos", "vHorario", "vMapaPainel", "vFerramentas"];
function mostrar(v) {
  for (const id of VISTAS) $(id).hidden = id !== v;
  $("fab").hidden = v !== "vPainel";
  $("btnNovaTop").hidden = v !== "vPainel";
  $("btnSair").hidden = !est.user;
  $("btnFundo").hidden = !est.user;
  $("btnOrg").hidden = !est.user;
  $("btnNeve").hidden = !est.user || !epocaNeve();
  $("mainNav").hidden = !est.user || v === "vLogin" || v === "vConfig";
  const sec = { vEquipa: "vPainel", vRelatorio: "vPainel", vReuniao: "vPainel", vRegistar: "vPainel", vImprimir: "vPainel", vMapaPainel: "vMapas" }[v] || v;
  document.querySelectorAll("#mainNav .nav-b").forEach((b) => b.classList.toggle("on", b.dataset.v === sec));
  { const on = document.querySelector("#mainNav .nav-b.on"); if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" }); setTimeout(navSetas, 300); }
  if (v !== "vRegistar") pararCamera();
  window.scrollTo(0, 0);
  if (v === "vPainel") tutorialTemas();
}
// Tutorial dos assuntos e do registo da reunião: aparece uma vez à chefia (Cristina Delca) quando abre as Reuniões Kaizen.
// Fica marcado como visto na base de dados (pelo resumo do email), para não voltar a aparecer noutro aparelho.
const COL_VISTOS = "kaizen_vistos";
let tutTemasFeito = false;
async function tutorialTemas() {
  if (tutTemasFeito || !est.user || !fb || !est.assina || est.admin) return;
  tutTemasFeito = true;
  try {
    const h = await hashEmailCurto(est.user.email);
    const r = fb.D.ref(fb.db, `${COL_VISTOS}/${h}/tutorialTemas`);
    if ((await fb.D.get(r)).val()) return;
    const ajuda = document.querySelector(".temas-ajuda");
    $("dlgTutTemasCorpo").innerHTML = ajuda ? [...ajuda.children].filter((e) => e.tagName !== "SUMMARY").map((e) => e.outerHTML).join("") : "";
    const d = $("dlgTutTemas");
    d.addEventListener("close", () => {
      fb.D.set(r, new Date().toISOString()).catch(() => {});
      if (d.returnValue === "ver") { mostrar("vPainel"); setTimeout(() => { const p = document.querySelector(".temas-panel"); if (p) p.scrollIntoView({ behavior: "smooth", block: "start" }); }, 200); }
    }, { once: true });
    if (!d.open) { d.showModal(); d.querySelector(".dlg-in").scrollTop = 0; }
  } catch { tutTemasFeito = false; }
}
async function hashEmailCurto(e) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(e || "").trim().toLowerCase()));
  return [...new Uint8Array(b)].slice(0, 12).map((x) => x.toString(16).padStart(2, "0")).join("");
}

/* ---------------- Instalar (PWA) ---------------- */
let pedidoInstalar = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); pedidoInstalar = e; $("btnInstalar").hidden = false; });
window.addEventListener("appinstalled", () => { $("btnInstalar").hidden = true; pedidoInstalar = null; });
$("btnInstalar").addEventListener("click", async () => {
  if (!pedidoInstalar) return;
  pedidoInstalar.prompt();
  await pedidoInstalar.userChoice.catch(() => null);
  pedidoInstalar = null; $("btnInstalar").hidden = true;
});
const instalada = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
try { if (ios && !instalada && !localStorage.getItem("kz-ios-ok")) $("iosHint").hidden = false; } catch {}
$("iosFechar").addEventListener("click", () => { $("iosHint").hidden = true; try { localStorage.setItem("kz-ios-ok", "1"); } catch {} });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

/* ---------------- Firebase ---------------- */
async function iniciarFirebase() {
  if (!FIREBASE_CONFIG.apiKey || !FIREBASE_CONFIG.projectId) { mostrar("vConfig"); return; }
  const [appM, authM, dbM] = await Promise.all([import(FB + "firebase-app.js"), import(FB + "firebase-auth.js"), import(FB + "firebase-database.js")]);
  const app = appM.initializeApp(FIREBASE_CONFIG);
  fb = { auth: authM.getAuth(app), db: dbM.getDatabase(app), A: authM, D: dbM };
  fb.A.getRedirectResult(fb.auth).catch((e) => { $("loginStatus").textContent = msgErroLogin(e); $("loginStatus").className = "status err"; });
  // Só entram as contas Google da equipa (lista CONTAS, guardada como hash do email): as outras saem logo.
  const hashEmail = async (e) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(e).trim().toLowerCase())))].map((b) => b.toString(16).padStart(2, "0")).join("");
  fb.A.onAuthStateChanged(fb.auth, async (u) => {
    est.user = null; est.assina = false; est.admin = false; est.conta = ""; mostrarQuemSou(); neveAplicar();
    $("btnMestreAbrir").hidden = true;
    if (!u) { chatLimparUI(); fecharMestre(); aplicarFundo(""); carregarFixados(); carregarOrdem(); mostrar("vLogin"); return; }
    let c = null;
    try { c = u.email ? CONTAS[await hashEmail(u.email)] : null; } catch {}
    if (fb.auth.currentUser !== u) return;
    if (!c) {
      $("loginStatus").textContent = `A conta ${u.email || ""} não tem acesso a esta aplicação. Entre com a conta Google registada na equipa.`;
      $("loginStatus").className = "status err";
      try { await fb.A.signOut(fb.auth); } catch {}
      mostrar("vLogin"); return;
    }
    $("loginStatus").textContent = "";
    est.user = u; est.conta = c.nome; est.admin = !!c.admin; est.assina = !!(c.assina || c.admin);
    mostrarQuemSou(); neveAplicar();
    try { localStorage.setItem("kz-urg-por", c.nome); } catch {}
    if ($("urgPor") && [...$("urgPor").options].some((o) => o.value === c.nome)) $("urgPor").value = c.nome;
    $("btnMestreAbrir").hidden = false; olaMestre();
    if ($("vLogin").hidden === false || $("vConfig").hidden === false || VISTAS.every((v) => $(v).hidden)) abrirDiario();
    subscrever();
    setTimeout(tutorialTemas, 1500); // tutorial da chefia: aparece logo ao abrir a app
    if (est.urgentes) desenharUrgentes();
    desenharHist();
    carregarFundo(); carregarFixados(); carregarOrdem();
    // limpeza: o leitor do Spotify foi retirado; apaga o login que tenha ficado guardado
    spLimpar();
  });
}
function msgErroLogin(e) {
  const c = (e && e.code) || "";
  if (c.includes("unauthorized-domain")) return "Este endereço ainda não está autorizado no Firebase (Authentication > Settings > Authorized domains).";
  if (c.includes("popup-closed")) return "A janela de login foi fechada antes de terminar.";
  return "Não foi possível entrar. Tente outra vez.";
}
$("btnLogin").addEventListener("click", async () => {
  if (!fb) return;
  const prov = new fb.A.GoogleAuthProvider();
  $("loginStatus").textContent = "A abrir o login…"; $("loginStatus").className = "status";
  try { await fb.A.signInWithPopup(fb.auth, prov); }
  catch (e) {
    if (String(e.code).includes("popup-blocked") || String(e.code).includes("operation-not-supported")) { await fb.A.signInWithRedirect(fb.auth, prov); return; }
    $("loginStatus").textContent = msgErroLogin(e); $("loginStatus").className = "status err";
  }
});
$("btnSair").addEventListener("click", () => fb && fb.A.signOut(fb.auth));

let pararSub = null;
function subscrever() {
  if (pararSub) return;
  const { D, db } = fb;
  D.onValue(D.ref(db, COL_EQUIPA), (snap) => {
    const v = snap.val();
    if (v) EQUIPA = Object.entries(v).filter(([, p]) => p && p.ativo !== false).map(([mec, p]) => ({ mec, nome: p.nome || "", ordem: p.ordem ?? 999 }))
      .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, "pt"));
    est.equipaBD = v || null;
    desenharPainel();
    if (!$("vEquipa").hidden) desenharEquipa();
  }, () => {});
  D.onValue(D.ref(db, COL_MAPAS), (snap) => {
    const v = snap.val() || {};
    est.mapas = Object.entries(v).map(([id, m]) => ({ id, ...m }));
    // nome novo pedido pela equipa: «Paragens / Abrigos» passou a «Concessão Mobiliário Urbano»
    est.mapas.filter((m) => /^\s*paragens\s*\/\s*abrigos\s*$/i.test(m.nome || "")).forEach((m) => {
      m.nome = "Concessão Mobiliário Urbano"; D.update(D.ref(db, `${COL_MAPAS}/${m.id}`), { nome: m.nome }).catch(() => {}); });
    desenharMapas();
  }, () => { $("mapasStatus").textContent = "Não consegui ler os mapas."; $("mapasStatus").className = "status err"; });
  const lerLista = (col, chave, depois) => D.onValue(D.ref(db, col), (snap) => {
    est[chave] = Object.entries(snap.val() || {}).map(([id, r]) => ({ id, ...r })).filter((r) => r && typeof r === "object");
    depois();
  }, () => {});
  lerLista(COL_CONTACTOS, "contactos", () => desenharContactos());
  lerLista(COL_RECADOS, "recados", () => desenharEquipaHoje());
  lerLista(COL_TEMAS, "temas", () => { desenharTemas(); if (!$("vRegistar").hidden) desenharTemasReg(); });
  D.onValue(D.query(D.ref(db, COL_HIST), D.limitToLast(2000)), (snap) => { est.hist = Object.entries(snap.val() || {}).map(([id, h]) => ({ id, ...h })); desenharHist(); avisosDoHistorico(est.hist); }, () => {});
  lerLista(COL_MANUAL, "manualBD", () => desenharManual());
  D.onValue(D.ref(db, COL_HORARIO), (snap) => { const v = snap.val() || {}; est.horario = { equipas: v.equipas || {}, dias: v.dias || {} }; desenharHorario(); desenharEquipaHoje(); }, () => {});
  D.onValue(D.ref(db, COL_REGRAS), (snap) => {
    const v = snap.val() || {};
    est.regras = Object.entries(v).map(([id, r]) => ({ id, ...r })).filter((r) => r && r.texto);
    desenharRegras();
  }, () => { $("regrasStatus").textContent = "Não consegui ler as regras."; $("regrasStatus").className = "status err"; });
  D.onValue(D.ref(db, COL_URGENTES), (snap) => {
    const v = snap.val() || {};
    est.urgentes = Object.entries(v).map(([id, u]) => ({ id, ...u, ...(u && u.situacao === DEVOLVIDO_ANTIGO ? { situacao: DEVOLVIDO } : {}) }));
    verificarAvisos(est.urgentes);
    desenharUrgentes();
    if (abrirPendente) { abrirPendente = false; abrirDiario("Ofício por assinar"); history.replaceState(null, "", location.pathname); }
  }, () => { $("urgStatus").textContent = "Não consegui ler os Edocs urgentes."; $("urgStatus").className = "status err"; });
  pararSub = D.onValue(D.ref(db, COL_REUNIOES), (snap) => {
    const v = snap.val() || {};
    est.reunioes = Object.keys(v).map((id) => ({ id, ...v[id], tarefas: Object.entries(v[id].tarefas || {}).map(([k, t]) => ({ ...t, coluna: colNorm(t && t.coluna), _k: k })), presencas: v[id].presencas || {} }))
      .sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
    desenharPainel();
    if (!$("vReuniao").hidden) { if (reuniaoAberta()) desenharReuniao(); else mostrar("vPainel"); }
  }, (e) => {
    $("meetList").innerHTML = `<p class="empty">${String(e.code || e.message).includes("permission") ? "Sem permissão para ler as reuniões. Confirme as regras da base de dados." : "Não consegui ligar aos dados. Verifique a internet."}</p>`;
  });
}

/* ---------------- Painel ---------------- */
// Equipa de cada reunião: guardada com a reunião (quem fazia parte nessa altura). Reuniões antigas sem essa
// informação usam a equipa atual mais quem tenha presença registada nelas.
function nomesConhecidos() {
  const m = {};
  EQUIPA_INICIAL.forEach((p) => (m[p.mec] = p.nome));
  Object.entries(est.equipaBD || {}).forEach(([mec, p]) => { if (p && p.nome) m[mec] = p.nome; });
  est.reunioes.forEach((r) => (r.equipa || []).forEach((p) => { if (p && p.mec && !m[p.mec]) m[p.mec] = p.nome; }));
  EQUIPA.forEach((p) => (m[p.mec] = p.nome));
  return m;
}
function equipaDe(r) {
  if (Array.isArray(r.equipa) && r.equipa.length) return r.equipa;
  const nomes = nomesConhecidos(), l = EQUIPA.map((p) => ({ mec: p.mec, nome: p.nome }));
  Object.keys(r.presencas || {}).forEach((mec) => { if (!l.some((p) => p.mec === mec)) l.push({ mec, nome: nomes[mec] || mec }); });
  return l;
}
function equipaDoConjunto(rs) {
  const vistos = new Map();
  EQUIPA.forEach((p) => { if (rs.some((r) => equipaDe(r).some((q) => q.mec === p.mec))) vistos.set(p.mec, p); });
  rs.forEach((r) => equipaDe(r).forEach((p) => { if (!vistos.has(p.mec)) vistos.set(p.mec, { ...p, saiu: !EQUIPA.some((q) => q.mec === p.mec) }); }));
  const l = [...vistos.values()];
  return l.length ? l : EQUIPA;
}
const contaPres = (r) => equipaDe(r).filter((p) => r.presencas[p.mec] === "P").length;
const tamEq = (r) => equipaDe(r).length;
const marcada = (r) => Object.keys(r.presencas || {}).length > 0;

/* Ano em consulta: o painel mostra um ano de cada vez (o histórico dos anos anteriores fica consultável) */
const anoAtual = () => String(new Date().getFullYear());
const anosDisponiveis = () => [...new Set([anoAtual(), ...est.reunioes.map((r) => String(r.data || "").slice(0, 4)).filter((a) => /^\d{4}$/.test(a))])].sort().reverse();
const doAno = () => est.reunioes.filter((r) => String(r.data || "").startsWith(est.ano || anoAtual()));
function desenharAnos() {
  const anos = anosDisponiveis();
  if (!est.ano || !anos.includes(est.ano)) est.ano = anos.includes(anoAtual()) && (doAnoDe(anoAtual()).length || anos.length === 1) ? anoAtual() : anos.find((a) => doAnoDe(a).length) || anoAtual();
  $("anos").innerHTML = anos.map((a) => `<button type="button" class="ano" data-ano="${a}" aria-pressed="${a === est.ano}">${a}${a === anoAtual() ? "" : " · arquivo"}</button>`).join("");
  $("anoAviso").hidden = est.ano === anoAtual();
  $("anoAviso").textContent = `Está a ver o arquivo de ${est.ano}. As reuniões novas ficam em ${anoAtual()}.`;
}
const doAnoDe = (a) => est.reunioes.filter((r) => String(r.data || "").startsWith(a));
$("anos").addEventListener("click", (e) => { const b = e.target.closest("[data-ano]"); if (b) { est.ano = b.dataset.ano; desenharPainel(); } });

function desenharPainel() {
  desenharAnos();
  const ref = hoje();
  const ult = doAno()[0];
  const ts = ult ? ult.tarefas : [];
  $("tAbertas").textContent = ts.filter((t) => t.coluna !== "Concluído").length;
  $("tAtraso").textContent = ts.filter((t) => emAtraso(t, ref)).length;
  const comPres = doAno().filter(marcada);
  $("tPresenca").textContent = comPres.length ? Math.round((comPres.reduce((s, r) => s + contaPres(r), 0) / comPres.reduce((s, r) => s + tamEq(r), 0)) * 100) + "%" : "–";
  $("tReunioes").textContent = doAno().length;

  // Tarefas por fechar da última reunião, com troca rápida de estado
  const abertas = ult ? ult.tarefas.filter((t) => t.coluna !== "Concluído").sort((a, b) => (emAtraso(b, ref) - emAtraso(a, ref)) || String(a.prazo || "9").localeCompare(String(b.prazo || "9"))) : [];
  $("tarefasSub").textContent = ult ? `da reunião de ${fmt(ult.data)}` : "";
  $("tReunioesL").textContent = `Reuniões em ${est.ano}`;
  $("tarefasLista").innerHTML = abertas.length ? abertas.map((t) => `<div class="tarefa-row"><div class="tr-main"><b>${esc(t.tarefa)}</b><div class="meta">${t.responsavel ? `<span class="chip">${esc(t.responsavel)}</span>` : ""}${t.prazo ? `<span class="chip ${emAtraso(t, ref) ? "late" : ""}">${emAtraso(t, ref) ? "Atrasada · " : "Até "}${esc(fmt(t.prazo))}</span>` : ""}</div></div>${botoesEstado(ult, t)}</div>`).join("") : `<p class="empty">${ult ? "Tudo concluído." : "Sem tarefas ainda."}</p>`;

  $("meetList").innerHTML = doAno().length ? doAno().map((r) => {
    const t = r.tarefas, ab = t.filter((x) => x.coluna !== "Concluído").length, at = t.filter((x) => emAtraso(x, ref)).length;
    return `<button class="meet" type="button" data-id="${esc(r.id)}">
      <div><div class="d">${esc(fmt(r.data))}</div><div class="w">${r.semana ? "Semana " + esc(r.semana) : ""}</div></div>
      <div class="info">${marcada(r) ? `<span class="chip ok">${contaPres(r)}/${tamEq(r)} presentes</span>` : ""}<span class="chip">${t.length} post-its</span>${ab ? `<span class="chip">${ab} por fechar</span>` : ""}${at ? `<span class="chip late">${at} em atraso</span>` : ""}${r.notas ? `<span class="chip">apontamentos</span>` : ""}${Object.keys(TIPOS_FOTO).some((k) => temFotoDe(r, k)) ? `<span class="chip">fotos</span>` : ""}</div>
      <span class="go" aria-hidden="true">Abrir</span></button>`;
  }).join("") : `<p class="empty">Ainda não há reuniões. Depois da reunião, carregue em «Registar reunião».</p>`;

  // Mapa de presenças (como a folha em papel, com a coluna Total)
  const rs = [...doAno()].filter(marcada).reverse().slice(-12);
  $("mapaSub").textContent = rs.length === 1 ? "1 reunião" : rs.length ? `últimas ${rs.length} reuniões` : "";
  $("mapa").innerHTML = rs.length ? `<table class="mapa"><thead><tr><th>N.º Mec.</th><th>Nome</th>${rs.map((r) => `<th class="c">${esc(fmtCurto(r.data))}</th>`).join("")}<th class="c">Total</th></tr></thead><tbody>${
    equipaDoConjunto(rs).map((p) => `<tr><td class="num">${esc(p.mec)}</td><td>${esc(p.nome)}${p.saiu ? ' <span class="chip none">saiu</span>' : ""}</td>${rs.map((r) => { const v = r.presencas[p.mec]; return `<td class="c"><span class="mk ${v || ""}" title="${esc(EST_PRES[v] || "sem registo")}">${v || "·"}</span></td>`; }).join("")}<td class="c"><b>${rs.filter((r) => r.presencas[p.mec] === "P").length}</b></td></tr>`).join("")
  }<tr><td></td><td><b>Presentes</b></td>${rs.map((r) => `<td class="c"><b>${contaPres(r)}</b></td>`).join("")}<td></td></tr></tbody></table>` : `<p class="empty">As presenças aparecem aqui quando registar a primeira reunião.</p>`;
  desenharIndicadores();
}
/* ---------------- Indicadores (estilo Power BI) ---------------- */
const graficos = {};
function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function tabelaHTML(cab, linhas) { return `<table><thead><tr>${cab.map((c, i) => `<th${i ? ' class="num"' : ""}>${esc(c)}</th>`).join("")}</tr></thead><tbody>${linhas.map((l) => `<tr>${l.map((v, i) => `<td${i ? ' class="num"' : ""}>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`; }
function legendaEstados(id) { $(id).innerHTML = COLS.map((c, i) => `<span><i class="sw" style="background:${COL_CORES[i]}"></i>${esc(c)}</span>`).join(""); }
function desenharGrafico(id, cfg) {
  if (!window.Chart) return;
  Chart.defaults.font.family = "'Public Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";
  if (graficos[id]) graficos[id].destroy();
  graficos[id] = new Chart($(id), cfg);
}
function baseOpcoes(extra = {}) {
  const txt = cssVar("--muted"), grid = cssVar("--grid");
  return {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: "nearest", intersect: true },
    plugins: { legend: { display: false }, tooltip: { backgroundColor: cssVar("--surface"), titleColor: cssVar("--ink"), bodyColor: cssVar("--ink"), borderColor: grid, borderWidth: 1, padding: 10 } },
    scales: {
      x: { grid: { display: false }, ticks: { color: txt, font: { size: 12 } }, border: { color: grid } },
      y: { beginAtZero: true, grid: { color: grid }, ticks: { color: txt, precision: 0, font: { size: 12 } }, border: { display: false } }
    },
    ...extra
  };
}
function desenharIndicadores() {
  const sur = cssVar("--surface");
  const cores = COL_VAR.map((v) => cssVar(v));
  const rs = [...doAno()].reverse().slice(-12);
  const ref = hoje();
  // 1. Estado das tarefas por reunião (barras empilhadas)
  legendaEstados("lgEstados");
  desenharGrafico("chEstados", {
    type: "bar",
    data: { labels: rs.map((r) => fmtCurto(r.data)), datasets: COLS.map((c, i) => ({ label: c, data: rs.map((r) => r.tarefas.filter((t) => colIdx(t.coluna) === i).length), backgroundColor: cores[i], borderColor: sur, borderWidth: { top: 2 }, borderSkipped: false, borderRadius: 4, maxBarThickness: 36 })) },
    options: baseOpcoes({ scales: { ...baseOpcoes().scales, x: { ...baseOpcoes().scales.x, stacked: true }, y: { ...baseOpcoes().scales.y, stacked: true } } })
  });
  $("tbEstados").innerHTML = tabelaHTML(["Reunião", ...COLS], rs.map((r) => [fmt(r.data), ...COLS.map((c, i) => r.tarefas.filter((t) => colIdx(t.coluna) === i).length)]));

  // 2. Presença por reunião (%)
  const rp = rs.filter(marcada);
  desenharGrafico("chPresReu", {
    type: "bar",
    data: { labels: rp.map((r) => fmtCurto(r.data)), datasets: [{ label: "Presença", data: rp.map((r) => Math.round((contaPres(r) / tamEq(r)) * 100)), backgroundColor: cores[1], borderRadius: 4, borderSkipped: "start", maxBarThickness: 36 }] },
    options: baseOpcoes({ plugins: { ...baseOpcoes().plugins, tooltip: { ...baseOpcoes().plugins.tooltip, callbacks: { label: (c) => ` ${c.parsed.y}% (${contaPres(rp[c.dataIndex])} de ${tamEq(rp[c.dataIndex])})` } } }, scales: { ...baseOpcoes().scales, y: { ...baseOpcoes().scales.y, max: 100, ticks: { ...baseOpcoes().scales.y.ticks, callback: (v) => v + "%" } } } })
  });
  $("tbPresReu").innerHTML = tabelaHTML(["Reunião", "Presentes", "%"], rp.map((r) => [fmt(r.data), `${contaPres(r)} de ${tamEq(r)}`, Math.round((contaPres(r) / tamEq(r)) * 100) + "%"]));

  // 3. Tarefas por responsável (última reunião, empilhado por estado)
  const ult = doAno()[0];
  const ts = ult ? ult.tarefas : [];
  $("subResp").textContent = ult ? `reunião de ${fmt(ult.data)}` : "";
  const nomes = [...new Set(ts.map((t) => (t.responsavel || "").trim() || "Sem responsável"))].sort((a, b) => ts.filter((t) => ((t.responsavel || "").trim() || "Sem responsável") === b).length - ts.filter((t) => ((t.responsavel || "").trim() || "Sem responsável") === a).length);
  const conta = (n, i) => ts.filter((t) => ((t.responsavel || "").trim() || "Sem responsável") === n && colIdx(t.coluna) === i).length;
  legendaEstados("lgResp");
  desenharGrafico("chResp", {
    type: "bar",
    data: { labels: nomes, datasets: COLS.map((c, i) => ({ label: c, data: nomes.map((n) => conta(n, i)), backgroundColor: cores[i], borderColor: sur, borderWidth: { right: 2 }, borderSkipped: false, borderRadius: 4, maxBarThickness: 26 })) },
    options: baseOpcoes({ indexAxis: "y", scales: { x: { ...baseOpcoes().scales.y, stacked: true }, y: { ...baseOpcoes().scales.x, stacked: true } } })
  });
  $("tbResp").innerHTML = tabelaHTML(["Responsável", ...COLS, "Em atraso"], nomes.map((n) => [n, ...COLS.map((c, i) => conta(n, i)), ts.filter((t) => ((t.responsavel || "").trim() || "Sem responsável") === n && emAtraso(t, ref)).length]));

  // 4. Assiduidade por pessoa (%)
  const tot = doAno().filter(marcada);
  const eqA = equipaDoConjunto(tot);
  const deles = (p) => tot.filter((r) => equipaDe(r).some((q) => q.mec === p.mec));
  const pct = eqA.map((p) => { const d = deles(p); return d.length ? Math.round((d.filter((r) => r.presencas[p.mec] === "P").length / d.length) * 100) : 0; });
  desenharGrafico("chPresPes", {
    type: "bar",
    data: { labels: eqA.map((p) => p.nome + (p.saiu ? " (saiu)" : "")), datasets: [{ label: "Assiduidade", data: pct, backgroundColor: cores[3], borderRadius: 4, borderSkipped: "start", maxBarThickness: 22 }] },
    options: baseOpcoes({ indexAxis: "y", plugins: { ...baseOpcoes().plugins, tooltip: { ...baseOpcoes().plugins.tooltip, callbacks: { label: (c) => ` ${c.parsed.x}% (${deles(eqA[c.dataIndex]).filter((r) => r.presencas[eqA[c.dataIndex].mec] === "P").length} de ${deles(eqA[c.dataIndex]).length} reuniões)` } } }, scales: { x: { ...baseOpcoes().scales.y, max: 100, ticks: { ...baseOpcoes().scales.y.ticks, callback: (v) => v + "%" } }, y: { ...baseOpcoes().scales.x } } })
  });
  $("tbPresPes").innerHTML = tabelaHTML(["Pessoa", "Presenças", "%"], eqA.map((p, i) => [p.nome + (p.saiu ? " (saiu)" : ""), `${deles(p).filter((r) => r.presencas[p.mec] === "P").length} de ${deles(p).length}`, pct[i] + "%"]));
}
window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { if (!$("vPainel").hidden) desenharIndicadores(); });

$("meetList").addEventListener("click", (e) => { const b = e.target.closest("[data-id]"); if (b) abrirReuniao(b.dataset.id); });

/* ---------------- Mudar o estado de uma tarefa ---------------- */
const CURTO = { "Planeado": "Planeado", "Em curso": "Em curso", "Concluído": "Concluído", "Necessário escalar": "Escalar" };
const botoesEstado = (r, t) => `<div class="estado" role="group" aria-label="Estado da tarefa">${COLS.map((c, i) =>
  `<button type="button" class="e${i}" data-r="${esc(r.id)}" data-k="${esc(t._k)}" data-col="${esc(c)}" aria-pressed="${t.coluna === c}">${esc(CURTO[c])}</button>`).join("")}</div>`;
async function mudarEstado(rid, k, col, btn) {
  const grupo = btn.closest(".estado");
  grupo.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
  try { await fb.D.update(fb.D.ref(fb.db, `${COL_REUNIOES}/${rid}/tarefas/${k}`), { coluna: col, estadoPor: est.user.email || "", estadoEm: new Date().toISOString() }); }
  catch { grupo.insertAdjacentHTML("afterend", `<p class="status err">Não consegui mudar o estado. Verifique a internet.</p>`); }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".estado button[data-k]");
  if (b && b.getAttribute("aria-pressed") !== "true") mudarEstado(b.dataset.r, b.dataset.k, b.dataset.col, b);
});

/* ---------------- Uma reunião ---------------- */
const reuniaoAberta = () => est.reunioes.find((r) => r.id === est.abertaId) || null;
function abrirReuniao(id, tab) { est.abertaId = id; if (tab) est.tab = tab; esconderConfirm(); desenharReuniao(); mostrar("vReuniao"); }
function desenharReuniao() {
  const r = reuniaoAberta(); if (!r) return;
  const ref = hoje(), ts = r.tarefas;
  $("rTitulo").textContent = `Reunião de ${fmt(r.data)}`;
  $("rSub").textContent = [r.semana ? `Semana ${r.semana}` : "", r.criadoPor ? `registada por ${r.criadoPor}` : ""].filter(Boolean).join(" · ");
  document.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === est.tab)));
  document.querySelectorAll(".tabpane").forEach((p) => (p.hidden = p.dataset.pane !== est.tab));

  // Presenças
  $("pPresencas").innerHTML = (marcada(r) ? `<p class="muted">${contaPres(r)} de ${tamEq(r)} presentes.</p>` : `<p class="empty">As presenças desta reunião não foram registadas. Use «Editar» para as marcar.</p>`) +
    equipaDe(r).map((p) => { const v = r.presencas[p.mec]; return `<div class="pres-row"><span class="m">${esc(p.mec)}</span><span>${esc(p.nome)}</span><span class="st ${v || "N"}">${esc(EST_PRES[v] || "—")}</span></div>`; }).join("") +
    (r.convidados ? `<p><strong>Convidados:</strong> ${esc(r.convidados)}</p>` : "") + blocoFoto(r, "presencas");

  // Post-its
  $("board").innerHTML = COLS.map((c, ci) => {
    const l = ts.filter((t) => colIdx(t.coluna) === ci);
    return `<div class="col"><div class="col-h" style="border-bottom-color:${COL_CORES[ci]}"><span>${esc(c)}</span><span class="c">${l.length}</span></div><div class="col-b">${
      l.length ? l.map((t) => { const at = emAtraso(t, ref); return `<div class="card"><div class="t">${esc(t.tarefa)}</div><div class="meta">${t.responsavel ? `<span class="chip">${esc(t.responsavel)}</span>` : `<span class="chip none">sem responsável</span>`}${t.prazo ? `<span class="chip ${at ? "late" : t.coluna === "Concluído" ? "ok" : ""}">${at ? "Atrasada · " : "Até "}${esc(fmt(t.prazo))}</span>` : ""}</div>${botoesEstado(r, t)}</div>`; }).join("") : `<div class="empty">Sem post-its</div>`
    }</div></div>`;
  }).join("");
  $("fotoPostits").innerHTML = blocoFoto(r, "postits");

  // Folha de ações
  const ord = [...ts].sort((a, b) => colIdx(a.coluna) - colIdx(b.coluna));
  $("pAcoes").innerHTML = ord.length ? `<div class="scroll"><table><thead><tr><th class="num">N.º</th><th>O que fazer</th><th>Responsável</th><th>Prazo</th><th>Estado</th></tr></thead><tbody>${
    ord.map((t, i) => `<tr><td class="num">${i + 1}</td><td>${esc(t.tarefa)}</td><td>${esc(t.responsavel)}</td><td>${esc(fmt(t.prazo))}${emAtraso(t, ref) ? ' <span class="chip late">atraso</span>' : ""}</td><td>${botoesEstado(r, t)}</td></tr>`).join("")
  }</tbody></table></div>` : `<p class="empty">Sem tarefas registadas.</p>`;
  $("pAcoes").innerHTML += blocoFoto(r, "acoes");

  // Apontamentos
  const temasR = (est.temas || []).filter((t) => t.reuniao === r.id);
  $("pNotas").innerHTML = (temasR.length ? `<h3 class="h3">Assuntos abordados</h3><ul class="temas-feitos">${temasR.map((t) => `<li>${esc(t.texto)} <span class="tema-m">${esc(t.por || "")}</span></li>`).join("")}</ul>` : "") + (r.notas ? `<p class="notes">${esc(r.notas)}</p>` : `<p class="empty">Sem apontamentos. Use «Editar» para os escrever.</p>`) + blocoFoto(r, "notas");
  document.querySelectorAll("details[data-foto]").forEach((d) => d.addEventListener("toggle", () => { if (d.open) carregarFoto(r.id, d.dataset.foto, d.querySelector(".fbox")); }, { once: true }));
}
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => { est.tab = b.dataset.tab; desenharReuniao(); }));
$("btnVoltar3").addEventListener("click", () => mostrar("vPainel"));

function blocoFoto(r, k) {
  return temFotoDe(r, k) ? `<details data-foto="${k}" class="foto-orig"><summary>Ver a foto original ${k === "postits" ? "do" : "da"} ${esc(TIPOS_FOTO[k])}</summary><div class="fbox status">A carregar…</div></details>` : "";
}
async function carregarFoto(id, k, box) {
  if (!box) return;
  try {
    const d = await fb.D.get(fb.D.ref(fb.db, COL_FOTOS + "/" + id));
    const v = d.exists() ? d.val() : {};
    const img = String((k === "postits" ? v.postits || v.img : v[k]) || "");
    box.outerHTML = img.startsWith("data:image/") ? `<img class="photo" src="${esc(img)}" alt="Foto do quadro de post-its">` : `<p class="status">Foto não encontrada.</p>`;
  } catch { box.textContent = "Não consegui carregar a foto."; }
}

function esconderConfirm() { $("confirmBox").hidden = true; $("confirmBox").innerHTML = ""; }
$("btnApagar").addEventListener("click", () => {
  const r = reuniaoAberta(); if (!r) return;
  const box = $("confirmBox"); box.hidden = false;
  box.innerHTML = `<div class="confirm"><span>Apagar a reunião de <strong>${esc(fmt(r.data))}</strong> com presenças, post-its e apontamentos? Não dá para desfazer.</span><button class="btn small danger" id="cSim" type="button">Apagar</button><button class="btn small" id="cNao" type="button">Cancelar</button></div>`;
  $("cNao").onclick = esconderConfirm;
  $("cSim").onclick = async () => {
    try { await fb.D.remove(fb.D.ref(fb.db, COL_REUNIOES + "/" + r.id)); await fb.D.remove(fb.D.ref(fb.db, COL_FOTOS + "/" + r.id)).catch(() => {}); est.abertaId = null; mostrar("vPainel"); }
    catch { box.innerHTML = `<div class="confirm">Não consegui apagar. Verifique a ligação.</div>`; }
  };
});

/* ---------------- Imprimir ---------------- */
const CAB = (titulo) => `<div class="sh-head"><img src="icons/logo-matosinhos.png" alt="Câmara Municipal de Matosinhos"><div class="sh-title"><b>${titulo}</b><span>Subunidade Orgânica da Conservação — Secretaria</span></div><img src="icons/logo-kaizen.png" alt="Kaizen Institute"></div>`;
function abrirImprimir() {
  const r = reuniaoAberta(); if (!r) return;
  const ts = r.tarefas;
  const meta = `<div class="sh-meta"><span>Data: <b>${esc(fmt(r.data))}</b></span><span>Semana n.º: <b>${esc(r.semana ?? "")}</b></span></div>`;
  $("folhaPres").innerHTML = CAB("Reunião Kaizen — Presenças") + meta +
    `<table class="sh-table"><thead><tr><th class="c" style="width:22mm">N.º Mec.</th><th>Nome</th><th style="width:40mm">Presença</th></tr></thead><tbody>${
      equipaDe(r).map((p) => `<tr><td class="c">${esc(p.mec)}</td><td>${esc(p.nome)}</td><td>${esc(EST_PRES[r.presencas[p.mec]] || "")}</td></tr>`).join("")
    }<tr><td></td><td><b>Presentes</b></td><td><b>${contaPres(r)} de ${tamEq(r)}</b></td></tr></tbody></table>` +
    (r.convidados ? `<div class="sh-notes"><b>Convidados</b><div class="box" style="min-height:0">${esc(r.convidados)}</div></div>` : "") +
    `<div class="sh-notes"><b>Apontamentos da reunião</b><div class="box" style="min-height:90mm">${esc(r.notas || "")}</div></div>`;
  const ord = [...ts].sort((a, b) => colIdx(a.coluna) - colIdx(b.coluna));
  const hj = hoje();
  const linhas = ord.map((t, i) => `<tr><td class="c">${i + 1}</td><td>${esc(t.tarefa)}</td><td>${esc(t.responsavel)}</td><td>${esc(fmt(t.prazo))}${emAtraso(t, hj) ? ' <span class="sh-tag late">atraso</span>' : ""}</td><td><span class="sh-tag">${esc(t.coluna)}</span></td><td class="c"><span class="sh-box">${t.coluna === "Concluído" ? "X" : ""}</span></td></tr>`);
  for (let i = ord.length; i < Math.max(15, ord.length); i++) linhas.push(`<tr><td class="c">${i + 1}</td><td></td><td></td><td></td><td></td><td class="c"><span class="sh-box"></span></td></tr>`);
  $("folhaAcoes").innerHTML = CAB("Reunião Kaizen — Ações") + meta +
    `<table class="sh-table"><thead><tr><th class="c" style="width:9mm">N.º</th><th>O que fazer</th><th style="width:34mm">Responsável</th><th style="width:26mm">Prazo</th><th style="width:22mm">Estado</th><th class="c" style="width:13mm">Feito</th></tr></thead><tbody>${linhas.join("")}</tbody></table>`;
  $("folhaQuadro").innerHTML = CAB("Plano de ações") + meta + `<div class="sh-board">${COLS.map((c, ci) => {
    const l = ts.filter((t) => colIdx(t.coluna) === ci);
    return `<div class="sh-col"><div class="sh-col-h"><b>${esc(c)}</b><span>${l.length}</span></div><div class="sh-col-b">${l.map((t) => `<div class="sh-post${emAtraso(t, hj) ? " late" : ""}"><b>${esc(t.tarefa)}</b>${t.responsavel ? `<small>${esc(t.responsavel)}</small>` : ""}${t.prazo ? `<small>Até ${esc(fmt(t.prazo))}</small>` : ""}</div>`).join("")}</div></div>`;
  }).join("")}</div><div class="sh-foot"><span>Em cada post-it: o quê · quem · até quando</span><span>Registado a partir da foto do quadro</span></div>`;
  mostrar("vImprimir");
}
function imprimir(tipo) {
  document.body.classList.remove("p-a4", "p-a3", "p-pres");
  document.body.classList.add("p-" + tipo);
  setTimeout(() => window.print(), 50);
}
window.addEventListener("afterprint", () => document.body.classList.remove("p-a4", "p-a3", "p-pres"));
$("btnImprimir").addEventListener("click", abrirImprimir);
$("btnVoltar2").addEventListener("click", () => mostrar("vReuniao"));
$("btnPrintPres").addEventListener("click", () => imprimir("pres"));
$("btnPrintA4").addEventListener("click", () => imprimir("a4"));
$("btnPrintA3").addEventListener("click", () => imprimir("a3"));

/* ---------------- Assuntos para a próxima reunião ---------------- */
const dataCurta = (iso) => { try { return new Date(iso).toLocaleDateString("pt-PT"); } catch { return ""; } };
function desenharTemas() {
  const L = $("temasLista"); if (!L) return;
  const pend = (est.temas || []).filter((t) => !t.reuniao).sort((x, y) => String(x.criadoEm).localeCompare(String(y.criadoEm)));
  $("temasSub").textContent = pend.length ? `${pend.length} por falar` : "";
  L.innerHTML = pend.length ? pend.map((t) => `<li><span class="tema-t">${esc(t.texto)}</span><span class="tema-m">${esc(t.por || "")}${t.criadoEm ? ` · ${esc(dataCurta(t.criadoEm))}` : ""}</span>${(est.admin || (t.porEmail && est.user && t.porEmail === est.user.email)) ? `<button class="btn small ghost" type="button" data-tema-apagar="${esc(t.id)}">Apagar</button>` : ""}</li>`).join("") : `<li class="empty">Ainda não há assuntos para a próxima reunião.</li>`;
}
$("temaAdd").addEventListener("click", async () => {
  const txt = $("temaTxt").value.trim(), st = $("temaStatus");
  if (!txt) { st.textContent = "Escreva o assunto primeiro."; st.className = "status err"; return; }
  try {
    await fb.D.push(fb.D.ref(fb.db, COL_TEMAS), { texto: txt.slice(0, 500), por: euNome() || quem(), porEmail: (est.user && est.user.email) || "", criadoEm: new Date().toISOString() });
    $("temaTxt").value = ""; st.textContent = "Assunto acrescentado."; st.className = "status";
  } catch { st.textContent = "Não consegui guardar. Verifique a internet e tente outra vez."; st.className = "status err"; }
});
$("temasLista").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-tema-apagar]"); if (!b) return;
  if (!confirmarSimples(b)) return;
  try { await fb.D.remove(fb.D.ref(fb.db, `${COL_TEMAS}/${b.dataset.temaApagar}`)); } catch {}
});
// pede um segundo toque antes de apagar (sem janelas do browser)
function confirmarSimples(b) {
  if (b.dataset.conf) return true;
  b.dataset.conf = "1"; const t = b.textContent; b.textContent = "Confirmar"; b.classList.add("danger");
  setTimeout(() => { if (b.isConnected) { delete b.dataset.conf; b.textContent = t; b.classList.remove("danger"); } }, 3000);
  return false;
}
// no registo: os assuntos por falar e os que já ficaram ligados a esta reunião
function desenharTemasReg() {
  const ts = (est.temas || []).filter((t) => !t.reuniao || (est.editId && t.reuniao === est.editId)).sort((x, y) => String(x.criadoEm).localeCompare(String(y.criadoEm)));
  $("regTemasBox").hidden = !ts.length;
  $("regTemas").innerHTML = ts.map((t) => `<label class="tema-chk"><input type="checkbox" data-tema="${esc(t.id)}"${est.temasSel.has(t.id) ? " checked" : ""}><span><span class="tema-t">${esc(t.texto)}</span><span class="tema-m">${esc(t.por || "")}${t.criadoEm ? ` · ${esc(dataCurta(t.criadoEm))}` : ""}</span></span></label>`).join("");
}
$("regTemas").addEventListener("change", (e) => { const c = e.target.closest("[data-tema]"); if (!c) return; if (c.checked) est.temasSel.add(c.dataset.tema); else est.temasSel.delete(c.dataset.tema); });

/* ---------------- Registar / editar ---------------- */
function abrirRegisto(r) {
  est.editId = r ? r.id : null;
  est.temasSel = new Set((est.temas || []).filter((t) => r && t.reuniao === r.id).map((t) => t.id));
  desenharTemasReg();
  est.fotos = {};
  for (const id of ["presStatus", "acoesStatus", "notasStatus"]) { $(id).textContent = ""; $(id).className = "status"; }
  $("regTitle").textContent = r ? "Editar reunião" : "Registar reunião";
  $("fData").value = r ? r.data : hoje();
  $("fSemana").value = r ? r.semana ?? "" : semanaISO(hoje());
  $("fNotas").value = r ? r.notas || "" : "";
  $("fConvidados").value = r ? r.convidados || "" : "";
  est.pres = r ? { ...r.presencas } : {};
  est.eqForm = r ? equipaDe(r).map((p) => ({ mec: p.mec, nome: p.nome })) : EQUIPA.map((p) => ({ mec: p.mec, nome: p.nome }));
  est.linhas = r ? r.tarefas.map((t) => ({ ...t })) : [];
  $("shot").hidden = true; $("video").hidden = true;
  $("btnCamera").hidden = false; $("btnTirar").hidden = true; $("btnRepetir").hidden = true;
  $("readStatus").textContent = GROQ_API_KEY.startsWith("__") ? "A leitura automática ainda não está configurada (falta a chave do Groq). Pode escrever as tarefas à mão." : (r && temFotoDe(r, "postits") ? "Esta reunião já tem foto do quadro. Tire outra só se quiser substituir." : "");
  $("readStatus").className = "status";
  $("saveStatus").textContent = "";
  desenharPres();
  desenharLinhas();
  mostrar("vRegistar");
}
$("fab").addEventListener("click", () => abrirRegisto(null));
$("btnNovaTop").addEventListener("click", () => abrirRegisto(null));
$("btnEditar").addEventListener("click", () => { const r = reuniaoAberta(); if (r) abrirRegisto(r); });
$("btnVoltar").addEventListener("click", () => (est.editId ? abrirReuniao(est.editId) : mostrar("vPainel")));
$("fData").addEventListener("change", () => { if (!est.editId) $("fSemana").value = semanaISO($("fData").value); });

function desenharPres() {
  $("presEdit").innerHTML = est.eqForm.map((p) => `<div class="pres-row"><span class="m">${esc(p.mec)}</span><span>${esc(p.nome)}</span><span class="seg" role="group" aria-label="Presença de ${esc(p.nome)}">${
    Object.keys(EST_PRES).map((k) => `<button type="button" class="${k}" data-mec="${esc(p.mec)}" data-v="${k}" aria-pressed="${est.pres[p.mec] === k}">${k === "P" ? "Presente" : k === "F" ? "Falta" : "Just."}</button>`).join("")
  }</span></div>`).join("");
}
$("presEdit").addEventListener("click", (e) => {
  const b = e.target.closest("[data-mec]"); if (!b) return;
  const m = b.dataset.mec, v = b.dataset.v;
  if (est.pres[m] === v) delete est.pres[m]; else est.pres[m] = v;
  desenharPres();
});
$("btnTodos").addEventListener("click", () => { est.eqForm.forEach((p) => { if (!est.pres[p.mec] || est.pres[p.mec] === "F") est.pres[p.mec] = "P"; }); desenharPres(); });

function desenharLinhas() {
  const box = $("rows");
  if (!est.linhas.length) { box.innerHTML = `<p class="empty">Sem tarefas ainda. Tire a foto ao quadro ou acrescente à mão.</p>`; return; }
  box.innerHTML = est.linhas.map((t, i) => `<div class="task" data-i="${i}">
    <select id="c${i}" aria-label="Coluna da tarefa ${i + 1}">${COLS.map((c) => `<option${c === t.coluna ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>
    <input class="tk" type="text" id="t${i}" aria-label="Tarefa ${i + 1}" placeholder="O que fazer" value="${esc(t.tarefa)}">
    <input type="text" id="r${i}" aria-label="Responsável da tarefa ${i + 1}" placeholder="Responsável" value="${esc(t.responsavel)}" list="nomesEquipa">
    <input type="date" id="p${i}" aria-label="Prazo da tarefa ${i + 1}" value="${isoData(t.prazo) ? t.prazo : ""}">
    <button class="btn small danger del" type="button" data-del="${i}" aria-label="Remover tarefa ${i + 1}">Remover</button></div>`).join("") +
    `<datalist id="nomesEquipa">${EQUIPA.map((p) => `<option value="${esc(p.nome.split(" ")[0])}"></option>`).join("")}</datalist>`;
}
function lerLinhas() {
  est.linhas = est.linhas.map((t, i) => ({ ...t, coluna: $("c" + i)?.value ?? t.coluna, tarefa: ($("t" + i)?.value ?? t.tarefa).trim(), responsavel: ($("r" + i)?.value ?? t.responsavel).trim(), prazo: $("p" + i)?.value ?? t.prazo }));
}
$("rows").addEventListener("click", (e) => { const b = e.target.closest("[data-del]"); if (b) { lerLinhas(); est.linhas.splice(+b.dataset.del, 1); desenharLinhas(); } });
$("btnAddRow").addEventListener("click", () => { lerLinhas(); est.linhas.push({ coluna: "Planeado", tarefa: "", responsavel: "", prazo: "" }); desenharLinhas(); $("t" + (est.linhas.length - 1))?.focus(); });

/* ---------------- Câmara ---------------- */
async function abrirCamera() {
  try {
    est.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    const v = $("video"); v.srcObject = est.stream; v.hidden = false; $("shot").hidden = true;
    $("btnCamera").hidden = true; $("btnTirar").hidden = false; $("btnRepetir").hidden = true;
    $("readStatus").textContent = ""; $("readStatus").className = "status";
  } catch {
    $("readStatus").textContent = "Não consegui abrir a câmara. Autorize a câmara no browser, ou use «Escolher da galeria».";
    $("readStatus").className = "status err";
  }
}
function pararCamera() { if (est.stream) { est.stream.getTracks().forEach((t) => t.stop()); est.stream = null; } }
$("btnCamera").addEventListener("click", abrirCamera);
$("btnRepetir").addEventListener("click", abrirCamera);
$("btnTirar").addEventListener("click", () => {
  const v = $("video"); if (!v.videoWidth) return;
  const cv = document.createElement("canvas"); cv.width = v.videoWidth; cv.height = v.videoHeight;
  cv.getContext("2d").drawImage(v, 0, 0);
  pararCamera();
  cv.toBlob((b) => b && usarFoto(b), "image/jpeg", 0.92);
});
$("fGaleria").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; if (f) usarFoto(f); e.target.value = ""; });

function reduzir(blob, max, q) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(blob);
    img.onload = () => { const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)); const cv = document.createElement("canvas"); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k); cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); res(cv.toDataURL("image/jpeg", q)); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("imagem")); };
    img.src = url;
  });
}
async function usarFoto(blob) {
  try {
    const grande = await reduzir(blob, 1600, 0.85);
    est.fotos.postits = await reduzir(blob, 1000, 0.6);
    const sh = $("shot"); sh.src = grande; sh.hidden = false; $("video").hidden = true;
    $("btnCamera").hidden = true; $("btnTirar").hidden = true; $("btnRepetir").hidden = false;
    lerPostits(grande);
  } catch { $("readStatus").textContent = "Não consegui abrir essa imagem. Tente outra."; $("readStatus").className = "status err"; }
}

/* ---------------- Leitura com o Groq ---------------- */
let modelosDisp = null;
async function escolherModelo() {
  if (!modelosDisp) {
    try { const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: "Bearer " + GROQ_API_KEY } }); const j = await r.json(); modelosDisp = new Set((j.data || []).map((m) => m.id)); }
    catch { modelosDisp = new Set(); }
  }
  return MODELOS_VISAO.find((m) => modelosDisp.has(m)) || MODELOS_VISAO[0];
}
function extrairJSON(txt) {
  const limpo = String(txt).replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```json|```/g, "");
  const a = limpo.indexOf("{"), b = limpo.lastIndexOf("}");
  return JSON.parse(a >= 0 && b > a ? limpo.slice(a, b + 1) : limpo);
}
const semChave = () => !GROQ_API_KEY || GROQ_API_KEY.startsWith("__");
async function groqVisao(dataUrl, prompt) {
  const prim = await escolherModelo(), lista = [prim, ...MODELOS_VISAO.filter((m) => m !== prim && (!modelosDisp || !modelosDisp.size || modelosDisp.has(m)))];
  let r = null;
  for (const modelo of lista) {
    r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + GROQ_API_KEY },
      body: JSON.stringify({ model: modelo, temperature: 0.1, messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: dataUrl } }] }] })
    });
    if (r.ok || ![400, 404, 413, 422, 503].includes(r.status)) break; // modelo desligado ou sem imagens: tenta o seguinte
  }
  if (!r.ok) { let d = ""; try { d = ((await r.json()).error || {}).message || ""; } catch {} throw new Error("groq " + r.status + (d ? " " + d.slice(0, 100) : "")); }
  const j = await r.json();
  return extrairJSON(j.choices?.[0]?.message?.content || "");
}
const erroGroq = (e, oQue) => { const m = String((e && e.message) || e); return m.includes("429") ? "Muitos pedidos seguidos à IA. Espere um minuto e tente outra vez." : /groq 401|groq 403/.test(m) ? "A chave da IA (Groq) não é válida ou foi desativada: é preciso pôr uma nova no GitHub (segredo GROQ_API_KEY)." : `A leitura da ${oQue} com IA falhou (${m.slice(0, 90)}). Pode preencher à mão em «Dados lidos da fatura».`; };
const REGRAS = `Não inventes: palavras ilegíveis ficam [?]. Corrige só erros de ortografia óbvios. Responde APENAS com JSON, sem texto à volta.`;
const normTarefa = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
function juntarTarefas(novas) {
  lerLinhas();
  const atuais = est.linhas.filter((t) => t.tarefa);
  let juntas = 0;
  for (const n of novas) {
    const k = normTarefa(n.tarefa);
    const igual = atuais.find((t) => { const a = normTarefa(t.tarefa); return a && k && (a === k || a.includes(k) || k.includes(a)); });
    if (igual) { igual.responsavel ||= n.responsavel; igual.prazo ||= n.prazo; if (n.coluna === "Concluído") igual.coluna = "Concluído"; juntas++; }
    else atuais.push(n);
  }
  est.linhas = atuais; desenharLinhas();
  return juntas;
}
const prazoOk = (p) => (isoData(p) ? p : "");

async function lerPostits(dataUrl) {
  if (semChave()) return;
  const st = $("readStatus"); st.className = "status"; st.textContent = "A ler os post-its… (uns segundos)";
  const dataRef = $("fData").value || hoje();
  const prompt = `Transcreve um quadro Kaizen de post-its de uma equipa de secretaria de uma câmara municipal portuguesa.
O quadro chama-se "PLANO DE AÇÕES" e tem 4 colunas, da esquerda para a direita: "Planeado", "Em curso", "Concluído", "Necessário escalar". Cada post-it é uma tarefa. Formato habitual do post-it: na 1.ª linha o nome do responsável e a data em que a tarefa foi criada (ex.: "João 16/11"); a seguir o assunto da tarefa; no fundo "Resolução" com a data limite (ex.: "Resolução 23/11"), que é o prazo. Usa o ano da reunião nas datas.
Transcreve TODOS os post-its legíveis e indica a coluna onde cada um está colado.
A reunião foi a ${dataRef}. Converte prazos escritos à mão (ex.: "20/11", "sexta", "fim do mês") para AAAA-MM-DD a partir dessa data; sem prazo claro usa "".
${REGRAS}
Formato: {"tarefas":[{"coluna":"Planeado|Em curso|Concluído|Necessário escalar","tarefa":"texto","responsavel":"nome ou vazio","prazo":"AAAA-MM-DD ou vazio"}]}`;
  try {
    const v = await groqVisao(dataUrl, prompt);
    const novos = (Array.isArray(v.tarefas) ? v.tarefas : []).filter((t) => t && t.tarefa).map((t) => ({ coluna: colNorm(t.coluna), tarefa: String(t.tarefa).trim(), responsavel: String(t.responsavel || "").trim(), prazo: prazoOk(t.prazo) }));
    const j = juntarTarefas(novos);
    st.textContent = novos.length ? `Li ${novos.length} post-its${j ? ` (${j} já estavam na lista e foram juntos)` : ""}. Confirme e corrija o que for preciso.` : "Não consegui ler post-its. Tire outra foto mais de frente e com mais luz, ou escreva à mão.";
    st.className = novos.length ? "status" : "status err";
  } catch (e) { st.className = "status err"; st.textContent = erroGroq(e, "foto do quadro"); }
}

/* Folhas em papel: presenças, ações e apontamentos */
async function lerFolha(tipo, file) {
  const stId = { presencas: "presStatus", acoes: "acoesStatus", notas: "notasStatus" }[tipo];
  const st = $(stId);
  if (semChave()) { st.textContent = "A leitura automática não está configurada."; st.className = "status err"; return; }
  let grande;
  try { grande = await reduzir(file, 1600, 0.85); est.fotos[tipo] = await reduzir(file, 1000, 0.6); }
  catch { st.textContent = "Não consegui abrir essa imagem."; st.className = "status err"; return; }
  st.className = "status"; st.textContent = `A ler a ${TIPOS_FOTO[tipo]}… (uns segundos)`;
  const dataRef = $("fData").value || hoje();
  try {
    if (tipo === "presencas") {
      const lista = est.eqForm.map((p) => `${p.mec} – ${p.nome}`).join("\n");
      const v = await groqVisao(grande, `Lê uma folha de presenças em papel de uma reunião Kaizen (câmara municipal portuguesa).
Equipa (N.º mecanográfico – nome):
${lista}
A reunião foi a ${dataRef} (formato AAAA-MM-DD; na folha aparece como ${fmtCurto(dataRef)} ou ${fmt(dataRef)}).
A folha pode ser (a) de uma só reunião, com coluna de assinatura ou presença, ou (b) um mapa semanal com uma coluna por data — nesse caso usa SÓ a coluna da data ${fmtCurto(dataRef)}.
Para cada pessoa da equipa: "P" se tem ✓, x, visto, rubrica ou assinatura; "F" se tem F ou falta; "J" se tem J ou justificada. Se a célula estiver vazia ou não conseguires ler, não incluas a pessoa.
Identifica as pessoas pelo número mecanográfico ou pelo nome. Pessoas escritas na folha que não estão na equipa vão para "convidados".
${REGRAS}
Formato: {"presencas":{"N.º mecanográfico":"P|F|J"},"convidados":"nomes separados por vírgula ou vazio"}`);
      const pres = v.presencas || {};
      let n = 0;
      for (const p of est.eqForm) { const x = String(pres[p.mec] || "").toUpperCase(); if (["P", "F", "J"].includes(x)) { est.pres[p.mec] = x; n++; } }
      if (v.convidados && !$("fConvidados").value.trim()) $("fConvidados").value = String(v.convidados).trim();
      desenharPres();
      st.textContent = n ? `Marquei ${n} de ${est.eqForm.length} pessoas a partir da folha. Confirme em cima.` : "Não consegui ler presenças nesta foto. Marque à mão.";
      st.className = n ? "status" : "status err";
    } else if (tipo === "acoes") {
      const v = await groqVisao(grande, `Lê uma folha em papel "Reunião Kaizen — Ações" preenchida à mão (câmara municipal portuguesa).
A tabela tem colunas: N.º, O que fazer, Responsável, Prazo e Feito (um quadrado que pode estar assinalado). No fundo pode haver uma caixa "Notas / assuntos para a próxima reunião".
Transcreve todas as linhas preenchidas. A reunião foi a ${dataRef}: converte prazos para AAAA-MM-DD a partir dessa data; sem prazo usa "". "feito" é true se o quadrado estiver assinalado.
${REGRAS}
Formato: {"tarefas":[{"tarefa":"texto","responsavel":"nome ou vazio","prazo":"AAAA-MM-DD ou vazio","feito":false}],"notas":"texto da caixa de notas ou vazio"}`);
      const novas = (Array.isArray(v.tarefas) ? v.tarefas : []).filter((t) => t && t.tarefa).map((t) => ({ coluna: t.feito ? "Concluído" : "Planeado", tarefa: String(t.tarefa).trim(), responsavel: String(t.responsavel || "").trim(), prazo: prazoOk(t.prazo) }));
      const j = juntarTarefas(novas);
      if (v.notas) juntarNotas(String(v.notas), "Notas da folha de ações");
      st.textContent = novas.length ? `Li ${novas.length} linhas${j ? ` (${j} já existiam e foram juntas)` : ""}${v.notas ? " e as notas" : ""}. Confirme na lista.` : "Não consegui ler linhas nesta folha. Preencha à mão.";
      st.className = novas.length ? "status" : "status err";
    } else {
      const v = await groqVisao(grande, `Transcreve os apontamentos manuscritos desta folha de uma reunião Kaizen (câmara municipal portuguesa), mantendo a ordem e as quebras de linha. Usa "- " no início de cada ponto quando forem tópicos.
${REGRAS}
Formato: {"texto":"transcrição"}`);
      const t = String(v.texto || "").trim();
      if (t) juntarNotas(t);
      st.textContent = t ? "Apontamentos transcritos para a caixa em cima. Reveja o texto." : "Não consegui ler texto nesta foto. Escreva à mão.";
      st.className = t ? "status" : "status err";
    }
  } catch (e) { st.className = "status err"; st.textContent = erroGroq(e, TIPOS_FOTO[tipo]); }
}
function juntarNotas(texto, titulo) {
  const cx = $("fNotas"), atual = cx.value.trim();
  const bloco = titulo ? `${titulo}:\n${texto}` : texto;
  cx.value = atual ? `${atual}\n\n${bloco}` : bloco;
}
for (const [id, tipo] of [["fPresFoto", "presencas"], ["fAcoesFoto", "acoes"], ["fNotasFoto", "notas"]]) {
  $(id).addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; if (f) lerFolha(tipo, f); e.target.value = ""; });
}

/* ---------------- Equipa (editável) ---------------- */
function desenharEquipa() {
  const lista = EQUIPA.map((p, i) => `<div class="eq-row" data-i="${i}">
    <input type="text" inputmode="numeric" id="eqM${i}" aria-label="N.º mecanográfico" value="${esc(p.mec)}">
    <input type="text" id="eqN${i}" aria-label="Nome" value="${esc(p.nome)}">
    <div class="eq-acts"><button class="btn small ghost" type="button" data-up="${i}" aria-label="Subir ${esc(p.nome)}"${i ? "" : " disabled"}>Subir</button><button class="btn small danger" type="button" data-rm="${i}" aria-label="Retirar ${esc(p.nome)} da equipa">Retirar</button></div></div>`).join("");
  $("eqLista").innerHTML = lista || `<p class="empty">Sem pessoas na equipa.</p>`;
}
function lerEquipaForm() {
  return EQUIPA.map((p, i) => ({ mec: ($("eqM" + i)?.value ?? p.mec).trim(), nome: ($("eqN" + i)?.value ?? p.nome).trim() }));
}
$("btnEquipa").addEventListener("click", () => { $("eqStatus").textContent = ""; desenharEquipa(); mostrar("vEquipa"); });
$("btnVoltarEq").addEventListener("click", () => mostrar("vPainel"));
$("eqLista").addEventListener("click", (e) => {
  const up = e.target.closest("[data-up]"), rm = e.target.closest("[data-rm]");
  if (!up && !rm) return;
  const l = lerEquipaForm();
  if (up) { const i = +up.dataset.up; [l[i - 1], l[i]] = [l[i], l[i - 1]]; }
  if (rm) l.splice(+rm.dataset.rm, 1);
  EQUIPA = l; desenharEquipa();
  $("eqStatus").textContent = "Alterações por guardar."; $("eqStatus").className = "status";
});
$("btnEqAdd").addEventListener("click", () => {
  const mec = $("eqNovoMec").value.trim(), nome = $("eqNovoNome").value.trim();
  if (!mec || !nome) { $("eqStatus").textContent = "Escreva o n.º mecanográfico e o nome."; $("eqStatus").className = "status err"; return; }
  EQUIPA = lerEquipaForm(); 
  if (EQUIPA.some((p) => p.mec === mec)) { $("eqStatus").textContent = "Já existe alguém com esse número."; $("eqStatus").className = "status err"; return; }
  EQUIPA.push({ mec, nome }); $("eqNovoMec").value = ""; $("eqNovoNome").value = "";
  desenharEquipa(); $("eqStatus").textContent = "Alterações por guardar."; $("eqStatus").className = "status";
});
$("btnEqGuardar").addEventListener("click", async () => {
  const l = lerEquipaForm();
  const st = $("eqStatus");
  if (l.some((p) => !p.mec || !p.nome)) { st.textContent = "Há linhas sem número ou sem nome."; st.className = "status err"; return; }
  if (new Set(l.map((p) => p.mec)).size !== l.length) { st.textContent = "Há números mecanográficos repetidos."; st.className = "status err"; return; }
  if (l.some((p) => !/^[A-Za-z0-9_-]{1,20}$/.test(p.mec))) { st.textContent = "O n.º mecanográfico só pode ter letras e números."; st.className = "status err"; return; }
  // Quem sai da equipa fica marcado como inativo (o histórico de presenças mantém-se)
  const novo = {};
  Object.entries(est.equipaBD || {}).forEach(([mec, p]) => { novo[mec] = { ...p, ativo: false }; });
  EQUIPA_INICIAL.forEach((p) => { if (!novo[p.mec]) novo[p.mec] = { nome: p.nome, ativo: false, ordem: 999 }; });
  l.forEach((p, i) => { novo[p.mec] = { nome: p.nome, ativo: true, ordem: i }; });
  try {
    st.textContent = "A guardar…"; st.className = "status";
    await fb.D.set(fb.D.ref(fb.db, COL_EQUIPA), novo);
    st.textContent = "Equipa guardada."; 
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; }
});

/* ---------------- Exportar: Excel e relatório PDF ---------------- */
function reunioesDoPeriodo() {
  const per = $("fPeriodo").value;
  if (per === "tudo") return est.reunioes;
  if (per === "ano") return doAno();
  const d = new Date(), ini = per === "mes" ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(d.getFullYear(), d.getMonth() - 1, 1);
  const fim = per === "mesant" ? new Date(d.getFullYear(), d.getMonth(), 0) : new Date(2999, 0, 1);
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return est.reunioes.filter((r) => r.data >= iso(ini) && r.data <= iso(fim));
}
const nomePeriodo = () => $("fPeriodo").selectedOptions[0].textContent;
$("btnExportar").addEventListener("click", () => { $("expStatus").textContent = ""; $("fPeriodo").querySelector('[value="ano"]').textContent = `Ano ${est.ano || anoAtual()}`; mostrar("vRelatorio"); desenharRelatorio(); });
$("btnVoltarRel").addEventListener("click", () => mostrar("vPainel"));

/* ---------------- Trabalho diário: Edocs urgentes ---------------- */
const PRIO = { 1: "Muito urgente", 2: "Urgente", 3: "Normal" };
// Só aceitamos links do Edoc da Câmara (evita guardar endereços de outros sites).
const linkEdoc = (s) => { try { const u = new URL(String(s || "").trim()); return u.protocol === "https:" && u.hostname === "edoc.cm-matosinhos.pt" ? u.href : ""; } catch { return ""; } };
const linkDe = (u) => linkEdoc(u.link);
const prioDe = (u) => (u.prio >= 1 && u.prio <= 3 ? +u.prio : 2);
const DEVOLVIDO = "Por corrigir";
const POR_ENVIAR = "Por enviar"; // ofício assinado pela chefia, volta a quem o fez para o enviar
const DEVOLVIDO_ANTIGO = "Devolvido para correção"; // nome antigo da mesma situação
// Só quem assina os ofícios (a chefia) pode devolver e marcar como tratado. Reconhece-se pela conta Google com que entrou;
// guarda-se só o resumo (SHA-256) do email, para o email não ficar à vista no código público.
const QUEM_ASSINA = (EQUIPA_INICIAL[0] && EQUIPA_INICIAL[0].nome) || "a chefia";
const ASSINA_HASH = "6d41b74a8be4dca7a83965a6cc6685657139ad010cc0b7c10313b93214553a15";
// no cabeçalho: com que conta entrou e se pode devolver/tratar (ajuda a perceber porque falta um botão)
function mostrarQuemSou() {
  const el = $("quemSou"); if (!el) return;
  const u = est.user; el.hidden = !u; if (!u) return;
  el.textContent = est.conta ? `${est.conta}${est.admin ? " · administrador" : est.assina ? " · assina ofícios" : ""}` : `${u.email || ""} · conta não associada`;
  el.title = est.conta ? `Entrou com ${u.email || ""}` : "Este email não está na lista da equipa: os botões Devolver e Marcar como tratado não aparecem.";
  el.classList.toggle("aviso", !est.conta);
}
// Contas Google da equipa (só o resumo SHA-256 de cada email): a app reconhece quem entrou, em qualquer aparelho.
const CONTAS = {
  "6d41b74a8be4dca7a83965a6cc6685657139ad010cc0b7c10313b93214553a15": { nome: "Cristina Delca", assina: true },
  "3617280f9f343324a10c2691111c7b059ed43a371605800355b506c4d8bad877": { nome: "João Antunes", admin: true },
  "42116d7e426925bcb39919fbd8f7e169d65e3ac0c8d78ca26f6c0fb33686aad4": { nome: "Isabel Pereira" },
  "4ff1108ebfca07696d4fcc4db69ee9efea5610789d45cd01f51f9416154ff91f": { nome: "Inês Miranda" },
  "9192620e47f8314535f98b81b7035ea959c2ab8bf8125bbbdb0b3e7b15aecc40": { nome: "Daniela Rodrigues" },
  "5d1d78f97ae5af3093ac5333e7c7ee2076272c7bfaea0a20e3829100f20aaaee": { nome: "Sandra Peixoto" },
  "2830d5b00080ae8887d317fa216ccd1ba3b0038e7eea257381e3079962807623": { nome: "Carlos Ribeiro" },
};
const POR_INFORMAR = "Por informar ou encaminhar", POR_REGISTAR = "Por registar";
const SITUACOES = ["Por oficiar", POR_INFORMAR, POR_REGISTAR, "Ofício por assinar", DEVOLVIDO, POR_ENVIAR, "Aguarda informação (em prazo)", "Suspenso", "Aguarda execução", "Aguarda entidade externa", "Em análise técnica", "Outro"];
let urgFiltro = "";
const diasDesde = (iso) => { const d = new Date(iso); return isNaN(d) ? null : Math.max(0, Math.floor((Date.now() - d) / 864e5)); };
const quem = () => (est.user && (est.user.displayName || est.user.email)) || "";
const quando = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
function opcoesResp() {
  const sel = $("urgResp"), atual = sel.value;
  sel.innerHTML = `<option value="">— Sem responsável —</option>` + EQUIPA.map((p) => `<option>${esc(p.nome)}</option>`).join("");
  sel.value = atual;
  const por = $("urgPor"), porAtual = por.value;
  por.innerHTML = `<option value="">— Escolher —</option>` + EQUIPA.map((p) => `<option>${esc(p.nome)}</option>`).join("");
  let lembrado = ""; try { lembrado = localStorage.getItem("kz-urg-por") || ""; } catch {}
  const eu = EQUIPA.find((p) => quem() && (p.nome === quem() || (p.email && p.email === (est.user && est.user.email))));
  por.value = porAtual || lembrado || (eu ? eu.nome : "");
  if (!por.value) por.value = "";
  const ver = $("urgVerDe"), verAtual = ver.value || (() => { try { return localStorage.getItem("kz-urg-ver") || ""; } catch { return ""; } })();
  ver.innerHTML = `<option value="">Toda a equipa</option>` + EQUIPA.map((p) => `<option>${esc(p.nome)}</option>`).join("");
  ver.value = verAtual; if (ver.value !== verAtual) ver.value = "";
  if (!$("urgSit").options.length) $("urgSit").innerHTML = SITUACOES.map((s) => `<option>${esc(s)}</option>`).join("");
}
est.recados = est.recados || []; est.contactos = est.contactos || [];
// Quem registou: pedido da chefia, registado por si, ou por outro colega
function origemUrg(u) {
  const p = u.criadoPor || "", eu = euNome();
  if (p && p === QUEM_ASSINA) return `<span class="urg-orig chefia">Registado por ${esc(p)}${eu === p ? " (si)" : ""}</span>`;
  if (p && eu && p === eu) return `<span class="urg-orig meu">Registado por si</span>`;
  return p ? `<span class="urg-orig">Registado por ${esc(p)}</span>` : "";
}
function itemUrg(u, feito) {
  const atraso = !feito && isoData(u.prazo) && u.prazo < hoje();
  const prazoHoje = !feito && u.prazo === hoje();
  const dsit = diasDesde(u.situacaoEm || u.criadoEm);
  const chips = [
    ehInformar(u) ? `<span class="chip inf">${tipoSemOficio(u) === "registar" ? "Para registar" : "Para informar ou encaminhar"}</span>` : "",
    u.resp ? `<span class="chip">${esc(u.resp)}</span>` : "",
    isoData(u.prazo) ? `<span class="chip ${atraso ? "late" : prazoHoje ? "warn" : ""}">${atraso ? "Em atraso · " : prazoHoje ? "Hoje · " : "Prazo "}${esc(fmt(u.prazo))}</span>` : "",
    !feito && u.situacao === DEVOLVIDO && u.devolucao ? `<span class="chip late urg-dev">Devolvido${u.devolucao.para ? ` a ${esc(u.devolucao.para)}` : ""} por ${esc(u.devolucao.por || "")} a ${esc(quando(u.devolucao.em))}${u.devolucao.motivo ? ` · Corrigir: ${esc(u.devolucao.motivo)}` : ""}</span>` : "",
    !feito && u.situacao === POR_ENVIAR && u.assinado ? `<span class="chip ok urg-dev">Assinado por ${esc(u.assinado.por || "")} a ${esc(quando(u.assinado.em))} · por enviar${u.assinado.para ? ` (com ${esc(u.assinado.para)})` : ""}</span>` : "",
    !feito && u.devolucoes ? `<span class="chip none">${u.devolucoes} devoluç${u.devolucoes === 1 ? "ão" : "ões"}</span>` : "",
    !feito && dsit !== null ? `<span class="chip ${dsit > 7 ? "late" : "none"}">${dsit === 0 ? "nesta situação desde hoje" : `há ${dsit} dia${dsit === 1 ? "" : "s"} nesta situação`}</span>` : "",
  ].join("");
  const sit = feito ? (u.situacao ? `<span class="chip">${esc(u.situacao)}</span>` : "")
    : `<select class="urg-sit" data-urg="sit" data-id="${esc(u.id)}" aria-label="Situação do ${esc(u.edoc)}">${SITUACOES.map((s) => `<option${s === (u.situacao || "Outro") ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>`;
  const meta = feito && u.arqSuspenso ? `Tratado e arquivado (suspenso) por ${esc(u.arquivadoPor || "")} a ${esc(quando(u.arquivadoEm))} · registado por ${esc(u.criadoPor || "")} a ${esc(quando(u.criadoEm))}` : feito ? `${u.arquivado ? `Arquivado por ${esc(u.arquivadoPor || "")} a ${esc(quando(u.arquivadoEm))} · ` : ""}Tratado por ${esc(u.tratadoPor || "")} a ${esc(quando(u.tratadoEm))} · adicionado por ${esc(u.criadoPor || "")} a ${esc(quando(u.criadoEm))}` : `Registado a ${esc(quando(u.criadoEm))}`;
  const acts = feito
    ? (u.arquivado ? `<button class="btn small ghost" type="button" data-urg="desarquivar" data-id="${esc(u.id)}">Desarquivar</button>`
        : `<button class="btn small ghost" type="button" data-urg="arquivar" data-id="${esc(u.id)}">Arquivar</button>`) + (est.assina ? `<button class="btn small primary" type="button" data-urg="devolver" data-id="${esc(u.id)}">Devolver para corrigir</button>` : "") + (est.assina && !u.arquivado ? `<button class="btn small ghost" type="button" data-urg="desfazer" data-id="${esc(u.id)}">Desfazer</button>` : "")
    : `${!feito && u.situacao === "Suspenso" ? `<button class="btn small ok" type="button" data-urg="arquivar-suspenso" data-id="${esc(u.id)}" title="As nossas etapas terminaram: fica tratado e arquivado">Feito · arquivar</button>` : ""}
       ${!feito && ehInformar(u) && podeFecharInformar(u) ? `<button class="btn small ok" type="button" data-urg="feito-arquivar" data-id="${esc(u.id)}">Feito · arquivar</button>` : ""}
       ${est.assina && u.situacao !== DEVOLVIDO && !ehInformar(u) ? `<button class="btn small ${u.situacao === "Ofício por assinar" ? "primary" : "ghost"}" type="button" data-urg="devolver" data-id="${esc(u.id)}">Devolver</button>` : ""}
       ${u.situacao === POR_ENVIAR ? `<button class="btn small ok" type="button" data-urg="enviado" data-id="${esc(u.id)}" title="O ofício assinado já foi enviado: fica tratado e arquivado">Enviado · arquivar</button>` : ""}
       ${u.situacao === DEVOLVIDO ? `<button class="btn small primary" type="button" data-urg="reenviar" data-id="${esc(u.id)}">Reenviar para assinatura</button>` : ""}
       ${ehInformar(u) || u.situacao === POR_ENVIAR ? "" : est.assina && u.situacao === "Ofício por assinar" ? `<button class="btn small ok" type="button" data-urg="assinado" data-id="${esc(u.id)}" title="Volta a quem fez o ofício, como «Por enviar»">Assinado · devolver para enviar</button>` : est.assina ? `<button class="btn small ok" type="button" data-urg="tratado" data-id="${esc(u.id)}">Marcar como tratado</button>` : `<span class="urg-aguarda">${u.situacao === "Ofício por assinar" ? `Aguarda ${esc(QUEM_ASSINA)}` : ""}</span>`}
       <button class="btn small ghost" type="button" data-urg="link" data-id="${esc(u.id)}">${linkDe(u) ? "Alterar link" : "Juntar link"}</button>
       <button class="btn small ghost danger" type="button" data-urg="apagar" data-id="${esc(u.id)}" aria-label="Apagar ${esc(u.edoc)}">Apagar</button>`;
  const p = prioDe(u);
  const prio = feito ? "" : `<select class="urg-prio p${p}" data-urg="prio" data-id="${esc(u.id)}" aria-label="Prioridade do ${esc(u.edoc)}">${[1, 2, 3].map((n) => `<option value="${n}"${n === p ? " selected" : ""}>${PRIO[n]}</option>`).join("")}</select>`;
  return `<div class="urg-item p${p}${atraso ? " late" : ""}${feito ? " done" : ""}">
    <div class="urg-main">${origemUrg(u)}<div class="urg-top">${linkDe(u) ? `<a class="urg-edoc urg-a" href="${esc(linkDe(u))}" target="_blank" rel="noopener" title="Abrir no Edoc">${esc(u.edoc)}</a>` : `<strong class="urg-edoc">${esc(u.edoc)}</strong>`}${prio}</div>${u.assunto ? `<span class="urg-assunto">${esc(u.assunto)}</span>` : ""}${u.nota ? `<span class="urg-nota">A fazer: ${esc(u.nota)}</span>` : ""}
      <div class="urg-chips">${sit}${chips}</div><span class="urg-meta">${meta}</span></div>
    <div class="urg-acts">${acts}</div></div>`;
}
// Largura das três colunas: cada pessoa ajusta arrastando a divisória; fica guardado neste computador
let urgLarg = (() => { try { const v = JSON.parse(localStorage.getItem("kz-urg-larg") || "null"); return Array.isArray(v) && v.length === 3 ? v : [1, 1, 1]; } catch { return [1, 1, 1]; } })();
const aplicarLarg = () => { $("urgLista").style.setProperty("--urg-cols", `minmax(220px,${urgLarg[0]}fr) 10px minmax(220px,${urgLarg[1]}fr) 10px minmax(220px,${urgLarg[2]}fr)`); };
aplicarLarg();
$("urgLista").addEventListener("pointerdown", (e) => {
  const h = e.target.closest("[data-puxa]"); if (!h) return;
  e.preventDefault(); const i = +h.dataset.puxa, cols = [...$("urgLista").querySelectorAll(".urg-col")];
  const w = cols.map((c) => c.getBoundingClientRect().width), x0 = e.clientX, par = w[i] + w[i + 1];
  h.setPointerCapture(e.pointerId); h.classList.add("on");
  const mover = (ev) => {
    const a = Math.min(par - 220, Math.max(220, w[i] + ev.clientX - x0)), b = par - a;
    const tot = w.reduce((s, x) => s + x, 0), nw = [...w]; nw[i] = a; nw[i + 1] = b;
    urgLarg = nw.map((x) => +(x / tot * 3).toFixed(3)); aplicarLarg();
  };
  const largar = () => { h.classList.remove("on"); h.removeEventListener("pointermove", mover); try { localStorage.setItem("kz-urg-larg", JSON.stringify(urgLarg)); } catch {} };
  h.addEventListener("pointermove", mover); h.addEventListener("pointerup", largar, { once: true }); h.addEventListener("pointercancel", largar, { once: true });
});
$("urgLista").addEventListener("dblclick", (e) => { if (e.target.closest("[data-puxa]")) { urgLarg = [1, 1, 1]; aplicarLarg(); try { localStorage.removeItem("kz-urg-larg"); } catch {} } });

// Edocs «de» uma pessoa: os que adicionou, os que tem como responsável e os que lhe foram devolvidos para corrigir
const edocDe = (u, nome) => u.criadoPor === nome || u.resp === nome || (u.situacao === DEVOLVIDO && u.devolucao && u.devolucao.para === nome)
  || (u.situacao === POR_ENVIAR && u.assinado && u.assinado.para === nome);
const ESPERA = ["Aguarda informação (em prazo)", "Suspenso", "Aguarda execução", "Aguarda entidade externa", "Em análise técnica"];
function desenharUrgentes() {
  const verDe = $("urgVerDe").value;
  const meus = verDe ? est.urgentes.filter((u) => edocDe(u, verDe)) : est.urgentes;
  const abertos = meus.filter((u) => !u.tratado)
    .sort((a, b) => prioDe(a) - prioDe(b) || (a.prazo || "9999").localeCompare(b.prazo || "9999") || String(a.criadoEm).localeCompare(String(b.criadoEm)));
  const feitos = meus.filter((u) => u.tratado).sort((a, b) => String(b.tratadoEm).localeCompare(String(a.tratadoEm)));
  const cont = {}; abertos.forEach((u) => { const s = u.situacao || "Outro"; cont[s] = (cont[s] || 0) + 1; });
  if (urgFiltro && !cont[urgFiltro]) urgFiltro = "";
  $("urgFiltros").innerHTML = abertos.length ? [["", `Todos (${abertos.length})`], ...SITUACOES.filter((s) => cont[s]).map((s) => [s, `${s} (${cont[s]})`])]
    .map(([v, t]) => `<button type="button" class="fchip${v === urgFiltro ? " on" : ""}" data-filtro="${esc(v)}" aria-pressed="${v === urgFiltro}">${esc(t)}</button>`).join("") : "";
  const vis = urgFiltro ? abertos.filter((u) => (u.situacao || "Outro") === urgFiltro) : abertos;
  // Três colunas: o que está connosco, o que foi enviado para assinatura e o que está à espera de outros
  const colEnv = vis.filter((u) => u.situacao === "Ofício por assinar");
  const colEsp = vis.filter((u) => ESPERA.includes(u.situacao));
  const colTrat = vis.filter((u) => !colEnv.includes(u) && !colEsp.includes(u)).sort((a, b) => ([DEVOLVIDO, POR_ENVIAR].includes(b.situacao)) - ([DEVOLVIDO, POR_ENVIAR].includes(a.situacao)));
  const coluna = (cls, titulo, sub, l, vazio) => `<section class="urg-col ${cls}"><header class="urg-col-h"><div><b>${esc(titulo)}</b><span>${esc(sub)}</span></div><span class="urg-col-n">${l.length}</span></header>
    <div class="urg-col-b">${l.length ? l.map((u) => itemUrg(u, false)).join("") : `<p class="empty">${esc(vazio)}</p>`}</div></section>`;
  const puxa = (i) => `<div class="urg-puxa" data-puxa="${i}" role="separator" aria-orientation="vertical" title="Arraste para mudar a largura das colunas (duplo clique repõe)"></div>`;
  $("urgLista").innerHTML = coluna("c-tratar", "Por tratar", "Connosco: oficiar, corrigir, enviar, informar ou registar", colTrat, "Nada por tratar.")
    + puxa(0) + coluna("c-env", "Enviados para assinatura", `À espera de ${QUEM_ASSINA}`, colEnv, "Nenhum ofício à espera de assinatura.")
    + puxa(1) + coluna("c-esp", "Suspensos ou a aguardar informação", "Em prazo, à espera de resposta ou suspensos", colEsp, "Nada suspenso nem à espera de informação.");
  // tratados por arquivar ficam em «Tratados»; os arquivados passam para «Arquivados» (continuam no histórico)
  const porArq = feitos.filter((u) => !u.arquivado), arq = feitos.filter((u) => u.arquivado).sort((x, y) => String(y.arquivadoEm).localeCompare(String(x.arquivadoEm)));
  $("urgFeitos").innerHTML = (porArq.length > 1 ? `<div class="arq-barra"><span class="muted small">Arquive os que já viu ou deu seguimento: deixam de aparecer aqui.</span><button class="btn small ghost" type="button" data-urg="arquivar-todos">Arquivar todos (${porArq.length})</button></div>` : "")
    + (porArq.length ? porArq.slice(0, 150).map((u) => itemUrg(u, true)).join("") : `<p class="empty">Nenhum tratado por arquivar.</p>`);
  $("urgFeitosN").textContent = `(${porArq.length})`;
  if ($("relBox") && $("relBox").open) desenharMeuRel();
  $("urgArqN").textContent = `(${arq.length})`;
  $("urgArq").innerHTML = arq.length ? arq.slice(0, 200).map((u) => itemUrg(u, true)).join("") : `<p class="empty">Ainda nada arquivado.</p>`;
  desenharHist();
  $("urgVerRes").textContent = verDe ? `${verDe}: ${abertos.length} por tratar · ${feitos.length} já tratado${feitos.length === 1 ? "" : "s"} (adicionados, como responsável ou devolvidos para corrigir)` : "";
  const semana = new Date(Date.now() - 7 * 864e5).toISOString();
  const nAtraso = abertos.filter((u) => isoData(u.prazo) && u.prazo < hoje()).length;
  const tiles = [
    ["", "Por tratar", abertos.length, ""],
    ["", "Muito urgentes", abertos.filter((u) => prioDe(u) === 1).length, "t-late"],
    ["", "Em atraso", nAtraso, nAtraso ? "t-late" : ""],
    ["Ofício por assinar", "Por assinar", cont["Ofício por assinar"] || 0, "t-sign"],
    ["", "Tratados em 7 dias", feitos.filter((u) => String(u.tratadoEm || "") >= semana).length, "t-ok"],
  ];
  $("urgResumo").innerHTML = tiles.map(([f, t, n, c]) => `<${f ? `button type="button" data-filtro="${esc(f)}"` : "div"} class="ur-t ${c}${f && f === urgFiltro ? " on" : ""}"><span class="ur-n">${n}</span><span class="ur-l">${esc(t)}</span></${f ? "button" : "div"}>`).join("");
  const todosAbertos = est.urgentes.filter((u) => !u.tratado);
  $("bdgUrg").hidden = !todosAbertos.length; $("bdgUrg").textContent = todosAbertos.length;
  $("bdgUrg").classList.toggle("late", todosAbertos.some((u) => prioDe(u) === 1 || (isoData(u.prazo) && u.prazo < hoje())));
}
$("btnDiario").addEventListener("click", () => abrirDiario());
$("btnOficios").addEventListener("click", () => mostrar("vOficios"));
/* Spotify retirado (bloqueado nas redes da Câmara): apaga logins que tenham ficado guardados */
async function spLimpar() {
  try { localStorage.removeItem("kz-sp-tok"); localStorage.removeItem("kz-sp-ver"); localStorage.removeItem("kz-sp"); } catch {}
  try {
    const u = fb && fb.auth.currentUser; if (!u || !crypto.subtle) return;
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("kz-sp|" + u.uid)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await fb.D.remove(fb.D.ref(fb.db, `kaizen_sptok/${h}`));
  } catch {}
}

// Diário da República · Matosinhos: lista recolhida pelo GitHub (dados/dr-matosinhos.json), lida diretamente do repositório
const DR_URL = "https://raw.githubusercontent.com/JoaoAntunesss/kaizen-sec/main/dados/dr-matosinhos.json";
let drAtos = null;
async function drCarregar() {
  const st = $("drStatus"); st.className = "status"; st.textContent = drAtos ? "" : "A carregar…";
  try { const r = await fetch(`${DR_URL}?h=${Math.floor(Date.now() / 6e5)}`, { cache: "no-store" }); if (!r.ok) throw 0; drAtos = await r.json(); st.textContent = ""; }
  catch { if (!drAtos) { st.textContent = "Não consegui carregar a lista. Verifique a internet."; st.className = "status err"; } }
  drDesenhar();
}
// Favoritos do DR: guardados na conta de cada pessoa (ficam mesmo depois de saírem da semana)
const COL_DR_FAV = "kaizen_dr_fav";
let drFav = {}, drVista = "semana";
const drId = (a) => (a.link || a.titulo || "").replace(/^https?:\/\//, "").replace(/[^A-Za-z0-9]+/g, "_").slice(-120);
async function drCarregarFav() {
  const k = chaveFundo(); if (!k || !fb) return;
  try { const v = (await fb.D.get(fb.D.ref(fb.db, `${COL_DR_FAV}/${k}`))).val(); drFav = v || {}; } catch {}
  drDesenhar();
}
function drAlternarFav(id) {
  const k = chaveFundo(); if (!k || !fb) return;
  const a = drFav[id] || (drAtos || []).find((x) => drId(x) === id); if (!a) return;
  const ref = fb.D.ref(fb.db, `${COL_DR_FAV}/${k}/${id}`);
  if (drFav[id]) { delete drFav[id]; fb.D.remove(ref).catch(() => {}); }
  else { const g = { data: a.data || "", serie: a.serie || "", ato: a.ato || "", emissor: a.emissor || "", titulo: a.titulo || "", sumario: a.sumario || "", link: a.link || "", guardadoEm: new Date().toISOString() };
    drFav[id] = g; fb.D.set(ref, g).catch(() => {}); }
  drDesenhar();
}
function drDesenhar() {
  const favs = Object.values(drFav).sort((x, y) => String(y.data).localeCompare(String(x.data)));
  $("drTabFav").textContent = `Favoritos (${favs.length})`;
  $("drTabSem").classList.toggle("on", drVista === "semana"); $("drTabFav").classList.toggle("on", drVista === "fav");
  $("drTabSem").setAttribute("aria-pressed", drVista === "semana"); $("drTabFav").setAttribute("aria-pressed", drVista === "fav");
  if (drVista === "semana" && !drAtos) return;
  const limite = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const base = drVista === "fav" ? favs : drAtos.filter((a) => !a.data || a.data >= limite);
  const q = cpNorm($("drQ").value), l = q ? base.filter((a) => cpNorm(`${a.ato} ${a.titulo} ${a.sumario} ${a.emissor || ""}`).includes(q)) : base;
  const vazio = q ? "Nenhum ato com esse texto. Carregue em «Pesquisar no DR» para procurar em todo o Diário da República."
    : drVista === "fav" ? "Ainda não tem favoritos. Carregue na estrela de um ato para o guardar aqui."
    : "Nenhum ato de Matosinhos nos últimos 7 dias. Os novos aparecem aqui sozinhos.";
  $("drLista").innerHTML = l.length ? `<p class="muted small">${l.length} ato${l.length === 1 ? "" : "s"}${drVista === "semana" ? " nos últimos 7 dias" : " guardados"}${q ? ` com «${esc($("drQ").value.trim())}»` : ""}</p>` + l.slice(0, 200).map((a) => { const id = drId(a), f = !!drFav[id];
      return `<div class="dr-item"><a class="dr-ato" href="${esc(a.link)}" target="_blank" rel="noopener">
      <span class="dr-top"><b>${esc(a.ato)}</b><span class="dr-meta">Série ${esc(a.serie)} · ${a.data ? esc(fmt(a.data)) : ""}</span></span>${a.emissor ? `<span class="dr-emi">${esc(a.emissor)}</span>` : ""}<span class="dr-sum">${esc(a.sumario)}</span></a>
      <button class="dr-fav${f ? " on" : ""}" type="button" data-drfav="${esc(id)}" aria-pressed="${f}" title="${f ? "Tirar dos favoritos" : "Guardar nos favoritos"}" aria-label="${f ? "Tirar dos favoritos" : "Guardar nos favoritos"}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg></button></div>`; }).join("")
    : `<p class="empty">${vazio}</p>`;
}
$("drLista").addEventListener("click", (e) => { const b = e.target.closest("[data-drfav]"); if (b) drAlternarFav(b.dataset.drfav); });
$("drTabSem").addEventListener("click", () => { drVista = "semana"; drDesenhar(); });
$("drTabFav").addEventListener("click", () => { drVista = "fav"; drDesenhar(); });
$("drQ").addEventListener("input", drDesenhar);
$("drForm").addEventListener("submit", (e) => {
  e.preventDefault(); const q = $("drQ").value.trim() || "Matosinhos";
  window.open(`https://www.google.com/search?q=${encodeURIComponent(`site:diariodarepublica.pt ${/matosinhos/i.test(q) ? q : q + " Matosinhos"}`)}`, "_blank", "noopener");
});
$("drBox").addEventListener("toggle", () => { if ($("drBox").open) { drCarregar(); drCarregarFav(); } });

// Rádio Secretaria: só carrega quando se abre a caixa; ao fechar a caixa, a rádio para
const RADIO_URL = "https://joaoantunesss.github.io/Radio/";
$("radioBox").addEventListener("toggle", () => {
  const m = $("radioMoldura");
  if ($("radioBox").open && !m.firstChild) m.innerHTML = `<iframe id="radioFrame" src="${RADIO_URL}" title="Rádio Secretaria" allow="autoplay; encrypted-media"></iframe>`;
});
// Mini-leitor no fundo do ecrã (como no Spotify): comanda a rádio da caixa, que é do mesmo sítio (github.io) e por isso se pode controlar daqui
let mrTimer = 0;
const radioDoc = () => { try { const f = $("radioFrame"); return f && f.contentDocument; } catch { return null; } };
function mrAtualizar() {
  const d = radioDoc(), a = d && d.getElementById("audio");
  const nome = d && d.getElementById("nowName") ? d.getElementById("nowName").textContent.trim() : "";
  const escolhida = !!(a && (a.currentSrc || a.src)) || (nome && !/^Rode o botão/.test(nome));
  $("miniRadio").hidden = !escolhida; document.body.classList.toggle("com-radio", escolhida);
  if (!escolhida) return;
  const musica = (d.getElementById("song") || {}).textContent || "", artista = (d.getElementById("artist") || {}).textContent || "";
  const temMusica = musica && !/^(Escolha uma rádio|À espera da música)/.test(musica);
  $("mrTitulo").textContent = temMusica ? musica : nome || "Rádio Secretaria";
  $("mrSub").textContent = temMusica ? `${artista ? artista + " · " : ""}${nome}` : (a && !a.paused ? "Em direto" : "Em pausa");
  const img = d.querySelector("#art img"); const src = img ? img.src : "";
  if ($("mrCapa").dataset.src !== src) { $("mrCapa").dataset.src = src; $("mrCapa").innerHTML = src ? `<img src="${esc(src)}" alt="">` : ""; }
  const toca = a && !a.paused;
  $("mrPlay").innerHTML = toca ? '<svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>' : '<svg viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z"/></svg>';
  $("mrPlay").setAttribute("aria-label", toca ? "Pausar" : "Tocar");
  if (a && document.activeElement !== $("mrVol")) $("mrVol").value = a.volume;
}
const mrClicar = (id) => { const d = radioDoc(), b = d && d.getElementById(id); if (b) b.click(); setTimeout(mrAtualizar, 300); };
$("mrPlay").addEventListener("click", () => mrClicar("play"));
$("mrAnt").addEventListener("click", () => mrClicar("prev"));
$("mrSeg").addEventListener("click", () => mrClicar("next"));
$("mrVol").addEventListener("input", (e) => { const d = radioDoc(), v = d && d.getElementById("vol"); if (v) { v.value = e.target.value; v.dispatchEvent(new Event("input", { bubbles: true })); } });
$("mrAbrir").addEventListener("click", () => { mostrar("vFerramentas"); $("radioBox").open = true; $("radioBox").scrollIntoView({ block: "start", behavior: "smooth" }); });
$("mrFechar").addEventListener("click", () => { $("radioMoldura").innerHTML = ""; $("radioBox").open = false; mrAtualizar(); });
mrTimer = setInterval(() => { if ($("radioFrame") || !$("miniRadio").hidden) mrAtualizar(); }, 1000);
$("btnFerramentas").addEventListener("click", () => { mostrar("vFerramentas"); if ($("cpBox").open) cpPrepararConcelhos(); });
$("btnKaizen").addEventListener("click", () => { mostrar("vPainel"); desenharPainel(); });
function formNovo(abrir) { $("urgNovo").hidden = !abrir; $("btnUrgNovo").setAttribute("aria-expanded", String(abrir)); $("btnUrgNovo").textContent = abrir ? "Fechar" : "+ Adicionar Edoc"; if (abrir) $("urgEdoc").focus(); }
$("btnUrgNovo").addEventListener("click", () => formNovo($("urgNovo").hidden));
$("btnVoltarDia").addEventListener("click", () => mostrar("vPainel"));
$("urgForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const edoc = $("urgEdoc").value.trim().toUpperCase().replace(/\s+/g, "");
  const st = $("urgStatus");
  if (!edoc) { $("urgEdoc").focus(); return; }
  const lnk = $("urgLink").value.trim();
  if (!lnk) { st.textContent = "Cole o link da página do Edoc para poder adicionar."; st.className = "status err"; $("urgLink").focus(); return; }
  if (!linkEdoc(lnk)) { st.textContent = "O link tem de ser de uma página do Edoc (https://edoc.cm-matosinhos.pt/...)."; st.className = "status err"; $("urgLink").focus(); return; }
  if (!$("urgPor").value) { st.textContent = "Escolha quem está a adicionar o Edoc."; st.className = "status err"; $("urgPor").focus(); return; }
  if (est.urgentes.some((u) => !u.tratado && u.edoc === edoc)) { st.textContent = `O ${edoc} já está na lista de urgentes.`; st.className = "status err"; return; }
  $("btnUrgAdd").disabled = true;
  try {
    const novoRef = fb.D.push(fb.D.ref(fb.db, COL_URGENTES)), novo = {
      edoc, assunto: $("urgAssunto").value.trim(), prio: +$("urgPrio").value || 2,
      nota: $("urgNota").value.trim(), resp: $("urgResp").value, prazo: $("urgPrazo").value || "",
      situacao: $("urgSit").value || "Outro", situacaoEm: new Date().toISOString(), tipo: ["informar", "registar"].includes($("urgTipo").value) ? $("urgTipo").value : "oficiar",
      link: linkEdoc($("urgLink").value),
      tratado: false, criadoPor: $("urgPor").value, criadoEm: new Date().toISOString(),
    };
    await fb.D.set(novoRef, novo);
    regHist({ id: novoRef.key, ...novo }, novo.situacao === "Ofício por assinar" ? "Adicionado e enviado para assinatura" : "Adicionado");
    const porEsc = $("urgPor").value; try { localStorage.setItem("kz-urg-por", porEsc); } catch {}
    $("urgForm").reset(); $("urgSit").value = SITUACOES[0]; $("urgTipo").value = "oficiar"; $("urgPrio").value = "2"; $("urgPor").value = porEsc; st.textContent = `${edoc} adicionado.`; st.className = "status"; formNovo(false);
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; }
  $("btnUrgAdd").disabled = false;
});
["histTipo", "histPor"].forEach((id) => $(id).addEventListener("change", desenharHist));
let histFiltrados = [];
$("histModo").addEventListener("click", (e) => { const b = e.target.closest("[data-modo]"); if (!b) return; histModo = b.dataset.modo; $("histModo").querySelectorAll("[data-modo]").forEach((x) => x.classList.toggle("on", x === b)); desenharHist(); });
// exportar para relatórios (abre no Excel)
$("btnHistCsv").addEventListener("click", () => {
  const c = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const linhas = [["Data", "Hora", "Ação", "Para", "Edoc", "Assunto", "Urgência", "Quem", "Motivo", "Situação atual"].map(c).join(";"),
    ...histFiltrados.map((h) => [fmt(String(h.em).slice(0, 10)), new Date(h.em).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" }), h.acao, h.para || "", h.edoc, h.assunto || "", PRIO[h.prio] || "", h.por || "", h.motivo || "", estadoAtual(h.uid).t].map(c).join(";"))];
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `historico-edocs-${hoje()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$("histQ").addEventListener("input", desenharHist);
$("urgVerDe").addEventListener("change", () => {
  try { localStorage.setItem("kz-urg-ver", $("urgVerDe").value); } catch {}
  if ($("urgVerDe").value) $("urgFeitosBox").open = true;
  desenharUrgentes();
});
$("urgLista").addEventListener("submit", async (e) => {
  const f = e.target.closest(".urg-linkbox"); if (!f) return;
  e.preventDefault();
  const v = f.querySelector("input").value.trim(), st = $("urgStatus");
  if (!v) { st.textContent = "O link do Edoc é obrigatório."; st.className = "status err"; return; }
  if (!linkEdoc(v)) { st.textContent = "O link tem de ser de uma página do Edoc (https://edoc.cm-matosinhos.pt/...)."; st.className = "status err"; return; }
  try { await fb.D.update(fb.D.ref(fb.db, `${COL_URGENTES}/${f.dataset.id}`), { link: linkEdoc(v) }); st.textContent = "Link guardado."; st.className = "status"; }
  catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; }
});
$("urgLista").addEventListener("click", (e) => { if (e.target.closest("[data-cancel]")) e.target.closest(".urg-linkbox")?.remove(); });
$("vDiario").addEventListener("click", (e) => { if (e.target.closest("[data-cancel-dev]")) e.target.closest(".urg-devbox")?.remove(); });
$("vDiario").addEventListener("submit", async (e) => {
  const f = e.target.closest(".urg-devbox"); if (!f) return;
  e.preventDefault();
  if (!est.assina) return;
  const u = est.urgentes.find((x) => x.id === f.dataset.id); if (!u) return;
  const st = $("urgStatus"), agora = new Date().toISOString(), por = euNome() || quem();
  const para = (f.querySelector("select") && f.querySelector("select").value) || u.criadoPor || "", motivo = f.querySelector("textarea").value.trim().slice(0, 500);
  try {
    await fb.D.update(fb.D.ref(fb.db, `${COL_URGENTES}/${u.id}`), {
      situacao: DEVOLVIDO, situacaoEm: agora, situacaoPor: por,
      ...(u.tratado ? { tratado: false, tratadoPor: null, tratadoEm: null, arquivado: null, arquivadoPor: null, arquivadoEm: null } : {}),
      devolucao: { por, em: agora, motivo, para }, devolucoes: (u.devolucoes || 0) + 1,
    });
    regHist(u, u.tratado ? "Devolvido para correção (depois de tratado)" : "Devolvido para correção", { para, motivo });
    st.textContent = `${u.edoc} devolvido a ${para} para corrigir.`; st.className = "status";
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; }
});
$("urgResumo").addEventListener("click", (e) => { const b = e.target.closest("[data-filtro]"); if (!b) return; urgFiltro = urgFiltro === b.dataset.filtro ? "" : b.dataset.filtro; desenharUrgentes(); });
$("urgFiltros").addEventListener("click", (e) => { const b = e.target.closest("[data-filtro]"); if (!b) return; urgFiltro = b.dataset.filtro; desenharUrgentes(); });
$("urgLista").addEventListener("change", async (e) => {
  const s = e.target.closest('[data-urg="sit"], [data-urg="prio"]'); if (!s) return;
  const dados = s.dataset.urg === "prio" ? { prio: +s.value } : { situacao: s.value, situacaoEm: new Date().toISOString(), situacaoPor: euNome() || quem() };
  try { await fb.D.update(fb.D.ref(fb.db, `${COL_URGENTES}/${s.dataset.id}`), dados);
    const u = est.urgentes.find((x) => x.id === s.dataset.id);
    if (u && dados.situacao) regHist(u, dados.situacao === "Ofício por assinar" ? "Enviado para assinatura" : `Situação: ${dados.situacao}`);
    if (u && dados.prio) regHist({ ...u, prio: dados.prio }, `Prioridade: ${PRIO[dados.prio]}`); }
  catch { $("urgStatus").textContent = "Não consegui guardar. Verifique a internet."; $("urgStatus").className = "status err"; }
});
$("vDiario").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-urg]"); if (!b) return;
  const id = b.dataset.id, acao = b.dataset.urg, ref = fb.D.ref(fb.db, `${COL_URGENTES}/${id}`);
  const st = $("urgStatus");
  if (["devolver", "tratado", "desfazer"].includes(acao) && !est.assina) { st.textContent = `Só ${QUEM_ASSINA} pode devolver ou marcar como tratado.`; st.className = "status err"; return; }
  if (acao === "arquivar-todos") {
    const l = est.urgentes.filter((u) => u.tratado && !u.arquivado && (!$("urgVerDe").value || edocDe(u, $("urgVerDe").value)));
    if (!l.length || !confirm(`Arquivar ${l.length} Edoc${l.length === 1 ? "" : "s"} tratado${l.length === 1 ? "" : "s"}?`)) return;
    const upd = {}, em = new Date().toISOString(), por = euNome() || quem();
    l.forEach((u) => { upd[`${u.id}/arquivado`] = true; upd[`${u.id}/arquivadoPor`] = por; upd[`${u.id}/arquivadoEm`] = em; });
    try { await fb.D.update(fb.D.ref(fb.db, COL_URGENTES), upd); l.forEach((u) => regHist(u, "Arquivado")); st.textContent = `${l.length} arquivado${l.length === 1 ? "" : "s"}.`; st.className = "status"; }
    catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; }
    return;
  }
  if (acao === "arquivar-suspenso") {
    // suspensos: qualquer pessoa da equipa arquiva; sai das colunas e fica em «Arquivados» (Desarquivar devolve-o aos por tratar)
    const u = est.urgentes.find((x) => x.id === id); b.disabled = true; const p = euNome() || quem(), t = new Date().toISOString();
    try { await fb.D.update(ref, { tratado: true, tratadoPor: p, tratadoEm: t, arquivado: true, arquivadoPor: p, arquivadoEm: t, arqSuspenso: true }); regHist(u, "Tratado (suspenso, terminadas as etapas da Secretaria) e arquivado"); }
    catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; b.disabled = false; }
    return;
  }
  if (acao === "arquivar" || acao === "desarquivar") {
    const u = est.urgentes.find((x) => x.id === id); b.disabled = true;
    const voltar = u && u.arqSuspenso ? { tratado: false, tratadoPor: null, tratadoEm: null, arqSuspenso: null } : {};
    try { await fb.D.update(ref, acao === "arquivar" ? { arquivado: true, arquivadoPor: euNome() || quem(), arquivadoEm: new Date().toISOString() } : { arquivado: null, arquivadoPor: null, arquivadoEm: null, ...voltar });
      regHist(u, acao === "arquivar" ? "Arquivado" : "Desarquivado"); }
    catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; b.disabled = false; }
    return;
  }
  if (acao === "devolver") {
    const item = b.closest(".urg-item"); if (!item || item.querySelector(".urg-devbox")) return;
    const uD = est.urgentes.find((x) => x.id === id) || {};
    const opsD = [uD.criadoPor ? `<option value="${esc(uD.criadoPor)}">Quem enviou: ${esc(uD.criadoPor)}</option>` : "", ...EQUIPA.map((p) => p.nome).filter((n) => n !== uD.criadoPor).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`)].join("");
    item.insertAdjacentHTML("beforeend", `<form class="urg-devbox" data-id="${esc(id)}"><label class="f f-para">Devolver a<select>${opsD}</select></label><label class="f">Motivo da devolução (o que há a corrigir)<textarea rows="2" maxlength="500" required placeholder="Ex.: falta o n.º de submissão; o prazo indicado está errado"></textarea></label><button class="btn small ghost" type="button" data-cancel-dev>Cancelar</button><button class="btn small primary" type="submit">Devolver</button></form>`);
    item.querySelector(".urg-devbox textarea").focus(); return;
  }
  if (acao === "reenviar") {
    b.disabled = true;
    try { await fb.D.update(ref, { situacao: "Ofício por assinar", situacaoEm: new Date().toISOString(), situacaoPor: euNome() || quem(), reenviadoEm: new Date().toISOString() }); regHist(est.urgentes.find((x) => x.id === id), "Reenviado para assinatura"); st.textContent = "Reenviado para assinatura."; st.className = "status"; }
    catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; b.disabled = false; }
    return;
  }
  if (acao === "link") {
    const item = b.closest(".urg-item"); if (!item || item.querySelector(".urg-linkbox")) return;
    const u = est.urgentes.find((x) => x.id === id) || {};
    item.querySelector(".urg-main").insertAdjacentHTML("beforeend", `<form class="urg-linkbox" data-id="${esc(id)}">
      <input type="url" aria-label="Link do Edoc" placeholder="https://edoc.cm-matosinhos.pt/..." value="${esc(u.link || "")}">
      <button class="btn small primary" type="submit">Guardar</button><button class="btn small ghost" type="button" data-cancel>Cancelar</button></form>`);
    item.querySelector(".urg-linkbox input").focus();
    return;
  }
  if (acao === "apagar" && b.dataset.ok !== "1") { b.dataset.ok = "1"; b.textContent = "Confirmar apagar"; setTimeout(() => { b.dataset.ok = ""; b.textContent = "Apagar"; }, 4000); return; }
  b.disabled = true;
  try {
    const uAntes = est.urgentes.find((x) => x.id === id);
    if (acao === "tratado") await fb.D.update(ref, { tratado: true, tratadoPor: euNome() || quem(), tratadoEm: new Date().toISOString() });
    else if (acao === "assinado") { const p = euNome() || quem(), t = new Date().toISOString(); const u0 = est.urgentes.find((x) => x.id === id) || {};
      // volta a quem o enviou para assinatura (ou ao responsável, ou a quem o registou)
      const para = (u0.situacaoPor && u0.situacaoPor !== p ? u0.situacaoPor : "") || u0.resp || u0.criadoPor || "";
      await fb.D.update(ref, { situacao: POR_ENVIAR, situacaoEm: t, situacaoPor: p, assinado: { por: p, em: t, para } }); }
    else if (acao === "enviado") { const p = euNome() || quem(), t = new Date().toISOString(); await fb.D.update(ref, { tratado: true, tratadoPor: p, tratadoEm: t, enviadoPor: p, enviadoEm: t, arquivado: true, arquivadoPor: p, arquivadoEm: t }); }
    else if (acao === "feito-arquivar") { const p = euNome() || quem(), t = new Date().toISOString(); await fb.D.update(ref, { tratado: true, tratadoPor: p, tratadoEm: t, arquivado: true, arquivadoPor: p, arquivadoEm: t }); }
    else if (acao === "desfazer") await fb.D.update(ref, { tratado: false, tratadoPor: null, tratadoEm: null, arquivado: null, arquivadoPor: null, arquivadoEm: null });
    else if (acao === "apagar") await fb.D.remove(ref);
    if (acao === "apagar" && uAntes) { const { id: _i, ...copia } = uAntes; regHist(uAntes, "Apagado", { copia: JSON.stringify(copia) }); return; }
    regHist(uAntes, { tratado: "Tratado", "feito-arquivar": uAntes && tipoSemOficio(uAntes) === "registar" ? "Tratado (registado) e arquivado" : "Tratado (informado ou encaminhado) e arquivado", desfazer: "Tratado desfeito (voltou aos urgentes)", apagar: "Apagado", assinado: "Assinado, por enviar", enviado: "Enviado e arquivado" }[acao]);
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; b.disabled = false; }
});

// Edocs só para informar ou encaminhar (sem ofício): a situação acompanha a escolha
const SIT_DO_TIPO = { oficiar: "Por oficiar", informar: POR_INFORMAR, registar: POR_REGISTAR };
$("urgTipo").addEventListener("change", () => {
  const sit = $("urgSit").value;
  if (["Por oficiar", "Ofício por assinar", POR_INFORMAR, POR_REGISTAR].includes(sit)) $("urgSit").value = SIT_DO_TIPO[$("urgTipo").value] || "Por oficiar";
});
// Edocs sem ofício (informar/encaminhar ou registar): quem fica com eles dá por feito e arquiva
const tipoSemOficio = (u) => u.situacao === POR_REGISTAR || (u.tipo === "registar" && u.situacao !== POR_INFORMAR) ? "registar" : u.situacao === POR_INFORMAR || u.tipo === "informar" ? "informar" : "";
const ehInformar = (u) => !!tipoSemOficio(u);
// quem fica com o Edoc (o responsável; se não houver, quem o adicionou) pode dá-lo por feito e arquivá-lo; quem assina também
const podeFecharInformar = (u) => est.assina || (euNome() && euNome() === (u.resp || u.criadoPor));

/* ---------------- Histórico dos Edocs (enviados, devolvidos, tratados…) ---------------- */
est.hist = est.hist || [];
function regHist(u, acao, extra = {}) {
  if (!fb || !u) return;
  fb.D.set(fb.D.push(fb.D.ref(fb.db, COL_HIST)), { uid: u.id || "", edoc: u.edoc || "", assunto: String(u.assunto || "").slice(0, 200), prio: prioDe(u), link: u.link || "",
    acao, por: euNome() || quem(), em: new Date().toISOString(), ...extra }).catch(() => {});
}
const TIPO_HIST = (a) => /devolvid/i.test(a) ? "dev" : /desfeito/i.test(a) ? "outro" : /tratad|enviado e arquivado/i.test(a) ? "trat" : /assinatura/i.test(a) ? "env" : "outro";
function eventosHist() {
  const ev = [...est.hist];
  const comLog = new Set(ev.map((h) => h.uid));
  // Edocs de antes do histórico: reconstrói o que se sabe a partir do próprio Edoc
  est.urgentes.filter((u) => !comLog.has(u.id)).forEach((u) => {
    const b = { uid: u.id, edoc: u.edoc, assunto: u.assunto, prio: prioDe(u), link: u.link, antigo: true };
    if (u.criadoEm) ev.push({ ...b, acao: "Adicionado", por: u.criadoPor, em: u.criadoEm });
    if (u.devolucao && u.devolucao.em) ev.push({ ...b, acao: "Devolvido para correção", por: u.devolucao.por, em: u.devolucao.em, motivo: u.devolucao.motivo });
    if (u.tratado && u.tratadoEm) ev.push({ ...b, acao: "Tratado", por: u.tratadoPor, em: u.tratadoEm });
  });
  return ev.filter((h) => h.em).sort((x, y) => String(y.em).localeCompare(String(x.em)));
}
// onde está agora cada Edoc (o histórico nunca se apaga; isto só mostra o ponto atual)
function estadoAtual(uid) {
  const u = est.urgentes.find((x) => x.id === uid);
  if (!u) return { t: "Apagado da lista", c: "none" };
  if (u.tratado) return { t: `Tratado${u.tratadoPor ? " por " + u.tratadoPor : ""}`, c: "ok" };
  if (u.situacao === "Ofício por assinar") return { t: `Agora: por assinar (com ${QUEM_ASSINA})`, c: "warn" };
  if (u.situacao === DEVOLVIDO) return { t: `Agora: por corrigir (com ${(u.devolucao && u.devolucao.para) || u.criadoPor || "quem o enviou"})`, c: "late" };
  return { t: `Agora: ${u.situacao || "Outro"}`, c: "none" };
}
// Apagados: os Edocs apagados da lista, a partir do histórico; podem ser repostos
function apagadosLista() {
  const vivos = new Set(est.urgentes.map((u) => u.id)), vistos = new Set();
  return [...(est.hist || [])].sort((x, y) => String(y.em).localeCompare(String(x.em)))
    .filter((h) => h.acao === "Apagado" && h.uid && !vivos.has(h.uid) && !vistos.has(h.uid) && vistos.add(h.uid));
}
function desenharApagados() {
  if (!$("urgApag")) return;
  const l = apagadosLista();
  $("urgApagN").textContent = `(${l.length})`;
  $("urgApag").innerHTML = l.length ? l.slice(0, 200).map((h) => {
    const ed = h.link ? `<a class="urg-a" href="${esc(h.link)}" target="_blank" rel="noopener">${esc(h.edoc)}</a>` : `<strong>${esc(h.edoc || "Sem n.º")}</strong>`;
    const quando = `${fmt(String(h.em).slice(0, 10))} às ${new Date(h.em).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}`;
    return `<div class="apag-item"><div class="apag-main">${ed}${h.assunto ? `<span class="apag-ass">${esc(h.assunto)}</span>` : ""}
      <span class="muted small">Apagado por ${esc(h.por || "—")} a ${esc(quando)}</span></div>
      <button class="btn small ghost" type="button" data-repor="${esc(h.id)}">Repor</button></div>`; }).join("")
    : `<p class="empty">Nenhum Edoc apagado.</p>`;
}
$("urgApag").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-repor]"); if (!b || !fb) return;
  const h = (est.hist || []).find((x) => x.id === b.dataset.repor); if (!h) return;
  let dados = null; try { dados = h.copia ? JSON.parse(h.copia) : null; } catch {}
  if (!dados) dados = { edoc: h.edoc || "", assunto: h.assunto || "", link: h.link || "", situacao: "Outro", criadoPor: h.por || "", criadoEm: h.em };
  b.disabled = true;
  try { await fb.D.set(fb.D.ref(fb.db, `${COL_URGENTES}/${h.uid}`), dados); regHist({ id: h.uid, ...dados }, "Reposto (estava apagado)"); }
  catch { b.disabled = false; b.textContent = "Não consegui repor"; }
});
let histModo = "data";
function desenharHist() {
  desenharApagados();
  const box = $("histBox"); if (!box) return;
  box.hidden = !est.assina; if (!est.assina) return;
  const tipo = $("histTipo").value, pes = $("histPor").value, q = normCt($("histQ").value.trim());
  const todos = eventosHist();
  const pessoas = [...new Set(todos.map((h) => h.por).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
  $("histPor").innerHTML = `<option value="">Todos</option>` + pessoas.map((p) => `<option${p === pes ? " selected" : ""}>${esc(p)}</option>`).join("");
  const l = todos.filter((h) => (!tipo || TIPO_HIST(h.acao) === tipo) && (!pes || h.por === pes) && (!q || normCt(`${h.edoc} ${h.assunto} ${h.motivo || ""}`).includes(q)));
  const mes = new Date(); mes.setDate(1); const iniMes = isoD(mes);
  const doMes = todos.filter((h) => String(h.em).slice(0, 10) >= iniMes);
  const n = (t) => doMes.filter((h) => TIPO_HIST(h.acao) === t).length;
  const pl = (k, s, p) => `${k} ${k === 1 ? s : p}`;
  $("histRes").textContent = `Este mês: ${pl(n("env"), "enviado", "enviados")} para assinatura · ${pl(n("dev"), "devolvido", "devolvidos")} · ${pl(n("trat"), "tratado", "tratados")}`;
  // para relatórios: devoluções do mês por pessoa (quem enviou o ofício) e motivos mais comuns
  const devMes = doMes.filter((h) => TIPO_HIST(h.acao) === "dev");
  const porP = {}; devMes.forEach((h) => { const p = h.para || (est.urgentes.find((u) => u.id === h.uid) || {}).criadoPor || "—"; porP[p] = (porP[p] || 0) + 1; });
  $("histRel").innerHTML = devMes.length ? `<strong>Devoluções este mês, por quem enviou:</strong> ${Object.entries(porP).sort((x, y) => y[1] - x[1]).map(([p, k]) => `${esc(p)} (${k})`).join(" · ")}` : "";
  histFiltrados = l;
  if (histModo === "edoc") {
    const grupos = new Map(); l.forEach((h) => { const k = h.uid || h.edoc; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(h); });
    $("histLista").innerHTML = grupos.size ? [...grupos.values()].slice(0, 150).map((g) => {
      const h0 = g[0], e = estadoAtual(h0.uid), ndev = g.filter((h) => TIPO_HIST(h.acao) === "dev").length;
      const ed = h0.link ? `<a class="urg-a" href="${esc(h0.link)}" target="_blank" rel="noopener">${esc(h0.edoc)}</a>` : esc(h0.edoc);
      return `<div class="hist-g"><div class="hist-gh"><strong>${ed}</strong>${h0.assunto ? ` — ${esc(h0.assunto)}` : ""}<span class="chip ${e.c}">${esc(e.t)}</span>${ndev ? `<span class="chip late">${ndev} devoluç${ndev === 1 ? "ão" : "ões"}</span>` : ""}</div>
        <ol class="hist-tl">${[...g].reverse().map((h) => `<li class="t-${TIPO_HIST(h.acao)}"><span class="hist-h">${esc(fmt(String(h.em).slice(0, 10)))} ${esc(new Date(h.em).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" }))}</span> <strong>${esc(h.acao)}</strong>${h.para ? ` a ${esc(h.para)}` : ""} · ${esc(h.por || "")}${h.motivo ? `<span class="hist-m">${esc(h.motivo)}</span>` : ""}</li>`).join("")}</ol></div>`;
    }).join("") : `<p class="empty">Sem registos com estes filtros.</p>`;
    return;
  }
  let dia = "";
  $("histLista").innerHTML = l.length ? l.slice(0, 400).map((h) => {
    const d = String(h.em).slice(0, 10);
    const cab = d !== dia ? `<h4 class="hist-dia">${esc(fmt((dia = d)))}</h4>` : "";
    const ed = h.link ? `<a class="urg-a" href="${esc(h.link)}" target="_blank" rel="noopener">${esc(h.edoc)}</a>` : esc(h.edoc);
    return `${cab}<div class="hist-l t-${TIPO_HIST(h.acao)}"><span class="hist-h">${esc(new Date(h.em).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" }))}</span>
      <span class="hist-a">${esc(h.acao)}${h.para ? `<span class="hist-para"> a ${esc(h.para)}</span>` : ""}</span><span class="hist-e">${ed}${h.assunto ? ` — ${esc(h.assunto)}` : ""}${h.motivo ? `<span class="hist-m">Motivo: ${esc(h.motivo)}</span>` : ""}${(() => { const e = estadoAtual(h.uid); return `<span class="hist-agora chip ${e.c}">${esc(e.t)}</span>`; })()}</span>
      <span class="hist-p">${esc(h.por || "")}${h.antigo ? " · registo anterior" : ""}</span></div>`;
  }).join("") : `<p class="empty">Sem registos com estes filtros.</p>`;
}

/* ---------------- O meu relatório (cada pessoa exporta o que fez) ---------------- */
const csvMeuRel = (linhas) => "\ufeff" + linhas.map((l) => l.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
function descarregarCsv(nome, txt) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" })); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
const diasEntre = (a, b) => (a && b ? Math.max(0, Math.round((new Date(b) - new Date(a)) / 864e5)) : "");
function meuRelPeriodo() {
  const v = $("relPer").value, d = new Date(), y = d.getFullYear(), m = d.getMonth();
  if (v === "mes") return [isoD(new Date(y, m, 1)), hoje()];
  if (v === "mesant") return [isoD(new Date(y, m - 1, 1)), isoD(new Date(y, m, 0))];
  if (v === "ano") return [`${y}-01-01`, hoje()];
  if (v === "datas") return [$("relDe").value || "2000-01-01", $("relAte").value || hoje()];
  return ["2000-01-01", hoje()];
}
// tudo o que diz respeito à pessoa: o que fez e o que aconteceu aos Edocs que ela adicionou
function dadosMeuRel() {
  const quemR = $("relQuem").value || euNome(), [de, ate] = meuRelPeriodo();
  const dentro = (iso) => { const d = String(iso || "").slice(0, 10); return d >= de && d <= ate; };
  const evs = eventosHist().filter((h) => dentro(h.em)).filter((h) => {
    const u = est.urgentes.find((x) => x.id === h.uid);
    return h.por === quemR || h.para === quemR || (u && u.criadoPor === quemR);
  });
  const ids = [...new Set(evs.map((h) => h.uid))];
  const edocs = ids.map((id) => {
    const u = est.urgentes.find((x) => x.id === id) || {}, hs = eventosHist().filter((h) => h.uid === id).sort((x, y) => String(x.em).localeCompare(String(y.em)));
    const h0 = hs[0] || {}, env = hs.find((h) => TIPO_HIST(h.acao) === "env"), devs = hs.filter((h) => TIPO_HIST(h.acao) === "dev"), trat = [...hs].reverse().find((h) => TIPO_HIST(h.acao) === "trat");
    const tratEm = u.tratadoEm || (trat && trat.em) || "";
    return { edoc: u.edoc || h0.edoc, assunto: u.assunto || h0.assunto || "", prio: PRIO[prioDe(u.edoc ? u : h0)] || "", criadoPor: u.criadoPor || "", criadoEm: u.criadoEm || h0.em,
      envEm: env ? env.em : "", ndev: devs.length, motivos: devs.map((h) => h.motivo).filter(Boolean).join(" | "), tratEm, dias: diasEntre(env ? env.em : u.criadoEm, tratEm), estado: estadoAtual(id).t };
  }).sort((x, y) => String(y.criadoEm).localeCompare(String(x.criadoEm)));
  return { quemR, de, ate, evs, edocs };
}
function desenharMeuRel() {
  if (!$("relQuem")) return;
  const eu = euNome(), pode = est.assina || est.admin, atual = $("relQuem").value;
  const nomes = pode ? EQUIPA.map((p) => p.nome) : [eu].filter(Boolean);
  $("relQuem").innerHTML = nomes.map((n) => `<option${n === (atual || eu) ? " selected" : ""}>${esc(n)}</option>`).join("") || `<option value="">(escolha o seu nome em «Adicionado por»)</option>`;
  $("relQuem").disabled = !pode;
  $("relDatas").hidden = $("relPer").value !== "datas";
  if (!$("relQuem").value) { $("relRes").textContent = ""; return; }
  const r = dadosMeuRel();
  const env = r.evs.filter((h) => h.por === r.quemR && TIPO_HIST(h.acao) === "env").length;
  const dev = r.evs.filter((h) => TIPO_HIST(h.acao) === "dev" && (h.para === r.quemR || (est.urgentes.find((u) => u.id === h.uid) || {}).criadoPor === r.quemR)).length;
  const trat = r.edocs.filter((e) => e.tratEm && String(e.tratEm).slice(0, 10) >= r.de && String(e.tratEm).slice(0, 10) <= r.ate).length;
  const ds = r.edocs.map((e) => e.dias).filter((d) => d !== ""), med = ds.length ? Math.round(ds.reduce((s, d) => s + d, 0) / ds.length) : null;
  $("relRes").innerHTML = `<div class="rel-n"><span><strong>${r.edocs.length}</strong> Edocs</span><span><strong>${env}</strong> enviados para assinatura</span><span><strong>${dev}</strong> devolvidos</span><span><strong>${trat}</strong> tratados</span>${med !== null ? `<span><strong>${med}</strong> dias em média até tratado</span>` : ""}</div>`;
}
["relQuem", "relPer", "relDe", "relAte"].forEach((id) => $(id).addEventListener("change", desenharMeuRel));
$("relBox").addEventListener("toggle", () => { if ($("relBox").open) desenharMeuRel(); });
$("btnRelEdocs").addEventListener("click", () => {
  const r = dadosMeuRel(); if (!r.quemR) return;
  descarregarCsv(`relatorio-${normCt(r.quemR).replace(/\s+/g, "-")}-${r.de}-a-${r.ate}.csv`, csvMeuRel([
    ["Edoc", "Assunto", "Urgência", "Adicionado por", "Adicionado em", "Enviado para assinatura em", "N.º de devoluções", "Motivos das devoluções", "Tratado em", "Dias até tratado", "Situação atual"],
    ...r.edocs.map((e) => [e.edoc, e.assunto, e.prio, e.criadoPor, fmt(String(e.criadoEm).slice(0, 10)), e.envEm ? fmt(e.envEm.slice(0, 10)) : "", e.ndev, e.motivos, e.tratEm ? fmt(String(e.tratEm).slice(0, 10)) : "", e.dias, e.estado])]));
});
$("btnRelAcoes").addEventListener("click", () => {
  const r = dadosMeuRel(); if (!r.quemR) return;
  descarregarCsv(`acoes-${normCt(r.quemR).replace(/\s+/g, "-")}-${r.de}-a-${r.ate}.csv`, csvMeuRel([
    ["Data", "Hora", "Ação", "Para", "Edoc", "Assunto", "Quem", "Motivo"],
    ...[...r.evs].sort((x, y) => String(x.em).localeCompare(String(y.em))).map((h) => [fmt(String(h.em).slice(0, 10)), new Date(h.em).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" }), h.acao, h.para || "", h.edoc, h.assunto || "", h.por || "", h.motivo || ""])]));
});

/* ---------------- Notificações (neste computador) ---------------- */
const NOTIF_KEY = "kz-notif";
let abrirPendente = new URLSearchParams(location.search).get("abrir") === "diario";
let notifPref = { assinar: false, muito: false, meu: false };
try { notifPref = { ...notifPref, ...JSON.parse(localStorage.getItem(NOTIF_KEY) || "{}") }; } catch {}
let avisosVistos = null; // estado anterior de cada Edoc: "situação|tratado|prio"
const euNome = () => { if (est.conta) return est.conta; try { return localStorage.getItem("kz-urg-por") || ""; } catch { return ""; } };
// Histórico de notificações deste computador (as últimas 200), com as novas por ler
const NOTIF_HIST_KEY = "kz-notif-hist";
let notifHist = []; try { notifHist = JSON.parse(localStorage.getItem(NOTIF_HIST_KEY) || "[]"); } catch {}
function guardarNotifHist(titulo, corpo, filtro, url) {
  notifHist.unshift({ em: new Date().toISOString(), titulo, corpo, filtro: filtro || "", url: url || "", lida: !!$("notifBox").open });
  notifHist = notifHist.slice(0, 200);
  try { localStorage.setItem(NOTIF_HIST_KEY, JSON.stringify(notifHist)); } catch {}
  desenharNotifHist();
}
// Número no ícone da app: a quem assina, os ofícios por assinar; aos outros, os seus Edocs por tratar
// (os que estão connosco: nem à espera de assinatura, nem suspensos ou a aguardar informação)
let badgePorAssinar = 0;
function atualizarBadge() {
  const eu = euNome() || est.conta;
  const n = est.conta === QUEM_ASSINA ? badgePorAssinar
    : est.urgentes.filter((u) => !u.tratado && edocDe(u, eu) && u.situacao !== "Ofício por assinar" && !ESPERA.includes(u.situacao)).length;
  try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch {}
}
function desenharNotifHist() {
  atualizarBadge();
  const novas = notifHist.filter((n) => !n.lida).length;
  $("notifNovas").textContent = novas ? `${novas} nova${novas === 1 ? "" : "s"}` : ""; $("notifNovas").hidden = !novas;
  $("notifHistLista").innerHTML = notifHist.length ? notifHist.map((n, i) => {
    const d = new Date(n.em), quando = `${fmt(n.em.slice(0, 10))} às ${d.toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}`;
    const corpo = String(n.corpo || "").replace(/\nClique para abrir no Edoc\.?/, "");
    return `<div class="nh-item${n.lida ? "" : " nova"}"><span class="nh-quando">${esc(quando)}</span><div class="nh-txt"><strong>${esc(n.titulo)}</strong><span>${esc(corpo)}</span></div>
      ${n.url ? `<a class="btn small ghost" href="${esc(n.url)}" target="_blank" rel="noopener">Abrir Edoc</a>` : `<button class="btn small ghost" type="button" data-nh="${i}">Ver</button>`}</div>`; }).join("")
    : `<p class="empty">Ainda não houve notificações neste computador.</p>`;
}
function marcarNotifLidas() {
  if (!notifHist.some((n) => !n.lida)) return;
  notifHist.forEach((n) => { n.lida = true });
  try { localStorage.setItem(NOTIF_HIST_KEY, JSON.stringify(notifHist)); } catch {}
  desenharNotifHist();
}
$("notifBox").addEventListener("toggle", () => { if ($("notifBox").open) setTimeout(marcarNotifLidas, 1500); });
$("notifHistLista").addEventListener("click", (e) => { const b = e.target.closest("[data-nh]"); if (b) abrirDiario(notifHist[+b.dataset.nh]?.filtro || ""); });
$("btnNotifLimpar").addEventListener("click", () => { notifHist = []; try { localStorage.removeItem(NOTIF_HIST_KEY); } catch {} desenharNotifHist(); });
desenharNotifHist();
async function avisar(titulo, corpo, filtro, url, teste) {
  if (!teste) guardarNotifHist(titulo, corpo, filtro, url);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body: corpo, icon: "icons/icon-192.png", badge: "icons/icon-192.png", tag: `kz-${Date.now()}`, data: { filtro, url: url || "" } };
  try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) { await reg.showNotification(titulo, opts); return; } } catch {}
  try { const n = new Notification(titulo, opts); n.onclick = () => { if (url) window.open(url, "_blank", "noopener"); else { window.focus(); abrirDiario(filtro); } n.close(); }; } catch {}
}
function verificarAvisos(lista) {
  const agora = {};
  lista.forEach((u) => { agora[u.id] = `${u.situacao || ""}|${u.tratado ? 1 : 0}|${prioDe(u)}|${u.situacaoEm || ""}`; });
  const porAssinar = lista.filter((u) => !u.tratado && u.situacao === "Ofício por assinar").length;
  badgePorAssinar = porAssinar; atualizarBadge();
  if (avisosVistos === null) { avisosVistos = agora; return; } // primeira leitura: não avisar do que já existia
  const eus = new Set([euNome(), quem()].filter(Boolean));
  const fuiEu = (n) => n && eus.has(n);
  const meu = (u) => fuiEu(u.criadoPor);
  const minha = (u) => [...eus].some((n) => edocDe(u, n));
  // cada aviso diz a urgência e, ao clicar, abre o Edoc
  const enviar = (u, acao, extra) => {
    const urg = PRIO[prioDe(u)] || "Urgente";
    avisar(`${urg} · ${acao}`, `${u.edoc}${u.assunto ? " — " + u.assunto : ""}${extra ? " · " + extra : ""}${linkDe(u) ? "\nClique para abrir no Edoc." : ""}`, u.situacao || "", linkDe(u));
  };
  lista.forEach((u) => {
    const antes = avisosVistos[u.id];
    const [sitAntes, tratAntes, , emAntes] = (antes || "").split("|");
    if (u.tratado) {
      if (!antes || tratAntes === "1" || fuiEu(u.tratadoPor)) return;
      if (notifPref.muito && !(notifPref.meu && minha(u))) enviar(u, "Edoc tratado", u.tratadoPor ? "por " + u.tratadoPor : "");
      return;
    }
    if (!antes) {
      if (fuiEu(u.criadoPor) || !notifPref.assinar) return;
      enviar(u, u.situacao === "Ofício por assinar" ? "Novo ofício por assinar" : "Novo Edoc urgente", u.criadoPor ? "adicionado por " + u.criadoPor : "");
      return;
    }
    if (u.situacao === sitAntes && (u.situacaoEm || "") === emAntes) return;
    if (fuiEu(u.situacaoPor)) return;
    if (u.situacao === DEVOLVIDO) {
      const paraMim = fuiEu(u.devolucao && u.devolucao.para) || (!(u.devolucao && u.devolucao.para) && meu(u));
      if ((notifPref.muito || paraMim) && !(notifPref.meu && minha(u)))
        enviar(u, fuiEu(u.devolucao && u.devolucao.para) ? "Ofício devolvido para si corrigir" : "Ofício devolvido para correção", [u.devolucao && u.devolucao.por ? "por " + u.devolucao.por : "", u.devolucao && u.devolucao.motivo].filter(Boolean).join(": "));
    } else if (u.situacao === POR_ENVIAR) {
      if (minha(u) && !notifPref.meu) enviar(u, "Ofício assinado, por enviar", u.situacaoPor ? "assinado por " + u.situacaoPor : "");
    } else if (u.situacao === "Ofício por assinar" && notifPref.assinar)
      enviar(u, sitAntes === DEVOLVIDO ? "Ofício corrigido, reenviado para assinatura" : "Ofício por assinar", u.situacaoPor ? "por " + u.situacaoPor : "");
  });
  avisosVistos = agora;
}
// «Os meus Edocs»: qualquer alteração feita por outra pessoa a um Edoc que adicionei, de que sou responsável
// ou que me foi devolvido. Lê o histórico (cada alteração fica lá registada com quem a fez).
let histAvisados = null;
function avisosDoHistorico(lista) {
  const ids = new Set(lista.map((h) => h.id));
  if (histAvisados === null) { histAvisados = ids; return; } // primeira leitura: não avisar do que já existia
  const novos = lista.filter((h) => !histAvisados.has(h.id)); histAvisados = ids;
  if (!notifPref.meu || !novos.length) return;
  const eus = new Set([euNome(), quem()].filter(Boolean));
  novos.forEach((h) => {
    if (!h.por || eus.has(h.por)) return;
    let u = est.urgentes.find((x) => x.id === h.uid);
    if (!u && h.copia) { try { u = JSON.parse(h.copia); } catch {} }
    u = { edoc: h.edoc, assunto: h.assunto, link: h.link, prio: h.prio, ...(u || {}), id: h.uid };
    const minha = [...eus].some((n) => edocDe(u, n)) || (h.para && eus.has(h.para));
    if (!minha) return;
    const extra = [`por ${h.por}`, h.motivo].filter(Boolean).join(": ");
    avisar(`${PRIO[prioDe(u)] || "Urgente"} · ${h.acao}`, `${u.edoc || ""}${u.assunto ? " — " + u.assunto : ""} · ${extra}${linkDe(u) ? "\nClique para abrir no Edoc." : ""}`, u.situacao || "", linkDe(u));
  });
}
function abrirDiario(filtro) {
  if (!est.user) return;
  opcoesResp(); if (typeof filtro === "string") urgFiltro = filtro; desenharUrgentes(); mostrar("vDiario");
}
function desenharNotif() {
  const sup = "Notification" in window;
  $("notifAssinar").checked = !!notifPref.assinar; $("notifMuito").checked = !!notifPref.muito; $("notifMeu").checked = !!notifPref.meu;
  const perm = sup ? Notification.permission : "denied";
  const ligado = (notifPref.assinar || notifPref.muito || notifPref.meu) && perm === "granted";
  $("notifEst").textContent = !sup ? "(este browser não suporta)" : perm === "denied" ? "(bloqueadas no browser)" : ligado ? "(ligadas)" : "(desligadas)";
  $("notifEst").className = "notif-est" + (ligado ? " on" : "");
}
async function mudarNotif() {
  notifPref = { assinar: $("notifAssinar").checked, muito: $("notifMuito").checked, meu: $("notifMeu").checked };
  const algum = notifPref.assinar || notifPref.muito || notifPref.meu;
  if (algum && "Notification" in window && Notification.permission === "default") {
    try { await Notification.requestPermission(); } catch {}
  }
  if ("Notification" in window && Notification.permission === "denied" && algum) {
    $("urgStatus").textContent = "As notificações estão bloqueadas: permita-as nas definições do site (cadeado ao lado do endereço)."; $("urgStatus").className = "status err";
  }
  try { localStorage.setItem(NOTIF_KEY, JSON.stringify(notifPref)); } catch {}
  desenharNotif();
}
["notifAssinar", "notifMuito", "notifMeu"].forEach((id) => $(id).addEventListener("change", mudarNotif));
$("btnNotifTeste").addEventListener("click", async () => {
  if ("Notification" in window && Notification.permission === "default") { try { await Notification.requestPermission(); } catch {} }
  desenharNotif();
  if (!("Notification" in window) || Notification.permission !== "granted") { $("urgStatus").textContent = "Permita as notificações para este site para receber avisos."; $("urgStatus").className = "status err"; return; }
  avisar("Teste — Kaizen Secretaria", "Os avisos estão a funcionar neste computador.", "Ofício por assinar", "", true);
});
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data && e.data.abrir === "diario") abrirDiario(e.data.filtro); });
desenharNotif();

/* ---------------- Ferramentas: modelos de resposta e verificação de ofícios ---------------- */
const MODELOS = MODELOS_OFICIO.map((m) => [m.t, m.x, m.g]);
let modAtual = 0;
function desenharModelos() {
  const grupos = [...new Set(MODELOS.map((m) => m[2]))];
  $("modTabs").innerHTML = grupos.map((g) => `<div class="mod-g"><span class="mod-gt">${esc(g)}</span>${MODELOS.map(([t, , gg], i) => gg !== g ? "" : `<button type="button" class="fchip${i === modAtual ? " on" : ""}" data-mod="${i}" aria-pressed="${i === modAtual}">${esc(t)}</button>`).join("")}</div>`).join("");
  $("modTexto").value = MODELOS[modAtual][1]; $("modStatus").textContent = "";
}
$("modTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-mod]"); if (!b) return; modAtual = +b.dataset.mod; desenharModelos(); });
$("btnModAssinar").addEventListener("click", () => {
  const box = $("modAssinar"); if (box.innerHTML) { box.innerHTML = ""; return; }
  box.innerHTML = formAssinar($("modTexto").value); box.querySelector('[name="link"]').focus();
});
$("modAssinar").addEventListener("click", (e) => { if (e.target.closest("[data-fechar-assinar]")) $("modAssinar").innerHTML = ""; });
$("modAssinar").addEventListener("submit", async (e) => {
  const f = e.target.closest("form.assinar"); if (!f) return; e.preventDefault();
  if (await submeterAssinar(f, $("modStatus"))) $("modAssinar").innerHTML = "";
});
$("btnModWord").addEventListener("click", async () => {
  const st = $("modStatus");
  try { await passarAWord($("modTexto").value); st.textContent = "Word descarregado: reveja os campos entre [ ]."; st.className = "status"; }
  catch { st.textContent = "Não consegui gerar o Word."; st.className = "status err"; }
});
$("btnModCopiar").addEventListener("click", async () => {
  const st = $("modStatus");
  try { await navigator.clipboard.writeText($("modTexto").value); st.textContent = "Texto copiado."; st.className = "status"; }
  catch { $("modTexto").select(); st.textContent = "Selecionei o texto: use Ctrl+C para copiar."; st.className = "status"; }
});
desenharModelos();

const VERIFICAR = [
  "Nome e morada ou e-mail do destinatário confirmados no 1.º registo do Edoc (não copiados de outro processo)",
  "Referência do Edoc e, se houver, do processo original indicadas no ofício",
  "O texto responde ao que o munícipe pediu, com o ponto de situação ou a solução",
  "Só os dados pessoais necessários; sem dados de terceiros no texto nem nos anexos (RGPD)",
  "Se a decisão for desfavorável: indicar a audiência prévia ou os meios e prazos para reagir (arts. 114.º e 121.º CPA)",
  "Ofício enviado para assinatura no próprio dia",
  "Depois do envio: comprovativo anexado no Edoc e nota com o destinatário certo",
];
let chk = {};
try { chk = JSON.parse(localStorage.getItem("kz-chk-oficio") || "{}"); } catch {}
function desenharChk() {
  $("chkLista").innerHTML = VERIFICAR.map((t, i) => `<label class="chk-i riscar"><input type="checkbox" data-chk="${i}"${chk[i] ? " checked" : ""}><span>${esc(t)}</span></label>`).join("");
  const n = VERIFICAR.filter((_, i) => chk[i]).length;
  $("chkStatus").textContent = n === VERIFICAR.length ? "Tudo verificado — pode enviar." : `${n} de ${VERIFICAR.length} verificados`;
  $("chkStatus").className = n === VERIFICAR.length ? "status ok-t" : "status";
}
$("chkLista").addEventListener("change", (e) => { const c = e.target.closest("[data-chk]"); if (!c) return; chk[c.dataset.chk] = c.checked; try { localStorage.setItem("kz-chk-oficio", JSON.stringify(chk)); } catch {} desenharChk(); });
$("btnChkLimpar").addEventListener("click", () => { chk = {}; try { localStorage.removeItem("kz-chk-oficio"); } catch {} desenharChk(); });
desenharChk();

/* ---------------- Recados (post-its à direita do Trabalho diário) ---------------- */
const isoMais = (dias) => { const d = new Date(); d.setDate(d.getDate() + dias); return d.toISOString().slice(0, 10); };
function ehMsg(t, erro) { $("ehStatus").textContent = t; $("ehStatus").className = "status" + (erro ? " err" : ""); }

/* ---------------- Trabalhador(a) da semana (votação da equipa) ----------------
   Cada pessoa vota uma vez por semana (pode mudar até domingo) num(a) colega, com uma alcunha e um motivo opcional.
   A chefia vota mas não entra na votação. O resultado é o da semana anterior e muda à segunda-feira.
   As distinções extra (Relâmpago, Madrugador(a), Resgate) saem dos Edocs tratados nessa semana. */
const COL_VOTOS = "kaizen_votos";
const ALCUNHAS = [
  ["Destruidor de eDocs", "Destruidora de eDocs"], ["Máquina de arquivar", "Máquina de arquivar"], ["Terror das pendências", "Terror das pendências"],
  ["Rei do ofício", "Rainha do ofício"], ["Salva-vidas da Secretaria", "Salva-vidas da Secretaria"], ["Ninja do eDoc", "Ninja do eDoc"],
  ["Lenda do arquivo", "Lenda do arquivo"], ["Exterminador de prazos", "Exterminadora de prazos"], ["Mestre da paciência", "Mestra da paciência"], ["Colega 5 estrelas", "Colega 5 estrelas"]
];
const FEMININOS = new Set(["ines", "isabel", "raquel", "beatriz", "carmen", "rute", "ruth", "lurdes", "merces", "luz", "ester", "miriam", "lilian", "noemi"]);
const eFem = (nome) => { const p = String(nome || "").trim().split(/\s+/)[0].normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); return FEMININOS.has(p) || /a$/.test(p); };
const alcunhaDe = (i, nome) => { const a = ALCUNHAS[i]; return a ? a[eFem(nome) ? 1 : 0] : ""; };
const FRASES_MESTRE = [
  (n, v) => `${v === 1 ? "Um voto" : `${v} votos`}! Nem o arquivo morto aguenta este ritmo.`,
  (n) => `${n.split(" ")[0]}, a Secretaria agradece. Eu também, que fico com menos trabalho.`,
  (n) => `Dizem que os eDocs fogem quando ouvem o nome ${n.split(" ")[0]}.`,
  () => "Medalha merecida. Agora não te habitues: para a semana há mais.",
  (n) => `Kaizen é isto: melhorar um bocadinho todos os dias. ${n.split(" ")[0]} melhorou um bocadão.`,
  () => "Se houvesse Óscares para a Secretaria, já tinhas a estatueta."
];
const segunda = (d = new Date()) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
const semanaAnt = () => { const d = new Date(segunda() + "T12:00:00"); d.setDate(d.getDate() - 7); return segunda(d); };
const fimSemana = (seg) => { const d = new Date(seg + "T12:00:00"); d.setDate(d.getDate() + 4); return d.toISOString().slice(0, 10); };
const textoSemana = (seg) => { const a = new Date(seg + "T12:00:00"), b = new Date(fimSemana(seg) + "T12:00:00"), m = (d) => d.toLocaleDateString("pt-PT", { month: "long" }); return a.getMonth() === b.getMonth() ? `${a.getDate()} a ${b.getDate()} de ${m(b)}` : `${a.getDate()} de ${m(a)} a ${b.getDate()} de ${m(b)}`; };
est.votos = {};
let tdsAberto = false;
// o quadro da medalha começa sempre minimizado; abre ao carregar no título
let tdsExp = false;
function ouvirVotos() {
  if (!fb || ouvirVotos.feito) return; ouvirVotos.feito = true;
  fb.D.onValue(fb.D.query(fb.D.ref(fb.db, COL_VOTOS), fb.D.orderByKey(), fb.D.startAt(semanaAnt())), (snap) => { est.votos = snap.val() || {}; desenharTds(); }, () => {});
}
const votaveis = () => EQUIPA.map((p) => p.nome).filter((n) => n && n !== QUEM_ASSINA);
function distincoes(seg) {
  const fim = fimSemana(seg) + "T23:59", trat = est.urgentes.filter((u) => u.tratado && u.tratadoPor && u.tratadoPor !== QUEM_ASSINA && u.tratadoEm >= seg && u.tratadoEm <= fim && votaveis().includes(u.tratadoPor));
  if (!trat.length) return [];
  const out = [], por = {};
  trat.forEach((u) => { (por[u.tratadoPor] = por[u.tratadoPor] || []).push(u); });
  const horas = (u) => (Date.parse(u.tratadoEm) - Date.parse(u.criadoEm)) / 36e5;
  const media = Object.entries(por).filter(([, l]) => l.length >= 2).map(([n, l]) => [n, l.reduce((a, u) => a + Math.max(0, horas(u)), 0) / l.length]).sort((a, b) => a[1] - b[1])[0];
  if (media) out.push({ ic: "raio", t: "Relâmpago", n: media[0], d: media[1] < 24 ? `tratou em ${Math.max(1, Math.round(media[1]))} h, em média` : `tratou em ${(media[1] / 24).toFixed(1).replace(".", ",")} dias, em média` });
  const hm = (u) => { const d = new Date(u.tratadoEm); return d.getHours() * 60 + d.getMinutes(); };
  const cedo = trat.filter((u) => hm(u) >= 6 * 60).sort((a, b) => hm(a) - hm(b))[0];
  if (cedo) { const d = new Date(cedo.tratadoEm); out.push({ ic: "sol", t: eFem(cedo.tratadoPor) ? "Madrugadora" : "Madrugador", n: cedo.tratadoPor, d: `eDoc tratado às ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` }); }
  const velho = trat.slice().sort((a, b) => horas(b) - horas(a))[0];
  if (velho && horas(velho) >= 48) out.push({ ic: "escudo", t: "Resgate da semana", n: velho.tratadoPor, d: `salvou um eDoc parado há ${Math.round(horas(velho) / 24)} dias` });
  return out;
}
const ICONES = {
  raio: '<path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="currentColor"/>',
  sol: '<circle cx="12" cy="13" r="5" fill="currentColor"/><path d="M12 2v4M4.9 5.9l2.8 2.8M2 13h4M19.1 5.9l-2.8 2.8M22 13h-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  escudo: '<path d="M12 2 3 6v6c0 5 4 9 9 10 5-1 9-5 9-10V6z" fill="currentColor"/>'
};
const medalhaSVG = (txt) => `<svg viewBox="0 0 120 140" width="104" height="122" aria-hidden="true"><defs><radialGradient id="tdsG" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#fff1b8"/><stop offset=".55" stop-color="#e8b84a"/><stop offset="1" stop-color="#b9852a"/></radialGradient></defs><path d="M38 6h18l10 34H48z" fill="#1f4e79"/><path d="M82 6H64L54 40h18z" fill="#2a78d6"/><circle cx="60" cy="82" r="46" fill="url(#tdsG)" stroke="#a8781c" stroke-width="3"/><circle cx="60" cy="82" r="36" fill="none" stroke="#fff3c4" stroke-opacity=".55" stroke-width="2" stroke-dasharray="3 4"/><g fill="#8a6414" opacity=".55"><path d="M24 92c4 12 12 20 22 24-8-8-12-16-13-26z"/><path d="M96 92c-4 12-12 20-22 24 8-8 12-16 13-26z"/></g><text x="60" y="94" text-anchor="middle" font-family="Public Sans,system-ui" font-weight="800" font-size="${txt.length > 2 ? 24 : 30}" fill="#5c420c">${esc(txt)}</text></svg>`;
function desenharTds() {
  const el = $("tds"); if (!el) return;
  if (!est.user) { el.hidden = true; return; }
  ouvirVotos();
  el.hidden = false;
  const ant = semanaAnt(), atual = segunda(), vAnt = Object.values(est.votos[ant] || {}).filter((v) => v && v.em), vAt = est.votos[atual] || {};
  const uid = est.user.uid, meu = vAt[uid], eu = euNome();
  // resultado da semana passada
  const cont = {}; vAnt.forEach((v) => { if (votaveis().includes(v.em)) cont[v.em] = (cont[v.em] || 0) + 1; });
  const max = Math.max(0, ...Object.values(cont));
  let venc = Object.keys(cont).filter((n) => cont[n] === max && max > 0).sort(), desempate = "";
  // empate: ganha quem tratou mais Edocs nessa semana; se também empatarem, a medalha é partilhada
  if (venc.length > 1) {
    const fimAnt = fimSemana(ant) + "T23:59", nTrat = (n) => est.urgentes.filter((u) => u.tratado && u.tratadoPor === n && u.tratadoEm >= ant && u.tratadoEm <= fimAnt).length;
    const t = venc.map((n) => [n, nTrat(n)]).sort((a, b) => b[1] - a[1]);
    if (t[0][1] > t[1][1]) { desempate = `Empate a ${max} ${max === 1 ? "voto" : "votos"}: desempatou pelos Edocs tratados nessa semana (${t.filter((x) => venc.includes(x[0])).map((x) => `${x[0].split(" ")[0]} ${x[1]}`).join(", ")}).`; venc = [t[0][0]]; }
    else desempate = `Empate a ${max} ${max === 1 ? "voto" : "votos"} e também nos Edocs tratados: a medalha é partilhada.`;
  }
  let topo;
  if (venc.length) {
    const nomes = venc.join(" e "), dos = vAnt.filter((v) => venc.includes(v.em));
    // alcunha mais votada: das da lista (no género de quem ganhou) ou escrita pelos colegas
    const alc = {}; dos.forEach((v) => { const k = v.alcLivre ? "t:" + String(v.alcLivre).trim() : v.alc != null && ALCUNHAS[v.alc] ? "i:" + v.alc : ""; if (k && k !== "t:") alc[k] = (alc[k] || 0) + 1; });
    const kAlc = Object.keys(alc).sort((a, b) => alc[b] - alc[a])[0] || "";
    const alcunha = venc.length > 1 ? "Empate na Secretaria" : kAlc.startsWith("t:") ? kAlc.slice(2) : kAlc ? alcunhaDe(+kAlc.slice(2), venc[0]) : "";
    const motivos = dos.map((v) => String(v.motivo || "").trim()).filter(Boolean).slice(0, 3);
    const n = ant.split("-").reduce((a, x) => a + +x, 0), frase = FRASES_MESTRE[n % FRASES_MESTRE.length](venc[0], max);
    topo = `<div class="tds-main"><div class="tds-medalha">${medalhaSVG(venc.length === 1 ? iniciais(venc[0]) : venc.length + "x")}</div>
      <div class="tds-txt"><div class="tds-nome">${esc(nomes)}</div>${alcunha ? `<div class="tds-titulo">${esc(alcunha)}</div>` : ""}<div class="tds-num"><b>${max}</b> ${max === 1 ? "voto" : "votos"} da equipa${venc.length > 1 ? " cada" : ""} <span>·</span> <b>${vAnt.length}</b> ${vAnt.length === 1 ? "pessoa votou" : "pessoas votaram"}</div>
      ${desempate ? `<div class="tds-desemp">${esc(desempate)}</div>` : ""}
      ${motivos.length ? `<ul class="tds-mot">${motivos.map((m) => `<li>«${esc(m)}»</li>`).join("")}</ul>` : ""}</div>
      <div class="tds-mestre"><div class="tds-bal">${esc(frase)}</div><img src="icons/mestre-busto.webp" alt="" width="64" height="64"></div></div>`;
  } else {
    topo = `<div class="tds-main tds-vazio"><div class="tds-medalha">${medalhaSVG("?")}</div><div class="tds-txt"><div class="tds-nome">A medalha ainda está guardada</div><div class="tds-num">Votem esta semana: na segunda-feira aparece aqui quem a equipa escolheu.</div></div>
      <div class="tds-mestre"><div class="tds-bal">Eu guardo a medalha até lá. Não a vendo, prometo.</div><img src="icons/mestre-busto.webp" alt="" width="64" height="64"></div></div>`;
  }
  const dist = distincoes(ant);
  const outros = dist.length ? `<div class="tds-outros">${dist.map((d) => `<div class="tds-o"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${ICONES[d.ic]}</svg><div><small>${esc(d.t)}</small><b>${esc(d.n)}</b><span>${esc(d.d)}</span></div></div>`).join("")}</div>` : "";
  // votação desta semana
  const total = votaveis().length + (votaveis().includes(QUEM_ASSINA) ? 0 : 1), nVot = Object.keys(vAt).length;
  const opcoes = votaveis().filter((n) => n !== eu);
  const form = `<form class="tds-form" id="tdsForm" ${tdsAberto ? "" : "hidden"} autocomplete="off">
      <label class="f">Quem merece a medalha?<select id="tdsEm" required><option value="">Escolher colega…</option>${opcoes.map((n) => `<option ${meu && meu.em === n ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
      <label class="f">Alcunha<select id="tdsAlc">${ALCUNHAS.map((a, i) => `<option value="${i}" ${meu && !meu.alcLivre && meu.alc === i ? "selected" : ""}>${esc(a[0] === a[1] ? a[0] : a[0] + " / " + a[1].split(" ")[0])}</option>`).join("")}<option value="livre" ${meu && meu.alcLivre ? "selected" : ""}>Outra: escrever a minha…</option></select></label>
      <label class="f" id="tdsLivreBox" ${meu && meu.alcLivre ? "" : "hidden"}>A sua alcunha<input type="text" id="tdsLivre" maxlength="40" value="${esc((meu && meu.alcLivre) || "")}" placeholder="Ex.: Furacão do arquivo"></label>
      <label class="f">Porquê? <span class="muted">(opcional, anónimo)</span><input type="text" id="tdsMot" maxlength="90" value="${esc((meu && meu.motivo) || "")}" placeholder="Ex.: despachou os ofícios todos antes do almoço"></label>
      <div class="tds-acts"><button class="btn primary" type="submit">${meu ? "Mudar o meu voto" : "Votar"}</button><button class="btn ghost" type="button" id="tdsCanc">Cancelar</button></div></form>`;
  // como está a votação desta semana: só o número de votos de cada pessoa, nunca quem votou
  const ca = {}; Object.values(vAt).forEach((v) => { if (v && votaveis().includes(v.em)) ca[v.em] = (ca[v.em] || 0) + 1; });
  const rk = Object.entries(ca).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), mx = rk.length ? rk[0][1] : 1;
  const placar = `<div class="tds-placar"><div class="tds-pcab"><b>Como está a votação desta semana</b><span class="muted small">só o número de votos; ninguém vê quem votou em quem</span></div>${rk.length ? rk.map(([n, c]) => `<div class="tds-pl${c === mx ? " lider" : ""}"><span class="tds-pn">${esc(n)}</span><span class="tds-pb"><i style="width:${Math.max(6, c / mx * 100)}%"></i></span><span class="tds-pc">${c}</span></div>`).join("") : `<p class="muted small" style="margin:4px 0 0">Ainda ninguém votou esta semana.</p>`}</div>`;
  const rod = `<div class="tds-rod"><span>Votação de ${esc(textoSemana(atual))}: <b>${nVot}</b> de ${total} já ${nVot === 1 ? "votou" : "votaram"}.${meu ? ` O seu voto foi em <b>${esc(meu.em)}</b> (só você vê isto).` : ""} O resultado aparece na segunda-feira.</span>
    <span class="tds-bts">${eu ? `<button class="btn small ${meu ? "ghost" : "primary"}" type="button" id="tdsVotar">${meu ? "Mudar voto" : "Votar"}</button>` : ""}<button class="btn small ghost" type="button" id="tdsComo">Como funciona</button></span></div>
    <p class="muted small tds-como" id="tdsComoTxt" hidden>Cada pessoa da equipa vota uma vez por semana num(a) colega (não pode votar em si) e escolhe uma alcunha da lista ou escreve a sua. Pode mudar o voto até domingo. Os votos são anónimos: ninguém vê em quem votou. A chefia vota mas não entra na votação. Durante a semana vê-se quantos votos tem cada pessoa (nunca quem votou). Na segunda-feira aparece quem teve mais votos na semana anterior, com a alcunha mais escolhida e alguns motivos. Em caso de empate ganha quem tratou mais Edocs nessa semana; se também empatarem, a medalha é partilhada. As distinções de baixo saem dos Edocs tratados nessa semana.</p>`;
  el.classList.toggle("tds-min", !tdsExp);
  el.innerHTML = `<button type="button" class="tds-cab" id="tdsCab" aria-expanded="${tdsExp}" aria-controls="tdsCorpo" title="${tdsExp ? "Minimizar" : "Expandir"}"><span class="tds-k">${venc.length && venc.every(eFem) ? "Trabalhadora" : "Trabalhador"} da semana</span><span class="tds-sem">semana de ${esc(textoSemana(ant))}</span><svg class="tds-chev" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="tds-corpo" id="tdsCorpo" ${tdsExp ? "" : "hidden"}>${topo}${outros}${placar}${form}${rod}<p class="status" id="tdsStatus"></p></div>`;
  $("tdsCab").onclick = () => { tdsExp = !tdsExp; desenharTds(); };
  const f = $("tdsForm");
  if ($("tdsVotar")) $("tdsVotar").onclick = () => { tdsAberto = true; f.hidden = false; $("tdsEm").focus(); };
  $("tdsCanc").onclick = () => { tdsAberto = false; f.hidden = true; };
  $("tdsComo").onclick = () => { $("tdsComoTxt").hidden = !$("tdsComoTxt").hidden; };
  $("tdsAlc").onchange = () => { const l = $("tdsAlc").value === "livre"; $("tdsLivreBox").hidden = !l; if (l) $("tdsLivre").focus(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const em = $("tdsEm").value; if (!em) return;
    const st = $("tdsStatus");
    try {
      const livre = $("tdsAlc").value === "livre" ? $("tdsLivre").value.replace(/\s+/g, " ").trim().slice(0, 40) : "";
      if ($("tdsAlc").value === "livre" && !livre) { st.textContent = "Escreva a alcunha ou escolha uma da lista."; st.className = "status err"; $("tdsLivre").focus(); return; }
      await fb.D.set(fb.D.ref(fb.db, `${COL_VOTOS}/${segunda()}/${uid}`), { em, ...(livre ? { alcLivre: livre } : { alc: +$("tdsAlc").value }), motivo: $("tdsMot").value.trim().slice(0, 90), em_: new Date().toISOString() });
      tdsAberto = false; st.textContent = "Voto guardado. Obrigado!"; st.className = "status";
    } catch { st.textContent = "Não consegui guardar o voto. Tente outra vez."; st.className = "status err"; }
  };
}

function desenharEquipaHoje() {
  desenharTds();
  { const { e, nota } = equipaDeHoje(); const el = $("horHoje");
    if (el) el.innerHTML = e || nota || tempo[hoje()] ? `<span class="muted small">Hoje</span>${tempoHTML(hoje(), false)}${e ? `<span class="hor-chip" style="background:${esc(e.cor)};color:${corTexto(e.cor)}">Equipa ${esc(e.nome)}</span>` : ""}${nota ? `<span class="small">${esc(nota)}</span>` : ""}` : ""; }
  const rec = est.recados.filter((r) => r.texto && (r.ate || "") >= hoje()).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
  $("recLista").innerHTML = rec.map((r, i) => `<div class="recado c${i % 3}"><p>${esc(r.texto)}</p><div class="rec-meta"><span>${esc(r.criadoPor || "")} · até ${esc(fmt(r.ate))}</span><button type="button" class="rec-x" data-rec-rm="${esc(r.id)}" aria-label="Retirar recado">Retirar</button></div></div>`).join("");
  $("recVazio").hidden = !!rec.length || !$("recForm").hidden;
  // recados expirados há mais de 30 dias são apagados (limpeza)
  est.recados.filter((r) => r.ate && r.ate < isoMais(-30)).forEach((r) => fb.D.remove(fb.D.ref(fb.db, `${COL_RECADOS}/${r.id}`)).catch(() => {}));
}
function abrirForm(qual) {
  ["recForm"].forEach((id) => { $(id).hidden = id !== qual || !$(id).hidden; });
  $("btnRecadoNovo").setAttribute("aria-expanded", String(!$("recForm").hidden));
  desenharEquipaHoje();
  if (!$("recForm").hidden) { if (!$("recAte").value) $("recAte").value = isoMais(7); $("recTexto").focus(); }
}
$("btnRecadoNovo").addEventListener("click", () => abrirForm("recForm"));
$("recForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const texto = $("recTexto").value.trim().slice(0, 200), ate = $("recAte").value;
  if (!texto || !isoData(ate)) return;
  try { await fb.D.set(fb.D.push(fb.D.ref(fb.db, COL_RECADOS)), { texto, ate, criadoPor: euNome() || quem(), criadoEm: new Date().toISOString() });
    $("recTexto").value = ""; $("recAte").value = ""; abrirForm(""); ehMsg("Recado afixado."); } catch { ehMsg("Não consegui guardar o recado.", true); }
});
$("equipaHoje").addEventListener("click", async (e) => {
  const r = e.target.closest("[data-rec-rm]");
  if (!r || !confirm("Retirar este recado?")) return;
  try { await fb.D.remove(fb.D.ref(fb.db, `${COL_RECADOS}/${r.dataset.recRm}`)); } catch { ehMsg("Não consegui apagar.", true); }
});

/* ---------------- Horário das equipas ---------------- */
est.horario = est.horario || { equipas: {}, dias: {} };
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const DIAS_SEM = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
let horMes = hoje().slice(0, 7), horSel = null;
const isoD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const eqsOrd = () => Object.entries(est.horario.equipas).map(([id, e]) => ({ id, ...e })).sort((a, b) => (a.ordem ?? 99) - (b.ordem ?? 99) || String(a.nome).localeCompare(b.nome, "pt"));
const corTexto = (hex) => { const h = String(hex || "#ffffff").replace("#", ""); const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 255); return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#1b1b1b" : "#ffffff"; };
const horMsg = (t, erro) => { $("horStatus").textContent = t; $("horStatus").className = "status" + (erro ? " err" : ""); };
/* ---------------- Código postal de uma rua (dados CTT por concelho, carregados só quando se usa) ---------------- */
const cpCache = {}; let cpT = 0, cpConcOk = false;
async function cpPrepararConcelhos() {
  if (cpConcOk) return; cpConcOk = true;
  try {
    const l = await (await fetch("cp/concelhos.json")).json(), sel = $("cpConc"), atual = sel.value || "1308";
    const nomes = {}; l.forEach(([, n]) => { nomes[n] = (nomes[n] || 0) + 1; });
    sel.innerHTML = l.map(([c, n, d]) => `<option value="${esc(c)}">${esc(n)}${nomes[n] > 1 || c === "1308" ? ` (${esc(d)})` : ""}</option>`).join("");
    sel.value = (() => { try { return localStorage.getItem("kz-cp-conc") || atual; } catch { return atual; } })();
    if (!sel.value) sel.value = "1308";
  } catch { cpConcOk = false; }
}
const cpNorm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const CP_PALAVRAS_VAZIAS = new Set(["rua", "r", "av", "avenida", "travessa", "tv", "trav", "praca", "largo", "de", "da", "do", "das", "dos", "e"]);
// «Pares de 40 a 258», «Impares de 1479 a 1583», «Impares de 7 a fim», «n.º 208» → serve para este número?
function cpServe(troco, n) {
  if (!n || !troco) return true;
  const m = troco.match(/(Pares|Impares)\s+de\s+(\d+)\s+a\s+(\d+|fim)/i);
  if (m) return (n % 2 === 0) === /^pares/i.test(m[1]) && n >= +m[2] && (m[3] === "fim" || n <= +m[3]);
  const p = troco.match(/n\.º\s*(\d+)/); if (p) return +p[1] === n;
  const d = troco.match(/(\d+)\s+a\s+(\d+|fim)/i); if (d) return n >= +d[1] && (d[2] === "fim" || n <= +d[2]);
  return true;
}
async function cpProcurar() {
  const q = cpNorm($("cpRua").value), box = $("cpRes");
  if (q.length < 3) { box.innerHTML = ""; return; }
  const conc = $("cpConc").value || "1308";
  if (!cpCache[conc]) {
    box.innerHTML = `<p class="muted small">A carregar os códigos postais do concelho…</p>`;
    try { cpCache[conc] = (await (await fetch(`cp/${conc}.json`)).json()).map((r) => ({ r, k: cpNorm(`${r[0]} ${r[2]} ${r[3]} ${r[6]}`) })); }
    catch { box.innerHTML = `<p class="status err">Não consegui carregar os códigos postais. Verifique a internet.</p>`; return; }
  }
  if (q !== cpNorm($("cpRua").value) || conc !== $("cpConc").value) return;
  const cpDados = cpCache[conc];
  const pal = q.split(" ").filter((w) => !CP_PALAVRAS_VAZIAS.has(w));
  const termos = pal.length ? pal : q.split(" ");
  const n = parseInt($("cpNum").value, 10) || 0;
  let res = cpDados.filter((x) => termos.every((w) => x.k.includes(w)));
  const total = res.length;
  if (n) {
    // com número: ficam os troços cujo intervalo inclui o número; numa rua sem troços numerados, fica o código da rua toda
    const temNum = (t) => /\d+\s+a\s+(\d+|fim)|n\.º\s*\d+/i.test(t || "");
    const ruasNum = new Set(res.filter((x) => temNum(x.r[1])).map((x) => x.r[0] + "|" + x.r[3]));
    res = res.filter((x) => !x.r[6] && (temNum(x.r[1]) ? cpServe(x.r[1], n) : !ruasNum.has(x.r[0] + "|" + x.r[3]) && !x.r[1]));
  }
  // por rua; dentro de cada rua, sem troço primeiro e depois pela ordem dos números
  const num1 = (t) => { const m = String(t).match(/(\d+)/); return m ? +m[1] : -1; };
  res.sort((a, b) => a.r[0].localeCompare(b.r[0], "pt") || a.r[3].localeCompare(b.r[3], "pt") || (!!a.r[6] - !!b.r[6]) || num1(a.r[1]) - num1(b.r[1]));
  if (!res.length) { box.innerHTML = `<p class="empty">${total && n ? `Nenhum troço da rua corresponde ao n.º ${n}. Experimente sem o número.` : "Não encontrei esta rua neste concelho. Confirme o concelho, ou experimente só uma parte do nome (ex.: «Brito Capelo»)."}</p>`; return; }
  const cps = [...new Set(res.map((x) => x.r[4]))];
  box.innerHTML = (cps.length === 1 ? `<div class="cp-um"><span>Código postal</span><b>${esc(cps[0])} ${esc(res[0].r[5])}</b><button type="button" class="btn small" data-cp-copiar="${esc(cps[0] + " " + res[0].r[5])}">Copiar</button></div>` : "") +
    `<div class="scroll cp-tab"><table><thead><tr><th>Rua</th><th>Troço</th><th>Localidade</th><th>Código postal</th><th></th></tr></thead><tbody>${res.slice(0, 120).map((x) => {
      const [rua, tro, lugar, loc, cp, desig, cli] = x.r;
      return `<tr><td>${esc(rua)}${cli ? `<br><span class="muted small">${esc(cli)}</span>` : ""}</td><td>${esc(tro || (cli ? "Código próprio" : "Toda a rua"))}</td><td>${esc(lugar ? lugar + " · " : "")}${esc(loc)}</td><td class="nw"><b>${esc(cp)}</b> ${esc(desig)}</td><td><button type="button" class="btn small ghost" data-cp-copiar="${esc(cp + " " + desig)}">Copiar</button></td></tr>`;
    }).join("")}</tbody></table></div>${res.length > 120 ? `<p class="muted small">A mostrar 120 de ${res.length}. Escreva mais do nome para afinar.</p>` : ""}`;
}
$("cpRua").addEventListener("input", () => { clearTimeout(cpT); cpT = setTimeout(cpProcurar, 200); });
$("cpConc").addEventListener("change", () => { try { localStorage.setItem("kz-cp-conc", $("cpConc").value); } catch {} cpProcurar(); });
$("cpBox").addEventListener("toggle", () => { if ($("cpBox").open) cpPrepararConcelhos(); });
$("cpNum").addEventListener("input", () => { clearTimeout(cpT); cpT = setTimeout(cpProcurar, 200); });
$("cpRes").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-cp-copiar]"); if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.cpCopiar); const t = b.textContent; b.textContent = "Copiado"; setTimeout(() => { b.textContent = t; }, 1500); } catch {}
});

/* ---------------- Tempo em Matosinhos (Open-Meteo, sem chave; previsão até 16 dias) ---------------- */
const TEMPO_URL = "https://api.open-meteo.com/v1/forecast?latitude=41.1844&longitude=-8.6963&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe%2FLisbon&forecast_days=16";
let tempo = {};
const TEMPO_TIPO = (c) => c === 0 ? ["sol", "Céu limpo"] : c <= 2 ? ["parcial", "Pouco nublado"] : c === 3 ? ["nuvem", "Nublado"] : c === 45 || c === 48 ? ["nevoeiro", "Nevoeiro"]
  : c >= 51 && c <= 57 ? ["chuvisco", "Chuvisco"] : (c >= 61 && c <= 67) || (c >= 80 && c <= 82) ? ["chuva", c >= 80 ? "Aguaceiros" : "Chuva"] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ["neve", "Neve"] : c >= 95 ? ["trovoada", "Trovoada"] : ["nuvem", "Nublado"];
const ICONE_TEMPO = {
  sol: '<circle cx="12" cy="12" r="4.2" class="ts"/><path class="ts" d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  parcial: '<circle cx="9" cy="9" r="3.4" class="ts"/><path class="ts" d="M9 2.8v1.4M2.8 9h1.4M4.6 4.6l1 1M13.4 4.6l-1 1"/><path d="M8.5 19.5h9a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.5 1.2 2.9 2.9 0 0 0 .2 5.8z"/>',
  nuvem: '<path d="M7 18.5h10.5a4 4 0 0 0 .4-8 5.8 5.8 0 0 0-11 1.4A3.3 3.3 0 0 0 7 18.5z"/>',
  nevoeiro: '<path d="M7 13.5h10.5a3.6 3.6 0 0 0 .3-7.2 5.3 5.3 0 0 0-10.1 1.3A3 3 0 0 0 7 13.5z"/><path d="M4 17h16M6 20.5h12"/>',
  chuvisco: '<path d="M7 14.5h10.5a3.8 3.8 0 0 0 .4-7.6 5.5 5.5 0 0 0-10.4 1.3A3.2 3.2 0 0 0 7 14.5z"/><path class="tc" d="M9 18v.6M12.5 18v.6M16 18v.6M10.7 21v.6M14.3 21v.6"/>',
  chuva: '<path d="M7 14.5h10.5a3.8 3.8 0 0 0 .4-7.6 5.5 5.5 0 0 0-10.4 1.3A3.2 3.2 0 0 0 7 14.5z"/><path class="tc" d="M9 17.5l-1 3M13 17.5l-1 3M17 17.5l-1 3"/>',
  trovoada: '<path d="M7 14h10.5a3.8 3.8 0 0 0 .4-7.6 5.5 5.5 0 0 0-10.4 1.3A3.2 3.2 0 0 0 7 14z"/><path class="ts" d="M12.5 14.5l-2.2 3.6h3l-2 3.6"/>',
  neve: '<path d="M7 14.5h10.5a3.8 3.8 0 0 0 .4-7.6 5.5 5.5 0 0 0-10.4 1.3A3.2 3.2 0 0 0 7 14.5z"/><path class="tc" d="M9 18.5h.01M12.5 18.5h.01M16 18.5h.01M10.7 21h.01M14.3 21h.01"/>',
};
function tempoHTML(iso, curto = true) {
  const t = tempo[iso]; if (!t) return "";
  const [k, nome] = TEMPO_TIPO(t.c), dica = `Matosinhos: ${nome}, máx. ${t.max}° / mín. ${t.min}°${t.p != null ? `, chuva ${t.p}%` : ""}`;
  return `<span class="tempo t-${k}" title="${esc(dica)}" aria-label="${esc(dica)}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONE_TEMPO[k]}</svg>${t.max}°${curto ? "" : `<small>/${t.min}°</small>`}</span>`;
}
async function carregarTempo() {
  try {
    const c = JSON.parse(localStorage.getItem("kz-tempo") || "null");
    if (c && Date.now() - c.em < 2 * 3600e3 && c.dias) { tempo = c.dias; return; }
  } catch {}
  try {
    const r = await fetch(TEMPO_URL); if (!r.ok) return;
    const j = await r.json(), d = j.daily || {}, novo = {};
    (d.time || []).forEach((iso, i) => { novo[iso] = { c: d.weather_code[i], max: Math.round(d.temperature_2m_max[i]), min: Math.round(d.temperature_2m_min[i]), p: d.precipitation_probability_max ? d.precipitation_probability_max[i] : null }; });
    tempo = novo;
    try { localStorage.setItem("kz-tempo", JSON.stringify({ em: Date.now(), dias: novo })); } catch {}
  } catch {}
}
const atualizarTempo = () => carregarTempo().then(() => { desenharHorario(); try { desenharEquipaHoje(); } catch {} });
atualizarTempo();
// Com a app aberta o dia todo: volta a buscar a previsão de hora a hora (a cache dura 3 horas) e ao voltar à janela
setInterval(atualizarTempo, 3600e3);
document.addEventListener("visibilitychange", () => { if (!document.hidden) atualizarTempo(); });

function desenharHorario() {
  if (!$("horGrid")) return;
  const [y, m] = horMes.split("-").map(Number);
  $("horMes").textContent = `${MESES[m - 1]} ${y}`;
  const eqs = est.horario.equipas;
  $("horLeg").innerHTML = eqsOrd().map((e) => `<span class="hor-chip" style="background:${esc(e.cor)};color:${corTexto(e.cor)}">${esc(e.nome)}</span>`).join("");
  const ini = new Date(y, m - 1, 1); ini.setDate(1 - ((ini.getDay() + 6) % 7));
  const fim = new Date(y, m, 0); fim.setDate(fim.getDate() + ((7 - fim.getDay()) % 7));
  let html = DIAS_SEM.map((d, i) => `<div class="hor-h${i > 4 ? " fds" : ""}">${d}</div>`).join("");
  for (const d = new Date(ini); d <= fim; d.setDate(d.getDate() + 1)) {
    const iso = isoD(d), reg = est.horario.dias[iso] || {}, e = reg.eq && eqs[reg.eq];
    const fds = d.getDay() === 0 || d.getDay() === 6, fora = d.getMonth() !== m - 1, feriado = /feriado/i.test(reg.nota || "");
    html += `<button type="button" class="hor-d${fds ? " fds" : ""}${fora ? " fora" : ""}${iso === hoje() ? " hoje" : ""}${iso === horSel ? " sel" : ""}${feriado ? " fer" : ""}" data-dia="${iso}"
      ${e ? `style="--eq:${esc(e.cor)};--eqt:${corTexto(e.cor)}"` : ""} aria-label="${fmt(iso)}${e ? ", equipa " + esc(e.nome) : ""}${reg.nota ? ", " + esc(reg.nota) : ""}">
      <span class="hor-n">${d.getDate()}</span>${tempoHTML(iso)}${e ? `<span class="hor-eq">${esc(e.nome)}</span>` : ""}${reg.nota ? `<span class="hor-nota">${esc(reg.nota)}</span>` : ""}</button>`;
  }
  $("horGrid").innerHTML = html;
  $("horEdEq").innerHTML = `<option value="">— Nenhuma —</option>` + eqsOrd().map((e) => `<option value="${esc(e.id)}">${esc(e.nome)}</option>`).join("");
  if (!$("horEqsEditor").hidden) desenharEqsEditor();
}
function abrirDia(iso) {
  horSel = iso; const reg = est.horario.dias[iso] || {};
  $("horEd").hidden = false; $("horEdTit").textContent = `${["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"][new Date(iso + "T12:00").getDay()]}, ${fmt(iso)}`;
  if (tempo[iso]) { const t = tempo[iso]; $("horEdTit").textContent += ` · ${TEMPO_TIPO(t.c)[1]}, ${t.max}° / ${t.min}°${t.p != null ? `, chuva ${t.p}%` : ""}`; }
  desenharHorario(); $("horEdEq").value = reg.eq || ""; $("horEdNota").value = reg.nota || ""; $("horEdSemana").checked = false; $("horEdEq").focus();
}
$("btnHorario").addEventListener("click", () => { horMsg(""); desenharHorario(); mostrar("vHorario"); });
$("btnHorAnt").addEventListener("click", () => { const [y, m] = horMes.split("-").map(Number); horMes = isoD(new Date(y, m - 2, 1)).slice(0, 7); desenharHorario(); });
$("btnHorSeg").addEventListener("click", () => { const [y, m] = horMes.split("-").map(Number); horMes = isoD(new Date(y, m, 1)).slice(0, 7); desenharHorario(); });
$("btnHorHoje").addEventListener("click", () => { horMes = hoje().slice(0, 7); desenharHorario(); });
$("horGrid").addEventListener("click", (e) => { const b = e.target.closest("[data-dia]"); if (b) abrirDia(b.dataset.dia); });
$("btnHorEdFechar").addEventListener("click", () => { horSel = null; $("horEd").hidden = true; desenharHorario(); });
$("horEd").addEventListener("submit", async (e) => {
  e.preventDefault(); if (!horSel) return;
  const eq = $("horEdEq").value, nota = $("horEdNota").value.trim().slice(0, 200), upd = {}, por = euNome() || quem();
  upd[`dias/${horSel}`] = eq || nota ? { eq, nota, por } : null;
  if ($("horEdSemana").checked) {
    const d = new Date(horSel + "T12:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    for (let i = 0; i < 5; i++, d.setDate(d.getDate() + 1)) { const iso = isoD(d); if (iso === horSel) continue; const r = est.horario.dias[iso] || {}; upd[`dias/${iso}`] = eq || r.nota ? { eq, nota: r.nota || "", por } : null; }
  }
  try { await fb.D.update(fb.D.ref(fb.db, COL_HORARIO), upd); horMsg("Guardado."); } catch { horMsg("Não consegui guardar. Verifique a internet.", true); }
});
// equipas e cores
function desenharEqsEditor() {
  $("horEqsLista").innerHTML = eqsOrd().map((e) => `<div class="hor-eqr" data-eq="${esc(e.id)}"><input type="color" value="${esc(e.cor || "#cccccc")}" aria-label="Cor de ${esc(e.nome)}" data-eq-cor><input type="text" value="${esc(e.nome)}" maxlength="40" aria-label="Nome da equipa" data-eq-nome><button class="btn small ghost danger" type="button" data-eq-rm>Apagar</button></div>`).join("") || `<p class="muted small">Ainda não há equipas. Importe o Excel ou acrescente-as aqui.</p>`;
}
$("btnHorEquipas").addEventListener("click", () => { $("horEqsEditor").hidden = !$("horEqsEditor").hidden; $("btnHorEquipas").setAttribute("aria-expanded", String(!$("horEqsEditor").hidden)); desenharEqsEditor(); });
$("btnHorEqNova").addEventListener("click", async () => { try { await fb.D.set(fb.D.push(fb.D.ref(fb.db, `${COL_HORARIO}/equipas`)), { nome: "Nova equipa", cor: "#9ec5e8", ordem: eqsOrd().length + 1 }); } catch { horMsg("Não consegui guardar.", true); } });
$("horEqsLista").addEventListener("change", async (e) => {
  const r = e.target.closest("[data-eq]"); if (!r) return;
  const k = e.target.matches("[data-eq-cor]") ? "cor" : e.target.matches("[data-eq-nome]") ? "nome" : null; if (!k) return;
  const v = e.target.value.trim(); if (!v) return;
  try { await fb.D.update(fb.D.ref(fb.db, `${COL_HORARIO}/equipas/${r.dataset.eq}`), { [k]: v }); } catch { horMsg("Não consegui guardar.", true); }
});
$("horEqsLista").addEventListener("click", async (e) => {
  if (!e.target.closest("[data-eq-rm]")) return; const r = e.target.closest("[data-eq]"); const eq = est.horario.equipas[r.dataset.eq];
  const usados = Object.values(est.horario.dias).filter((d) => d.eq === r.dataset.eq).length;
  if (!confirm(`Apagar a equipa «${eq?.nome}»?${usados ? ` Está marcada em ${usados} dia(s), que ficam sem equipa.` : ""}`)) return;
  const upd = { [`equipas/${r.dataset.eq}`]: null }; Object.entries(est.horario.dias).forEach(([d, v]) => { if (v.eq === r.dataset.eq) upd[`dias/${d}/eq`] = ""; });
  try { await fb.D.update(fb.D.ref(fb.db, COL_HORARIO), upd); } catch { horMsg("Não consegui apagar.", true); }
});
// Importar o Excel do horário: cada folha é um mês; a cor de cada dia diz a equipa (legenda «Equipa N - Nome»); a linha de baixo tem as notas.
$("btnHorImportar").addEventListener("click", () => $("horFicheiro").click());
async function lerHorarioXlsx(buf) {
  const z = await JSZip.loadAsync(buf);
  const txt = async (n) => (z.file(n) ? await z.file(n).async("string") : "");
  const ss = [...(await txt("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlTxt([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const th = await txt("xl/theme/theme1.xml");
  const tema = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((k) => { const m = th.match(new RegExp(`<a:${k}>[\\s\\S]*?(?:srgbClr val|lastClr)="([0-9A-Fa-f]{6})"`)); return m ? m[1] : "FFFFFF"; });
  const st = await txt("xl/styles.xml");
  const fills = [...((st.match(/<fills[^>]*>([\s\S]*?)<\/fills>/) || [])[1] || "").matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((f) => {
    if (!/patternType="solid"/.test(f[1])) return null;
    const fg = (f[1].match(/<fgColor([^>]*)\/?>/) || [])[1] || ""; const rgb = (fg.match(/rgb="[0-9A-Fa-f]{0,2}([0-9A-Fa-f]{6})"/) || [])[1];
    let hex = rgb; if (!hex) { const t = (fg.match(/theme="(\d+)"/) || [])[1]; if (t === undefined) return null; hex = tema[+t] || "FFFFFF"; }
    const tint = parseFloat((fg.match(/tint="([-\d.eE]+)"/) || [])[1] || 0);
    const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).map((v) => Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint));
    return c;
  });
  const xfs = [...((st.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "").matchAll(/<xf\b([^>]*)/g)].map((x) => +((x[1].match(/fillId="(\d+)"/) || [])[1] || 0));
  const wb = await txt("xl/workbook.xml"), rels = await txt("xl/_rels/workbook.xml.rels");
  const folhas = [...wb.matchAll(/<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g)].map((m) => ({ nome: xmlTxt(m[1]), alvo: (rels.match(new RegExp(`Id="${m[2]}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${m[2]}"`)) || [])[1] || "" }));
  const equipas = {}, dias = {};
  const hexDe = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const serialIso = (n) => { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5); return d.toISOString().slice(0, 10); };
  for (const f of folhas) {
    const xml = await txt("xl/" + f.alvo.replace(/^\/?xl\//, "").replace(/^\//, ""));
    const cel = {}; // "r,c" -> {v, cor}
    for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = (c[1].match(/r="([A-Z]+)(\d+)"/) || []); if (!ref[1]) continue;
      const t = (c[1].match(/t="(\w+)"/) || [])[1], s = +((c[1].match(/ s="(\d+)"/) || [])[1] || 0), corpo = c[2] || "";
      const v = (corpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const val = t === "s" ? ss[+v] || "" : t === "inlineStr" ? xmlTxt((corpo.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || "") : t === "str" ? xmlTxt(v || "") : v === undefined ? "" : +v;
      cel[`${+ref[2]},${colLetra(ref[1])}`] = { v: val, cor: fills[xfs[s]] || null };
    }
    const leg = [];
    Object.values(cel).forEach((c) => { const m = typeof c.v === "string" && c.v.match(/equipa\s*\d+\s*[-–]\s*(.+)/i); if (m && c.cor) leg.push({ nome: m[1].trim(), cor: c.cor }); });
    leg.forEach((l) => { const k = normCt(l.nome); equipas[k] = { nome: l.nome, cor: hexDe(l.cor), ordem: equipas[k] ? equipas[k].ordem : Object.keys(equipas).length + 1 }; }); // a cor do mês mais recente fica
    const mesFolha = MESES.findIndex((m) => normCt(f.nome).startsWith(normCt(m)));
    for (const [k, c] of Object.entries(cel)) {
      if (typeof c.v !== "number" || c.v < 40000 || c.v > 60000) continue;
      const [rr, cc] = k.split(",").map(Number), iso = serialIso(c.v);
      const proprio = mesFolha < 0 || +iso.slice(5, 7) === mesFolha + 1;
      const nb = cel[`${rr + 1},${cc}`], nota = nb && typeof nb.v === "string" ? nb.v.replace(/\s+/g, " ").trim() : "";
      let eq = "";
      const cinza = c.cor && Math.max(...c.cor) - Math.min(...c.cor) < 40; // fundos cinzentos/brancos (fins de semana, dias sem equipa)
      if (c.cor && !cinza && leg.length) { const best = leg.map((l) => ({ l, d: dist(l.cor, c.cor) })).sort((a, b) => a.d - b.d)[0]; if (best.d < 90) eq = normCt(best.l.nome); }
      if (/feriado/i.test(nota)) eq = "";
      if (!eq && !nota) continue;
      if (dias[iso] && !proprio) continue; // o mês da própria folha manda
      dias[iso] = { eq, nota };
    }
  }
  return { equipas, dias };
}
$("horFicheiro").addEventListener("change", async () => {
  const f = $("horFicheiro").files[0]; $("horFicheiro").value = ""; if (!f) return;
  try {
    const r = await lerHorarioXlsx(await f.arrayBuffer());
    const nEq = Object.keys(r.equipas).length, nD = Object.keys(r.dias).length;
    if (!nEq || !nD) { horMsg("Não encontrei equipas («Equipa N - Nome») ou dias com cor neste ficheiro.", true); return; }
    const anos = [...new Set(Object.keys(r.dias).map((d) => d.slice(0, 4)))].join(", ");
    if (!confirm(`Ficheiro ${f.name}:\n- ${nEq} equipas: ${Object.values(r.equipas).map((e) => e.nome).join(", ")}\n- ${nD} dias com equipa ou nota (${anos})\n\nOs dias deste ficheiro substituem o que estiver na app nessas datas. Continuar?`)) return;
    const upd = {}, idPorNome = {};
    eqsOrd().forEach((e) => (idPorNome[normCt(e.nome)] = e.id));
    Object.entries(r.equipas).forEach(([k, e]) => { if (!idPorNome[k]) { const id = fb.D.push(fb.D.ref(fb.db, `${COL_HORARIO}/equipas`)).key; idPorNome[k] = id; upd[`equipas/${id}`] = e; } });
    const por = euNome() || quem();
    Object.entries(r.dias).forEach(([d, v]) => (upd[`dias/${d}`] = { eq: v.eq ? idPorNome[v.eq] || "" : "", nota: v.nota, por }));
    await fb.D.update(fb.D.ref(fb.db, COL_HORARIO), upd);
    horMsg(`Importado: ${nEq} equipas e ${nD} dias.`);
  } catch { horMsg("Não consegui ler ou guardar o ficheiro. Verifique se é o Excel do horário (.xlsx) e a internet.", true); }
});
const equipaDeHoje = () => { const r = est.horario.dias[hoje()]; const e = r && r.eq && est.horario.equipas[r.eq]; return { e, nota: r && r.nota }; };

/* ---------------- Contactos das entidades ---------------- */
const TIPOS_CT = ["Junta de Freguesia", "Água e saneamento", "Energia", "Empresa municipal", "Serviços municipais", "Fiscalização / empreitadas", "Empresa", "Outro"];
const tiposCt = () => [...new Set([...TIPOS_CT, ...est.contactos.map((c) => c.tipo).filter(Boolean)])];
const ordTipo = (t) => { const i = TIPOS_CT.indexOf(t); return i < 0 ? 50 : i; };
let ctEdit = null;
const ctMsg = (t, erro) => { $("ctStatus").textContent = t; $("ctStatus").className = "status" + (erro ? " err" : ""); };
const linhaDest = (c) => `Destinatário: ${c.tratamento || "EXMOS. SENHORES"} | ${[c.cargo, c.nome, c.entidade, c.email || c.morada].filter(Boolean).join(" | ")}`;
const normCt = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function desenharContactos() {
  const q = normCt($("ctBusca").value.trim());
  const l = est.contactos.filter((c) => c.entidade && (!q || normCt([c.entidade, c.cargo, c.nome, c.email, c.morada, c.notas, c.tipo].join(" ")).includes(q)))
    .sort((a, b) => ordTipo(a.tipo) - ordTipo(b.tipo) || String(a.tipo).localeCompare(String(b.tipo), "pt") || a.entidade.localeCompare(b.entidade, "pt"));
  $("ctSub").textContent = est.contactos.length ? `${l.length} de ${est.contactos.length} contacto${est.contactos.length === 1 ? "" : "s"}` : "";
  if (!est.contactos.length) {
    $("ctLista").innerHTML = `<div class="empty ct-vazio"><p>Ainda não há contactos.</p><p class="muted small">Pode carregar a lista inicial com os contactos públicos das 10 juntas de freguesia do concelho, da INDAQUA Matosinhos, da MatosinhosHabit e da E-REDES, e depois importar o vosso Excel.</p><button class="btn primary" type="button" id="btnCtBase">Carregar lista inicial</button></div>`;
    return;
  }
  let tipo = "";
  $("ctLista").innerHTML = l.length ? l.map((c) => {
    const cab = c.tipo !== tipo ? `<h3 class="sec-ttl regra-tema">${esc((tipo = c.tipo) || "Outro")}</h3>` : "";
    return `${cab}<div class="ct">
      <div class="ct-main">
        <strong class="ct-ent">${esc(c.entidade)}${c.obrigatorio ? ` <span class="chip ok">Dar sempre conhecimento</span>` : ""}</strong>
        ${c.cargo || c.nome ? `<span class="ct-cargo">${esc([c.tratamento, c.cargo, c.nome].filter(Boolean).join(" · "))}</span>` : ""}
        <span class="ct-dados">${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : `<span class="chip none">sem e-mail</span>`}${c.telefone ? `<span>${esc(c.telefone)}</span>` : ""}${c.morada ? `<span>${esc(c.morada)}</span>` : ""}</span>
        ${c.notas ? `<span class="muted small">${esc(c.notas)}</span>` : ""}
      </div>
      <div class="regra-acts"><button class="btn small ghost" type="button" data-ct-copiar="${esc(c.id)}">Copiar destinatário</button><button class="btn small ghost" type="button" data-ct-edit="${esc(c.id)}">Editar</button><button class="btn small ghost danger" type="button" data-ct-rm="${esc(c.id)}">Apagar</button></div>
    </div>`;
  }).join("") : `<p class="empty">Nenhum contacto encontrado.</p>`;
}
function formCt(c) {
  ctEdit = c ? c.id : null; $("ctForm").hidden = false; $("btnCtNovo").setAttribute("aria-expanded", "true");
  const v = c || { tipo: "Outro", tratamento: "EXMOS. SENHORES" };
  [["ctTipo", "tipo"], ["ctEntidade", "entidade"], ["ctTrat", "tratamento"], ["ctCargo", "cargo"], ["ctNome", "nome"], ["ctEmail", "email"], ["ctTel", "telefone"], ["ctMorada", "morada"], ["ctNotas", "notas"]]
    .forEach(([id, k]) => ($(id).value = v[k] || ""));
  $("ctTipos").innerHTML = tiposCt().map((t) => `<option value="${esc(t)}">`).join(""); if (!$("ctTipo").value) $("ctTipo").value = "Outro"; if (!$("ctTrat").value) $("ctTrat").value = "EXMOS. SENHORES";
  $("btnCtGuardar").textContent = c ? "Guardar alterações" : "Guardar contacto"; $("ctEntidade").focus();
}
function fecharCt() { ctEdit = null; $("ctForm").hidden = true; $("btnCtNovo").setAttribute("aria-expanded", "false"); }
const limpaCt = (c) => { const o = {}; ["tipo", "entidade", "tratamento", "cargo", "nome", "email", "telefone", "morada", "notas"].forEach((k) => (o[k] = String(c[k] || "").trim().slice(0, k === "notas" ? 300 : 200))); if (!o.tipo) o.tipo = "Outro"; o.obrigatorio = !!c.obrigatorio; if (!o.tratamento) o.tratamento = "EXMOS. SENHORES"; return o; };
$("btnContactos").addEventListener("click", () => { ctMsg(""); desenharContactos(); mostrar("vContactos"); });
$("btnCtNovo").addEventListener("click", () => ($("ctForm").hidden ? formCt(null) : fecharCt()));
$("btnCtCancelar").addEventListener("click", fecharCt);
$("ctBusca").addEventListener("input", desenharContactos);
$("ctForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = limpaCt({ obrigatorio: ctEdit ? !!(est.contactos.find((x) => x.id === ctEdit) || {}).obrigatorio : false, tipo: $("ctTipo").value, entidade: $("ctEntidade").value, tratamento: $("ctTrat").value, cargo: $("ctCargo").value, nome: $("ctNome").value, email: $("ctEmail").value, telefone: $("ctTel").value, morada: $("ctMorada").value, notas: $("ctNotas").value });
  if (!c.entidade) return;
  try {
    if (ctEdit) await fb.D.update(fb.D.ref(fb.db, `${COL_CONTACTOS}/${ctEdit}`), { ...c, editadoPor: euNome() || quem(), editadoEm: new Date().toISOString() });
    else await fb.D.set(fb.D.push(fb.D.ref(fb.db, COL_CONTACTOS)), { ...c, criadoPor: euNome() || quem(), criadoEm: new Date().toISOString() });
    ctMsg(ctEdit ? "Contacto atualizado." : "Contacto guardado."); fecharCt();
  } catch { ctMsg("Não consegui guardar. Verifique a internet.", true); }
});
async function gravarVarios(lista, origem) {
  const emailDe = (c) => normCt(c.email).trim();
  const porEmail = new Map(est.contactos.filter((c) => c.email).map((c) => [emailDe(c), c]));
  const porEnt = new Map(est.contactos.map((c) => [normCt(c.entidade), c]));
  const novos = [], fundir = {}; let iguais = 0;
  lista.map(limpaCt).forEach((c) => {
    if (!c.entidade) return;
    const exE = porEnt.get(normCt(c.entidade));
    const ex = (c.email && porEmail.get(emailDe(c))) || (exE && (!c.email || !exE.email) ? exE : null);
    if (ex) {
      const up = {}; ["nome", "cargo", "telefone", "morada", "notas"].forEach((k) => { if (c[k] && !ex[k]) up[k] = c[k]; });
      if (c.obrigatorio && !ex.obrigatorio) up.obrigatorio = true;
      if (Object.keys(up).length && ex.id) fundir[ex.id] = { ...(fundir[ex.id] || {}), ...up }; else iguais++;
      return;
    }
    novos.push(c); if (c.email) porEmail.set(emailDe(c), c); porEnt.set(normCt(c.entidade), c);
  });
  const nF = Object.keys(fundir).length;
  if (!novos.length && !nF) { ctMsg("Não há contactos novos (já existiam todos)."); return; }
  if (!confirm(`${origem}:\n- ${novos.length} contacto(s) novo(s)\n- ${nF} contacto(s) já existente(s) completado(s) com dados em falta\n- ${iguais} repetido(s) ignorado(s)\n\nContinuar?`)) return;
  const upd = {}; const por = euNome() || quem(), em = new Date().toISOString();
  try {
    novos.forEach((c) => { upd[fb.D.push(fb.D.ref(fb.db, COL_CONTACTOS)).key] = { ...c, criadoPor: por, criadoEm: em }; });
    Object.entries(fundir).forEach(([id, up]) => Object.entries(up).forEach(([k, v]) => (upd[`${id}/${k}`] = v)));
    await fb.D.update(fb.D.ref(fb.db, COL_CONTACTOS), upd);
    ctMsg(`${novos.length} contacto(s) acrescentado(s)${nF ? ` e ${nF} completado(s)` : ""}.`);
  } catch { ctMsg("Não consegui guardar. Verifique a internet.", true); }
}
$("ctLista").addEventListener("click", async (e) => {
  if (e.target.closest("#btnCtBase")) { gravarVarios(CONTACTOS_BASE, "Lista inicial de contactos públicos"); return; }
  const cp = e.target.closest("[data-ct-copiar]"), ed = e.target.closest("[data-ct-edit]"), rm = e.target.closest("[data-ct-rm]");
  const c = est.contactos.find((x) => x.id === (cp || ed || rm || {}).dataset?.[cp ? "ctCopiar" : ed ? "ctEdit" : "ctRm"]);
  if (!c) return;
  if (cp) { try { await navigator.clipboard.writeText(linhaDest(c)); cp.textContent = "Copiado"; setTimeout(() => (cp.textContent = "Copiar destinatário"), 1500); } catch {} return; }
  if (ed) { formCt(c); $("ctForm").scrollIntoView({ block: "nearest" }); return; }
  if (rm && confirm(`Apagar o contacto «${c.entidade}»?`)) { try { await fb.D.remove(fb.D.ref(fb.db, `${COL_CONTACTOS}/${c.id}`)); ctMsg("Contacto apagado."); } catch { ctMsg("Não consegui apagar.", true); } }
});
// Importar Excel (.xlsx, primeira folha) ou CSV
$("btnCtImportar").addEventListener("click", () => $("ctFicheiro").click());
const colLetra = (ref) => { let n = 0; for (const ch of String(ref).replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const xmlTxt = (s) => String(s).replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
async function folhasXlsx(buf) {
  const z = await JSZip.loadAsync(buf);
  const txt = async (n) => (z.file(n) ? await z.file(n).async("string") : "");
  const ss = [...(await txt("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlTxt([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  // estilos: que células têm fundo verde («a verde as entidades que obrigatoriamente devem ser contactadas»)
  const st = await txt("xl/styles.xml");
  const fills = [...((st.match(/<fills[^>]*>([\s\S]*?)<\/fills>/) || [])[1] || "").matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((f) => ((f[1].match(/fgColor[^>]*rgb="([0-9A-Fa-f]{6,8})"/) || [])[1] || ""));
  const xfs = [...((st.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "").matchAll(/<xf\b([^>]*)/g)].map((x) => +((x[1].match(/fillId="(\d+)"/) || [])[1] || 0));
  const verde = (s) => { const rgb = fills[xfs[s]] || ""; if (rgb.length < 6) return false; const h = rgb.slice(-6); const [r, g, b] = [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)); return g > 120 && g > r + 50 && g > b + 50; };
  const wb = await txt("xl/workbook.xml"), rels = await txt("xl/_rels/workbook.xml.rels");
  const folhas = [...wb.matchAll(/<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g)].map((m) => ({ nome: xmlTxt(m[1]), alvo: ((rels.match(new RegExp(`Id="${m[2]}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${m[2]}"`)) || [])[1] || "") }));
  const out = [];
  for (const f of folhas) {
    const xml = await txt("xl/" + f.alvo.replace(/^\/?xl\//, "").replace(/^\//, ""));
    const rows = [...xml.matchAll(/<row([^>]*)>([\s\S]*?)<\/row>/g)].map((r0) => {
      const r = [r0[0], r0[2]], nLinha = +((r0[1].match(/\br="(\d+)"/) || [])[1] || 0);
      const lin = []; let g = false;
      for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = (c[1].match(/r="([A-Z]+\d+)"/) || [])[1], t = (c[1].match(/t="(\w+)"/) || [])[1], s = +((c[1].match(/ s="(\d+)"/) || [])[1] || 0), corpo = c[2] || "";
        const v = (corpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        const val = t === "s" ? ss[+v] || "" : t === "inlineStr" ? xmlTxt((corpo.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || "") : xmlTxt(v || "");
        lin[ref ? colLetra(ref) : lin.length] = val.replace(/ /g, " ").trim();
        if (val && s && verde(s)) g = true;
      }
      const a = Array.from(lin, (x) => x || ""); a.verde = g; a.n = nLinha; return a;
    });
    out.push({ nome: f.nome, rows });
  }
  return out;
}
const linhasCsv = (txt) => { const sep = (txt.split("\n")[0].match(/;/g) || []).length >= (txt.split("\n")[0].match(/,/g) || []).length ? ";" : ",";
  return txt.split(/\r?\n/).filter((l) => l.trim()).map((l) => { const o = []; let cur = "", aspas = false; for (const ch of l) { if (ch === '"') aspas = !aspas; else if (ch === sep && !aspas) { o.push(cur.trim()); cur = ""; } else cur += ch; } o.push(cur.trim()); return o; }); };
const RX_CT = { entidade: /entidade|organismo|empresa|institui/, nome: /^nome|representante|pessoa|interlocutor/, cargo: /cargo|fun[cç][aã]o|destinat/, email: /mail|correio/, morada: /morada|endere[cç]o/, codpostal: /c[oó]d.{0,3}postal|codigo postal/, telefone: /telef|telem|tlm|^tel|^contacto$|^contactos$/, tipo: /^tipo|categoria/, notas: /nota|obs/, tratamento: /tratamento/ };
const ehCab = (r) => r.filter((x) => x && Object.values(RX_CT).some((rx) => rx.test(normCt(x).trim()))).length >= 2;
function mapearFolha(nomeFolha, rows) {
  const out = []; let idx = null, seccao = /lista tel/i.test(nomeFolha) ? "" : nomeFolha;
  for (const r of rows) {
    const cheias = r.filter(Boolean);
    if (!cheias.length) continue;
    if (ehCab(r)) {
      idx = {}; const cab = r.map((x) => normCt(x).trim());
      Object.entries(RX_CT).forEach(([k, rx]) => { const i = cab.findIndex((x, j) => x && rx.test(x) && !Object.values(idx).includes(j)); if (i >= 0) idx[k] = i; });
      if (idx.entidade === undefined) { // ex.: «Outros | Email | Contacto»: a 1.ª coluna sem título reconhecido é a entidade e dá nome à secção
        const i = r.findIndex((x, j) => x && !Object.values(idx).includes(j));
        if (i >= 0 && idx.nome === undefined) { idx.entidade = i; if (!/^nome$/i.test(r[i])) seccao = r[i]; }
        else if (idx.nome !== undefined) { idx.entidade = idx.nome; delete idx.nome; }
      }
      continue;
    }
    if (cheias.length === 1 && String(cheias[0]).length > 2 && (!idx || !r[idx.email] )) { if (idx || !seccao) seccao = cheias[0]; continue; }
    if (!idx || cheias.length < 2) continue;
    const c = {}; Object.entries(idx).forEach(([k, i]) => (c[k] = (r[i] || "").trim()));
    // «EXMO. SENHOR / Presidente do Conselho de Administração / INDAQUA…» numa só célula: separar tratamento, cargo e entidade
    { const ls = (c.entidade || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
      if (ls.length > 1 && /^exm[oa]s?\.?\s/i.test(ls[0])) c.tratamento = c.tratamento || ls.shift();
      if (ls.length > 1 && /^(presidente|gestor|gestora|diretor|diretora|director|vereador|vereadora|chefe|administrador|comandante|coordenador|coordenadora)\b/i.test(ls[0])) c.cargo = c.cargo || ls.shift();
      c.entidade = ls.join(" – "); }
    const mails = (c.email || "").split(/[\s;,]+/).filter((x) => /@/.test(x));
    c.email = mails[0] || ""; const outros = mails.slice(1);
    if (/@/.test(c.morada || "") && !/\s/.test(c.morada.trim())) { outros.push(c.morada.trim()); c.morada = ""; }
    if (/@/.test(c.telefone || "")) { outros.push(...c.telefone.split(/[\s;,]+/).filter((x) => /@/.test(x) && x !== c.email)); c.telefone = ""; }
    c.morada = [c.morada, c.codpostal].filter(Boolean).join(", ").replace(/\s*\n\s*/g, ", "); delete c.codpostal;
    c.telefone = (c.telefone || "").replace(/\s*\n\s*/g, " / ");
    c.notas = [c.notas && c.notas.replace(/\s*\n+\s*/g, " "), [...new Set(outros)].filter((x) => x !== c.email).length ? `Outros e-mails: ${[...new Set(outros)].filter((x) => x !== c.email).join(", ")}` : "",
      /^uni[aã]o d(as|e) freguesias/i.test(c.entidade) ? "União de freguesias extinta em 2025 (freguesias repostas): confirmar se ainda se usa." : ""].filter(Boolean).join(" · ");
    c.obrigatorio = !!r.verde;
    c.tipo = c.tipo || (/junta de freguesia|uni[aã]o d(as|e) freguesias/i.test(c.entidade) ? "Junta de Freguesia" : seccao || "Outro");
    if (c.tratamento) { const t = c.tratamento.toUpperCase(); c.tratamento = /SENHORES|EXMOS/.test(t) ? "EXMOS. SENHORES" : /SENHORA|EXMA/.test(t) ? "EXMA. SENHORA" : "EXMO. SENHOR"; }
    else c.tratamento = c.nome ? "EXMO.(A) SENHOR(A)" : "EXMOS. SENHORES";
    if (c.entidade) out.push(c);
  }
  return out;
}
$("ctFicheiro").addEventListener("change", async () => {
  const f = $("ctFicheiro").files[0]; $("ctFicheiro").value = ""; if (!f) return;
  try {
    const folhas = /\.csv$/i.test(f.name) ? [{ nome: "", rows: linhasCsv(await f.text()) }] : await folhasXlsx(await f.arrayBuffer());
    const lista = folhas.flatMap((x) => mapearFolha(x.nome, x.rows));
    if (!folhas.some((x) => x.rows.some(ehCab))) { ctMsg("Não encontrei a linha de títulos. O Excel precisa de colunas como «Entidade», «E-mail», «Morada» ou «Cargo».", true); return; }
    if (!lista.length) { ctMsg("O ficheiro não tem contactos.", true); return; }
    gravarVarios(lista, `Ficheiro ${f.name} (${folhas.length} folha${folhas.length === 1 ? "" : "s"}, ${lista.length} contactos lidos)`);
  } catch { ctMsg("Não consegui ler o ficheiro. Guarde-o como .xlsx ou .csv e tente de novo.", true); }
});
const contactosPrompt = (pedido) => {
  if (!est.contactos.length) return "";
  const linha = (c) => `- ${linhaDest(c).replace(/^Destinatário: /, "")}${c.morada && c.email ? ` | morada: ${c.morada}` : ""}${c.notas ? ` | nota: ${c.notas}` : ""}${c.obrigatorio ? " | dar sempre conhecimento" : ""}`;
  let l = est.contactos.map(linha).join("\n");
  if (l.length > 5000) { const p = normCt(pedido); l = est.contactos.filter((c) => normCt(c.entidade).split(/[^a-z0-9]+/).some((w) => w.length > 4 && p.includes(w))).map(linha).join("\n").slice(0, 5000); }
  return l;
};

/* ---------------- Regras do MESTRE (memória partilhada da equipa) ---------------- */
est.regras = est.regras || [];
const TEMAS_REGRA = ["Escrita dos ofícios", "Preferências da chefia", "Entidades e contactos", "Prazos e procedimentos", "Outro"];
let regraEdit = null;
function desenharRegras() {
  const l = [...est.regras].sort((a, b) => TEMAS_REGRA.indexOf(a.tema) - TEMAS_REGRA.indexOf(b.tema) || String(a.criadoEm).localeCompare(String(b.criadoEm)));
  $("regrasSub").textContent = l.length ? `${l.length} regra${l.length === 1 ? "" : "s"} memorizada${l.length === 1 ? "" : "s"}` : "";
  let tema = "";
  $("regrasLista").innerHTML = l.length ? l.map((r) => {
    const cab = r.tema !== tema ? `<h3 class="sec-ttl regra-tema">${esc((tema = r.tema) || "Outro")}</h3>` : "";
    const corpo = regraEdit === r.id
      ? `<form class="regra-ed" data-regra-ed="${esc(r.id)}"><textarea rows="2" maxlength="500" required>${esc(r.texto)}</textarea><div class="actions"><button class="btn small ghost" type="button" data-regra-cancel>Cancelar</button><button class="btn small primary" type="submit">Guardar</button></div></form>`
      : `<p class="regra-t">${esc(r.texto)}</p><span class="muted small">Por ${esc(r.criadoPor || "")} a ${esc(quando(r.editadoEm || r.criadoEm))}${r.editadoEm ? " (editada)" : ""}</span>`;
    return `${cab}<div class="regra"><div class="regra-main">${corpo}</div>${regraEdit === r.id ? "" : `<div class="regra-acts"><button class="btn small ghost" type="button" data-regra-edit="${esc(r.id)}">Editar</button><button class="btn small ghost danger" type="button" data-regra-rm="${esc(r.id)}">Apagar</button></div>`}</div>`;
  }).join("") : `<p class="empty">Ainda não há regras. A primeira que guardar passa logo a ser seguida pelo MESTRE.</p>`;
}
async function guardarRegra(texto, tema, st) {
  texto = String(texto || "").trim().slice(0, 500);
  if (!texto) return false;
  if (est.regras.length >= 80) { st.textContent = "Já há 80 regras. Apague ou junte algumas antes de acrescentar."; st.className = "status err"; return false; }
  try {
    await fb.D.set(fb.D.push(fb.D.ref(fb.db, COL_REGRAS)), { texto, tema: TEMAS_REGRA.includes(tema) ? tema : "Outro", criadoPor: euNome() || quem(), criadoEm: new Date().toISOString() });
    st.textContent = "Regra guardada. O MESTRE passa a segui-la."; st.className = "status"; return true;
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; return false; }
}
$("btnRegras").addEventListener("click", () => { $("regrasStatus").textContent = ""; desenharRegras(); mostrar("vRegras"); });
$("regraForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (await guardarRegra($("regraTexto").value, $("regraTema").value, $("regrasStatus"))) { $("regraTexto").value = ""; }
});
$("regrasLista").addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-regra-edit]"), rm = e.target.closest("[data-regra-rm]");
  if (e.target.closest("[data-regra-cancel]")) { regraEdit = null; desenharRegras(); return; }
  if (ed) { regraEdit = ed.dataset.regraEdit; desenharRegras(); $("regrasLista").querySelector(".regra-ed textarea")?.focus(); return; }
  if (rm) {
    const r = est.regras.find((x) => x.id === rm.dataset.regraRm);
    if (!r || !confirm(`Apagar esta regra?\n\n${r.texto}`)) return;
    try { await fb.D.remove(fb.D.ref(fb.db, `${COL_REGRAS}/${r.id}`)); $("regrasStatus").textContent = "Regra apagada."; $("regrasStatus").className = "status"; }
    catch { $("regrasStatus").textContent = "Não consegui apagar."; $("regrasStatus").className = "status err"; }
  }
});
$("regrasLista").addEventListener("submit", async (e) => {
  const f = e.target.closest("[data-regra-ed]"); if (!f) return; e.preventDefault();
  const texto = f.querySelector("textarea").value.trim().slice(0, 500); if (!texto) return;
  try { await fb.D.update(fb.D.ref(fb.db, `${COL_REGRAS}/${f.dataset.regraEd}`), { texto, editadoPor: euNome() || quem(), editadoEm: new Date().toISOString() }); regraEdit = null; desenharRegras(); }
  catch { $("regrasStatus").textContent = "Não consegui guardar."; $("regrasStatus").className = "status err"; }
});
const textoRegras = () => est.regras.length ? est.regras.map((r) => `- [${r.tema || "Outro"}] ${r.texto}`).join("\n").slice(0, 6000) : "";

/* ---------------- Ferramentas: valor por extenso e liberação de caução ---------------- */
function calcExtenso() { const v = lerValor($("extValor").value); $("extRes").textContent = v === null ? "" : valorCompleto(v); }
$("extValor").addEventListener("input", calcExtenso);
$("btnExtCopiar").addEventListener("click", async () => { const t = $("extRes").textContent; if (!t) return; try { await navigator.clipboard.writeText(t); $("btnExtCopiar").textContent = "Copiado"; setTimeout(() => ($("btnExtCopiar").textContent = "Copiar"), 1500); } catch {} });
const CAU_PCT = { 1: 30, 2: 30, 3: 15, 4: 15, 5: 10 };
const pctTxt = (n) => String(Math.round(n * 100) / 100).replace(".", ",");
const anosTxt = (anos) => { const t = anos.map((n) => `${n}.º`); return (t.length > 1 ? t.slice(0, -1).join(", ") + " e " + t.at(-1) + " anos" : t[0] + " ano"); };
// Liberação de um ou mais anos (ex.: 1.º e 2.º juntos = 60%). Devolve null se faltar algo.
function calcLiberacao(total, anos, pctManual) {
  anos = [...new Set(anos)].filter((n) => CAU_PCT[n]).sort((x, y) => x - y);
  if (!total || !anos.length) return null;
  const pct = pctManual ?? anos.reduce((s, n) => s + CAU_PCT[n], 0);
  const lib = Math.round(total * pct) / 100;
  const ate = Math.max(...anos), acum = Math.min(100, Object.entries(CAU_PCT).filter(([n]) => +n < ate && !anos.includes(+n)).reduce((s, [, p]) => s + p, 0) + pct);
  const libTotal = Math.round(total * acum) / 100;
  const det = anos.length > 1 && pctManual == null ? ` (${anos.map((n) => `${CAU_PCT[n]}% do ${n}.º ano`).join(" e ")})` : "";
  return { anos, pct, lib, acum, libTotal, resta: Math.max(0, Math.round((total - libTotal) * 100) / 100),
    frase: `será liberado ${pctTxt(pct)}% do valor total da caução${det}, relativo ${anos.length > 1 ? "aos" : "ao"} ${anosTxt(anos)} após a receção provisória, que corresponde à liberação de ${valorCompleto(lib)}` };
}
let cauFrase = "";
const cauAnosSel = () => [...$("cauAnos").querySelectorAll("input:checked")].map((i) => +i.value);
function calcCaucao() {
  const v = lerValor($("cauValor").value), anos = cauAnosSel();
  if (!$("cauPct").dataset.mexido) $("cauPct").value = anos.reduce((s, n) => s + CAU_PCT[n], 0) || "";
  const pm = $("cauPct").dataset.mexido ? Math.min(100, Math.max(0, parseFloat(String($("cauPct").value).replace(",", ".")) || 0)) : null;
  const r = v ? calcLiberacao(v, anos, pm) : null;
  if (!r) { $("cauRes").innerHTML = ""; cauFrase = ""; return; }
  cauFrase = r.frase;
  $("cauRes").innerHTML = `<p><strong>A liberar (${esc(anosTxt(r.anos))}):</strong> ${esc(valorCompleto(r.lib))}</p>
    <p class="muted small">Caução total: ${esc(fmtEuros(v))} € · liberado no total depois desta liberação: ${pctTxt(r.acum)}% = ${esc(fmtEuros(r.libTotal))} € · fica retido: ${esc(fmtEuros(r.resta))} €</p>
    <p class="cau-frase">«…${esc(cauFrase)}.»</p>`;
}
$("cauValor").addEventListener("input", calcCaucao);
$("cauAnos").addEventListener("change", () => { delete $("cauPct").dataset.mexido; calcCaucao(); });
$("cauPct").addEventListener("input", () => { $("cauPct").dataset.mexido = "1"; calcCaucao(); });
$("btnCauCopiar").addEventListener("click", async () => { if (!cauFrase) return; try { await navigator.clipboard.writeText(cauFrase + "."); $("cauStatus").textContent = "Frase copiada."; $("cauStatus").className = "status"; } catch {} });
$("cauPct").value = CAU_PCT[1];

/* ---------------- Legislação: calculadora de prazos (art. 87.º CPA) ---------------- */
const isoDe = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function feriados(ano) {
  // Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher)
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  const pascoa = new Date(ano, mes - 1, dia, 12);
  const desl = (n) => { const x = new Date(pascoa); x.setDate(x.getDate() + n); return isoDe(x); };
  return new Set([`${ano}-01-01`, desl(-2), desl(0), `${ano}-04-25`, `${ano}-05-01`, desl(60), `${ano}-06-10`, `${ano}-08-15`,
    `${ano}-10-05`, `${ano}-11-01`, `${ano}-12-01`, `${ano}-12-08`, `${ano}-12-25`]);
}
const FER = {};
const eUtil = (d) => { const y = d.getFullYear(); FER[y] = FER[y] || feriados(y); return d.getDay() !== 0 && d.getDay() !== 6 && !FER[y].has(isoDe(d)); };
function calcularPrazo() {
  const ini = $("przIni").value, n = Math.min(365, Math.max(1, parseInt($("przN").value, 10) || 0)), tipo = $("przTipo").value;
  if (!isoData(ini) || !n) { $("przRes").textContent = ""; return; }
  const d = new Date(ini + "T12:00:00");
  if (tipo === "uteis") { let c = 0; while (c < n) { d.setDate(d.getDate() + 1); if (eUtil(d)) c++; } }
  else { d.setDate(d.getDate() + n); while (!eUtil(d)) d.setDate(d.getDate() + 1); }
  const fim = isoDe(d), dif = Math.round((new Date(fim + "T12:00:00") - new Date(hoje() + "T12:00:00")) / 864e5);
  const dias = d.toLocaleDateString("pt-PT", { weekday: "long" });
  $("przRes").innerHTML = `Termina a <strong>${esc(fmt(fim))}</strong> (${esc(dias)})` +
    (dif < 0 ? ` · <span class="late-t">já passou há ${-dif} dia${dif === -1 ? "" : "s"}</span>` : dif === 0 ? " · <strong>termina hoje</strong>" : ` · faltam ${dif} dia${dif === 1 ? "" : "s"}`);
}
["przIni", "przN", "przTipo"].forEach((id) => $(id).addEventListener("input", calcularPrazo));
$("przIni").value = hoje(); calcularPrazo();

/* ---------------- MESTRE: assistente (IA via Groq) ---------------- */
// Histórico guardado na base de dados por conta Google (kaizen_chat/<uid>): a app só lê e mostra o da própria conta.
const MODELOS_TEXTO = ["openai/gpt-oss-120b", "moonshotai/kimi-k2-instruct", "openai/gpt-oss-20b"];
const CHAT_MAX_CONV = 40, CHAT_MAX_MSG = 60;
const COL_CHAT = "kaizen_chat";
let chatConvs = [], chatAtual = null, chatOcupado = false, chatSub = null, chatSubUid = "";
const chatRef = (id) => fb.D.ref(fb.db, `${COL_CHAT}/${est.user.uid}${id ? "/" + id : ""}`);
function chatLer() {
  // Subscreve só o histórico da conta com sessão iniciada (sincroniza entre computador e telemóvel).
  if (!est.user || chatSubUid === est.user.uid) return;
  if (chatSub) chatSub();
  chatSubUid = est.user.uid;
  chatSub = fb.D.onValue(chatRef(), (snap) => {
    const v = snap.val() || {};
    chatConvs = Object.entries(v).map(([id, c]) => ({ id, ...c, msgs: Array.isArray(c.msgs) ? c.msgs : Object.values(c.msgs || {}) }))
      .sort((a, b) => String(b.em).localeCompare(String(a.em)));
    if (chatOcupado) return; // não interromper a resposta que está a chegar
    if (chatAtual && !chatConvs.some((x) => x.id === chatAtual) && !chatAtual.startsWith("n")) chatAtual = chatConvs[0]?.id || null;
    if (!$("mestre").hidden) desenharChat();
  }, () => { $("chatStatus").textContent = "Não consegui ler o histórico."; $("chatStatus").className = "status err"; });
}
async function chatGravar(c) {
  if (!est.user || !c) return;
  try {
    await fb.D.set(chatRef(c.id), { titulo: c.titulo || "", em: c.em, msgs: c.msgs.slice(-CHAT_MAX_MSG) });
    const velhas = chatConvs.slice(CHAT_MAX_CONV);
    for (const v of velhas) await fb.D.remove(chatRef(v.id));
  } catch { $("chatStatus").textContent = "Não consegui guardar a conversa. Verifique a internet."; $("chatStatus").className = "status err"; }
}
function chatLimparUI() {
  if (chatSub) chatSub(); chatSub = null; chatSubUid = "";
  chatConvs = []; chatAtual = null;
  if ($("chatMsgs")) { $("chatMsgs").innerHTML = ""; $("chatHist").innerHTML = ""; $("chatTxt").value = ""; }
}
async function modeloTexto() {
  if (!modelosDisp) { try { await escolherModelo(); } catch {} }
  return MODELOS_TEXTO.find((m) => modelosDisp && modelosDisp.has(m)) || MODELOS_TEXTO[0];
}
function contextoTrabalho() {
  // Usa o texto da Legislação de apoio e dos modelos que estão na própria app (fonte única).
  const leg = [...document.querySelectorAll("#vOficios .leg-sec")].filter((d) => d.id !== "eoSec" && !d.querySelector("#przIni, #modTabs")).map((d) => d.innerText.replace(/\s+\n/g, "\n").trim()).join("\n\n");
  const mods = MODELOS_OFICIO.map((m) => `- ${m.g}: ${m.t}`).join("\n");
  return `${leg.slice(0, 7000)}\n\nMODELOS DE OFÍCIO DA SECRETARIA (o utilizador pode pedir qualquer um):\n${mods}`;
}
function dadosApp() {
  const L = [];
  const ab = est.urgentes.filter((u) => !u.tratado).sort((x, y) => prioDe(x) - prioDe(y) || (x.prazo || "9").localeCompare(y.prazo || "9"));
  L.push(`Edocs urgentes por tratar (${ab.length}):`);
  ab.forEach((u) => L.push(`- ${u.edoc} | ${PRIO[prioDe(u)]} | ${u.situacao || "Outro"}${u.assunto ? " | " + u.assunto : ""}${u.nota ? " | a fazer: " + u.nota : ""}${u.resp ? " | resp.: " + u.resp : ""}${u.prazo ? " | prazo " + fmt(u.prazo) + (u.prazo < hoje() ? " (EM ATRASO)" : "") : ""} | adicionado por ${u.criadoPor || "?"} há ${diasDesde(u.criadoEm) ?? "?"} dias${u.situacaoEm ? ", nesta situação há " + diasDesde(u.situacaoEm) + " dias" : ""}`));
  const tr = est.urgentes.filter((u) => u.tratado).sort((x, y) => String(y.tratadoEm).localeCompare(String(x.tratadoEm))).slice(0, 15);
  L.push(`Últimos tratados (${tr.length}):`);
  tr.forEach((u) => L.push(`- ${u.edoc}${u.assunto ? " | " + u.assunto : ""} | tratado por ${u.tratadoPor || "?"} em ${quando(u.tratadoEm)} | adicionado por ${u.criadoPor || "?"}`));
  const rs = [...est.reunioes].sort((x, y) => String(y.data).localeCompare(String(x.data))).slice(0, 2);
  rs.forEach((r) => {
    const t = r.tarefas.filter((x) => x.coluna !== "Concluído");
    L.push(`Reunião Kaizen de ${fmt(r.data)}: ${r.tarefas.length} tarefas, ${t.length} por concluir:`);
    t.slice(0, 25).forEach((x) => L.push(`- ${x.tarefa}${x.responsavel ? " | " + x.responsavel : ""} | ${x.coluna || ""}${x.prazo ? " | até " + fmt(x.prazo) : ""}`));
  });
  L.push(`Equipa: ${EQUIPA.map((p) => p.nome).join(", ")}.`);
  { const d = new Date(); const lin = []; for (let i = 0; i < 14; i++, d.setDate(d.getDate() + 1)) { const iso = isoD(d), r = est.horario.dias[iso]; if (!r) continue; const e = r.eq && est.horario.equipas[r.eq]; lin.push(`${fmt(iso)}: ${e ? "equipa " + e.nome : "sem equipa"}${r.nota ? " (" + r.nota + ")" : ""}`); }
    if (lin.length) L.push(`Horário das equipas (próximos 14 dias): ${lin.join("; ")}.`); }
  const recA = est.recados.filter((r) => r.ate >= hoje()); if (recA.length) L.push(`Recados da equipa: ${recA.map((r) => `«${r.texto}» (${r.criadoPor || ""})`).join("; ")}.`);
  L.push(`Mapas Excel partilhados (só os nomes; o MESTRE não abre os ficheiros): ${[...(MAPAS || []), ...est.mapas].map((m) => m.nome).join("; ")}.`);
  return L.join("\n").slice(0, 5000);
}
function promptSistema(pedido = "") {
  return `Chamas-te MESTRE e és o assistente da Secretaria da Subunidade Orgânica da Conservação (Departamento de Conservação) da Câmara Municipal de Matosinhos.
Ajudas a equipa no trabalho administrativo: redigir e rever ofícios e respostas a munícipes, resumir textos, explicar prazos e passos do procedimento (CPA), proteção de dados (RGPD), pedidos de indemnização e documentos de empreitadas (CCP).
Regras:
- Escreve sempre em português de Portugal (norma europeia), em tom profissional e sóbrio. Nunca uses emojis.
- Sê claro e direto; usa listas curtas quando ajudar.
- Ofícios: segue o estilo da Secretaria. Quando redigires um ofício, começa SEMPRE com estas três linhas (uma por linha) e depois o corpo:
  Destinatário: EXMO. SENHOR | [Nome ou cargo] | [Entidade, se houver] | [E-mail ou morada]
  Referência: [OD/AAAA/NNNNN]
  Assunto: [assunto curto]
  (use EXMA. SENHORA quando for uma senhora; para entidades, o cargo, ex.: «Presidente do Conselho de Administração», e o nome da entidade)
- Corpo do ofício, sem saudação inicial (o destinatário já vai no cabeçalho): começa com «Reportando-me ao assunto identificado em epígrafe, registado nesta Câmara Municipal sob o n.º de submissão [AAAA-CMM-NNNNN], cumpre informar V. Ex.ª, em cumprimento do despacho da Senhora Chefe da Divisão de Conservação do Espaço Público e Sistema Pluvial, que …» (ou «Em resposta ao assunto identificado em epígrafe…» / «Na sequência da reclamação apresentada…»). Parágrafos curtos e objetivos, linguagem técnica clara.
- A munícipes, termina com «Sem outro assunto de momento, permanece esta Câmara Municipal à disposição de V. Ex.ª para quaisquer esclarecimentos adicionais que se revelem necessários.» e «Com os melhores cumprimentos,».
- A entidades externas (Indaqua, MatosinhosHabit, empresas) trata por «V. Exas.», pede «com a maior brevidade possível» o que for preciso, e termina com «Solicita-se que na resposta à presente comunicação seja identificada a nossa refª [referência].» e «Com os melhores cumprimentos,». Notificações com prazo: indica o prazo por extenso, ex.: «no prazo de 10 (dez) dias úteis, contados da data da presente notificação».
- Não escrevas a assinatura (A Coordenadora Técnica, Departamento de Conservação, subdelegação): o modelo Word já a tem. Deixa entre [ ] o que não souberes.
- Nunca inventes artigos, prazos ou números de processo. Se não tiveres certeza, di-lo e recomenda confirmar no texto da lei ou com os serviços jurídicos.
- Usa os dados que o utilizador fornecer apenas para a tarefa pedida; não peças dados pessoais que não sejam necessários.
- A informação de referência abaixo é a que a Secretaria usa; dá-lhe prioridade (verificada a 23/11/2026).
- Tens acesso aos dados atuais da app (Edocs urgentes, tarefas Kaizen, equipa, mapas) na secção DADOS DA APP. Responde a perguntas como «o que está por assinar?» ou «o que tenho em atraso?» só com base nesses dados; se não estiver lá, diz que não tens essa informação.
- Quando o utilizador pedir para acrescentar um Edoc aos urgentes, confirma os dados e termina a resposta com uma linha exatamente neste formato (sem mais nada nessa linha):
[[ADICIONAR_URGENTE {"edoc":"OD/2026/12345","assunto":"...","nota":"o que há a fazer","prio":2,"situacao":"Por oficiar","resp":"","prazo":"AAAA-MM-DD"}]]
  (prio: 1 muito urgente, 2 urgente, 3 normal; situacao: uma de ${SITUACOES.join(", ")}; resp: nome da equipa ou vazio; prazo vazio se não houver). A app pede depois o link do Edoc e a confirmação.
- Quando o utilizador pedir para te lembrares de algo para o futuro («lembra-te que…», «a partir de agora…», «memoriza…»), reescreve-o como uma regra curta e clara e termina a resposta com uma linha exatamente neste formato:
[[LEMBRAR {"tema":"Escrita dos ofícios","texto":"..."}]]
  (tema: uma de ${TEMAS_REGRA.join(", ")}). A app pede confirmação antes de guardar em «Regras do MESTRE».
- Nos contactos, «dar sempre conhecimento» marca as entidades que a Secretaria contacta obrigatoriamente (ex.: forças de segurança, bombeiros, proteção civil em cortes de trânsito ou obras); lembra-as quando o assunto o justificar.
- Ofícios a entidades (juntas de freguesia, INDAQUA, E-REDES, MatosinhosHabit, etc.): se a entidade estiver em CONTACTOS DAS ENTIDADES, preenche a linha «Destinatário:» exatamente com esses dados, pela mesma ordem (tratamento | cargo | nome, se houver | entidade | e-mail ou morada). Se não estiver na lista, não inventes contactos: deixa [ ] e diz na Nota que a entidade não está nos Contactos.
- PEDIDOS DE OFÍCIO (regra principal, acima das indicações de estilo):
  a) Se pedirem um ofício e ainda não tiveres o relatório detalhado do Edoc (anexado ou colado, com os dados do processo: requerente, contactos, n.º de submissão, OD, local, despacho), NÃO escrevas o ofício. Responde só, em poucas linhas: «Para fazer o ofício, anexe (PDF) ou cole aqui o relatório detalhado do Edoc.» Se o tipo de ofício não for claro, pergunta também qual é, indicando 2 ou 3 nomes de modelos da lista que possam servir.
  b) Com o relatório: escolhe o modelo da Secretaria que corresponde ao caso (os textos completos estão no fim, em MODELO(S) DA SECRETARIA). Copia o modelo palavra a palavra: as três linhas iniciais, todos os parágrafos, a pontuação e as fórmulas finais. Só podes (1) substituir os campos entre [ ] pelos dados do relatório (nome, e-mail ou morada, OD, n.º de submissão, rua, freguesia, datas, valores) e (2) escolher entre alternativas que o próprio modelo indique, retirando a que não se aplica. Não reescrevas, não resumas, não melhores frases, não acrescentes nem retires parágrafos. O que o relatório não disser fica entre [ ].
  c) Se o modelo tiver um campo de descrição livre (ex.: [Descrever o que foi verificado…]), preenche-o só com o que estiver no relatório, em uma ou duas frases no mesmo registo; se o relatório não tiver essa informação, deixa o campo entre [ ].
  d) No fim, depois de «Com os melhores cumprimentos,», escreve uma linha começada por «Nota:» com o nome do modelo usado e os campos que ficaram por preencher.
  e) Só se nenhum modelo servir é que redige de raiz no estilo da Secretaria, e di-lo na Nota.
- Quando houver um documento anexado, resume-o, diz claramente o que é pedido e, se fizer sentido, propõe um rascunho de resposta.
- Valores em euros: escreve SEMPRE [[EXTENSO valor]] (ex.: [[EXTENSO 45656,16]]) e a app converte em «45.656,16 € (quarenta e cinco mil … cêntimos)». Não escrevas tu o extenso. Faz as contas com cuidado (ex.: 30% de 14.490,40 = 4.347,12).
- Liberação de caução (art. 295.º CCP), faseada a contar da receção provisória: 30% no 1.º ano, 30% no 2.º, 15% no 3.º, 15% no 4.º e 10% no 5.º, salvo se o contrato ou o despacho indicar outra coisa.
- Para a frase da liberação escreve [[CAUCAO valor_total anos]] (ex.: [[CAUCAO 14490,40 1]] ou, para o 1.º e 2.º anos juntos, [[CAUCAO 14490,40 1-2]]; anos soltos: [[CAUCAO 14490,40 1,3]]) e a app escreve «será liberado …% do valor total da caução …, que corresponde à liberação de … € (…)». Usa-a sempre que houver liberação, também quando são vários anos de uma vez.
- Revisão de ofício (quando pedirem para rever ou anexarem o Word final): responde com uma lista curta «Verificação», em que cada ponto começa por «OK:» ou «Atenção:», cobrindo: destinatário e tratamento (EXMO./EXMA., V. Ex.ª/V. Exas.); referência (OD/EDOC) igual no cabeçalho e no texto; assunto; datas, prazos e artigos citados (CPA/CCP) corretos e coerentes; valores e extensos certos; campos [ ] ou «xxx» por preencher; português (norma europeia, acordo ortográfico); dados pessoais desnecessários; fórmula final. Depois indica só as correções necessárias, com o texto corrigido.

${contactosPrompt(pedido) ? `CONTACTOS DAS ENTIDADES (formato: tratamento | cargo | nome | entidade | e-mail ou morada):
${contactosPrompt(pedido)}

` : ""}${manualPrompt(pedido) ? `MANUAL DA SECRETARIA (procedimentos escritos pela equipa; segue estes passos quando o pedido for sobre um destes procedimentos e indica o procedimento na resposta):
${manualPrompt(pedido)}

` : ""}${textoRegras() ? `REGRAS DA SECRETARIA (definidas pela equipa; têm prioridade sobre as indicações gerais e sobre os modelos):
${textoRegras()}

` : ""}INFORMAÇÃO DE REFERÊNCIA:
${contextoTrabalho()}

DADOS DA APP (hoje: ${fmt(hoje())}; utilizador: ${euNome() || quem() || "desconhecido"}):
${dadosApp()}${(() => { const r = modelosRelevantes(pedido); return r.length ? `\n\nMODELO(S) DA SECRETARIA MAIS ADEQUADO(S) A ESTE PEDIDO (segue a estrutura e as fórmulas; adapta ao caso e mantém [ ] no que não souberes):\n${r.map((m) => `«${m.t}»:\n${m.x}`).join("\n\n")}` : ""; })()}`;
}
function fmtResposta(t) {
  const linhas = esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").split("\n");
  let html = "", lista = false;
  for (const l of linhas) {
    const m = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (m) { if (!lista) { html += "<ul>"; lista = true; } html += `<li>${m[1]}</li>`; continue; }
    if (lista) { html += "</ul>"; lista = false; }
    html += l.trim() ? `<p>${l.replace(/^#{1,4}\s*/, "")}</p>` : "";
  }
  return html + (lista ? "</ul>" : "");
}
const limparPensar = (t) => String(t || "").replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
// O MESTRE escreve [[EXTENSO 45656,16]] e a app troca pelo valor formatado e por extenso (sem erros de contas).
const expandirCaucao = (t) => String(t || "").replace(/\[\[CAUCAO\s+([\d.,]+)\s+([\d\s,e+-]+?)\s*\]\]/gi, (m, v, an) => {
  let anos = []; for (const p of an.split(/[\s,e+]+/).filter(Boolean)) { const [x, y] = p.split("-").map(Number); if (y) for (let n = x; n <= y; n++) anos.push(n); else anos.push(x); }
  const r = calcLiberacao(lerValor(v), anos); return r ? r.frase : m;
});
const expandirExtenso = (t) => String(t || "").replace(/\[\[EXTENSO\s+([\d.,\s]+?)\s*\]\]/g, (m, v) => { const n = lerValor(v); return n === null ? m : valorCompleto(n); });
const RX_ACAO = /\[\[ADICIONAR_URGENTE\s+(\{[\s\S]*?\})\s*\]\]/;
function lerAcao(t) { const m = String(t || "").match(RX_ACAO); if (!m) return null; try { return JSON.parse(m[1]); } catch { return null; } }
const RX_LEMBRAR = /\[\[LEMBRAR\s+(\{[\s\S]*?\})\s*\]\]/;
function lerLembrar(t) { const m = String(t || "").match(RX_LEMBRAR); if (!m) return null; try { const r = JSON.parse(m[1]); return r && r.texto ? r : null; } catch { return null; } }
const semAcao = (t) => limparPensar(t).replace(RX_ACAO, "").replace(RX_LEMBRAR, "").trim();
function msgIA(m, i) {
  const ac = !chatOcupado || m.t ? lerAcao(m.t) : null;
  const card = ac && ac.edoc ? `<form class="acao" data-acao="${i}">
      <div><strong>Adicionar aos Edocs urgentes</strong>: ${esc(normEdocTxt(ac.edoc))}${ac.assunto ? " — " + esc(ac.assunto) : ""}<br><span class="muted small">${esc(PRIO[ac.prio] || PRIO[2])} · ${esc(SITUACOES.includes(ac.situacao) ? ac.situacao : "Outro")}${ac.resp ? " · " + esc(ac.resp) : ""}${isoData(ac.prazo) ? " · prazo " + esc(fmt(ac.prazo)) : ""}</span></div>
      ${m.feito ? `<span class="ok-t">Adicionado.</span>` : `<input type="url" placeholder="Link do Edoc (obrigatório)" aria-label="Link do Edoc"><button class="btn small primary" type="submit">Adicionar</button>`}</form>` : "";
  const lb = !chatOcupado || m.t ? lerLembrar(m.t) : null;
  const cardL = lb ? `<form class="acao lembrar" data-lembrar="${i}"><div><strong>Guardar nas Regras do MESTRE</strong> (${esc(TEMAS_REGRA.includes(lb.tema) ? lb.tema : "Outro")})<br><span class="small">${esc(String(lb.texto).slice(0, 500))}</span></div>
      ${m.lembrado ? `<span class="ok-t">Guardada.</span>` : `<button class="btn small primary" type="submit">Guardar regra</button>`}</form>` : "";
  return `<div class="msg ia"><div class="bolha">${fmtResposta(semAcao(m.t)) || '<p class="muted">A pensar…</p>'}</div>${card}${cardL}${m.t && !(chatOcupado && i === (chatConvs.find((x) => x.id === chatAtual)?.msgs.length || 0) - 1) ? `<div class="msg-acts"><button class="btn small ghost" type="button" data-copiar="${i}">Copiar</button><button class="btn small ghost" type="button" data-word="${i}">Passar a Word</button><button class="btn small ghost" type="button" data-assinar="${i}">Enviar para assinatura</button></div><div class="assinar-box" data-box="${i}"></div>` : ""}</div>`;
}
const normEdocTxt = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, "");
function desenharChat() {
  const c = chatConvs.find((x) => x.id === chatAtual);
  const msgs = c ? c.msgs : [];
  $("chatMsgs").innerHTML = msgs.length ? msgs.map((m, i) => m.r === "user"
    ? `<div class="msg eu"><div class="bolha">${esc(m.t).replace(/\n/g, "<br>")}${m.anexo ? `<div class="anexo-tag">Anexo: ${esc(m.anexo)}</div>` : ""}</div></div>`
    : msgIA(m, i)).join("")
    : `<div class="chat-vazio"><div class="mestre-fig" aria-hidden="true"><img src="icons/mestre-corpo-sem-mao.webp" alt="" width="121" height="200"><img class="mao" src="icons/mestre-mao.webp" alt="" width="121" height="200"></div><p><strong>Olá, sou o MESTRE. Como posso ajudar?</strong></p><p class="muted">Posso redigir ofícios, rever textos, explicar prazos do CPA ou o passo seguinte de um pedido de indemnização.</p></div>`;
  $("chatMsgs").scrollTop = $("chatMsgs").scrollHeight;
  $("chatHist").innerHTML = chatConvs.length ? chatConvs.map((x) => `<div class="hist-i${x.id === chatAtual ? " on" : ""}">
      <button type="button" class="hist-b" data-conv="${esc(x.id)}"><span>${esc(x.titulo || "Conversa")}</span><small>${esc(quando(x.em))}</small></button>
      <button type="button" class="hist-x" data-conv-rm="${esc(x.id)}" aria-label="Apagar conversa">Apagar</button></div>`).join("")
    : `<p class="empty small">Sem conversas guardadas.</p>`;
  $("chatSug").innerHTML = msgs.length ? "" : [
    ["Fazer ofício", "Quero fazer um ofício. Segue o relatório detalhado do Edoc (anexe o PDF ou cole o texto):\n"],
    ["Rever um texto", "Revê este texto, corrige o português e torna-o mais claro e profissional:\n"],
    ["Que prazo se aplica?", "Que prazo se aplica nesta situação e como se conta? Situação: "],
    ["Passo seguinte (indemnização)", "Num pedido de indemnização, qual é o passo seguinte e que ofício devo usar? Situação: "],
    ["Rever ofício", "Revê este ofício antes de seguir para assinatura (anexe o Word ou cole o texto):\n"],
    ["O que está por assinar?", "O que está por assinar e há quanto tempo?"],
    ["O que está em atraso?", "Que Edocs urgentes estão em atraso ou parados há mais tempo?"],
  ].map(([t, p]) => `<button type="button" class="fchip" data-sug="${esc(p)}">${esc(t)}</button>`).join("");
}
function abrirAssistente() {
  chatLer();
  if (!chatAtual || !chatConvs.some((x) => x.id === chatAtual)) chatAtual = chatConvs[0]?.id || null;
  $("chatStatus").textContent = semChave() ? "O MESTRE ainda não está configurado (falta a chave do Groq)." : "";
  $("chatStatus").className = semChave() ? "status err" : "status";
  desenharChat(); $("mestreOla").hidden = true; $("mestre").hidden = false; $("btnMestreAbrir").setAttribute("aria-expanded", "true"); $("btnMestreAbrir").classList.add("aberto"); setTimeout(() => $("chatTxt").focus(), 50);
}
/* Anexos: imagens vão ao modelo de visão; PDF com texto é lido no browser (pdf.js); PDF digitalizado é convertido em imagens. */
let chatAnexo = null; // { nome, tipo: "img"|"doc", imgs: [dataUrl], texto }
let pdfjs = null;
async function carregarPdfjs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import(new URL("vendor/pdf.min.mjs", location.href).href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.mjs", location.href).href;
  return pdfjs;
}
function lerFicheiroURL(f) { return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(f); }); }
async function reduzirImagem(src, max = 1600) {
  const img = new Image(); img.src = src; await img.decode();
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}
async function prepararAnexo(f) {
  const st = $("chatStatus");
  if (f.size > 15 * 1024 * 1024) { st.textContent = "Ficheiro demasiado grande (máximo 15 MB)."; st.className = "status err"; return; }
  st.textContent = `A ler «${f.name}»…`; st.className = "status";
  try {
    if (f.type.startsWith("image/")) chatAnexo = { nome: f.name, tipo: "img", imgs: [await reduzirImagem(await lerFicheiroURL(f))] };
    else if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
      const lib = await carregarPdfjs();
      const pdf = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
      let texto = "";
      for (let p = 1; p <= Math.min(pdf.numPages, 20); p++) { const pg = await pdf.getPage(p); const tc = await pg.getTextContent(); texto += tc.items.map((i) => i.str).join(" ") + "\n\n"; }
      texto = texto.replace(/[ \t]+/g, " ").trim();
      if (texto.length > 200) chatAnexo = { nome: f.name, tipo: "doc", texto: texto.slice(0, 15000), paginas: pdf.numPages };
      else {
        const imgs = [];
        for (let p = 1; p <= Math.min(pdf.numPages, 3); p++) {
          const pg = await pdf.getPage(p); const vp = pg.getViewport({ scale: 1.6 });
          const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
          await pg.render({ canvasContext: c.getContext("2d"), viewport: vp, canvas: c }).promise;
          imgs.push(await reduzirImagem(c.toDataURL("image/jpeg", 0.85)));
        }
        chatAnexo = { nome: f.name, tipo: "img", imgs, paginas: pdf.numPages };
      }
    } else if (/\.docx$/i.test(f.name)) {
      const z = await JSZip.loadAsync(await f.arrayBuffer());
      const x = await z.file("word/document.xml").async("string");
      const texto = x.replace(/<w:tab\/>/g, "\t").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\n{3,}/g, "\n\n").trim();
      chatAnexo = { nome: f.name, tipo: "doc", texto: texto.slice(0, 15000), word: true };
    } else chatAnexo = { nome: f.name, tipo: "doc", texto: (await f.text()).slice(0, 15000) };
    st.textContent = "";
  } catch { chatAnexo = null; st.textContent = "Não consegui ler esse ficheiro."; st.className = "status err"; }
  desenharAnexo();
}
function desenharAnexo() {
  const box = $("chatAnexo");
  if (!chatAnexo) { box.hidden = true; box.innerHTML = ""; return; }
  const det = chatAnexo.tipo === "img" ? `${chatAnexo.imgs.length} imagem(ns)` : `${chatAnexo.paginas ? chatAnexo.paginas + " página(s), " : ""}texto lido`;
  box.innerHTML = `<span>Anexo: <strong>${esc(chatAnexo.nome)}</strong> · ${esc(det)}${chatAnexo.paginas > (chatAnexo.tipo === "img" ? 3 : 20) ? " (só as primeiras páginas)" : ""}</span><button type="button" class="ct-b" id="btnAnexoTirar">Retirar</button>`;
  box.hidden = false;
}
$("btnChatAnexar").addEventListener("click", () => $("chatFicheiro").click());
$("chatFicheiro").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) prepararAnexo(f); });
$("chatAnexo").addEventListener("click", (e) => { if (e.target.id === "btnAnexoTirar") { chatAnexo = null; desenharAnexo(); } });
$("mestre").addEventListener("dragover", (e) => { e.preventDefault(); });
$("mestre").addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) prepararAnexo(f); });
$("chatTxt").addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])][0]; if (f && f.type.startsWith("image/")) { e.preventDefault(); prepararAnexo(f); } });

/* Ditado por voz (Chrome/Edge) */
const Reconhecimento = window.SpeechRecognition || window.webkitSpeechRecognition;
let ditado = null;
if (!Reconhecimento) $("btnChatDitar").hidden = true;
$("btnChatDitar").addEventListener("click", () => {
  if (ditado) { ditado.stop(); return; }
  ditado = new Reconhecimento(); ditado.lang = "pt-PT"; ditado.continuous = true; ditado.interimResults = true;
  const base = $("chatTxt").value; let final = "";
  ditado.onresult = (ev) => {
    let prov = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) final += t + " "; else prov += t; }
    $("chatTxt").value = (base ? base + " " : "") + final + prov;
  };
  ditado.onerror = (ev) => { $("chatStatus").textContent = ev.error === "not-allowed" ? "Permita o microfone para este site para poder ditar." : "O ditado parou."; $("chatStatus").className = "status err"; };
  ditado.onend = () => { ditado = null; $("btnChatDitar").textContent = "Ditar"; $("btnChatDitar").setAttribute("aria-pressed", "false"); $("btnChatDitar").classList.remove("on"); };
  ditado.start(); $("btnChatDitar").textContent = "A ouvir… parar"; $("btnChatDitar").setAttribute("aria-pressed", "true"); $("btnChatDitar").classList.add("on");
  $("chatStatus").textContent = "Fale normalmente; carregue outra vez para parar."; $("chatStatus").className = "status";
});

async function enviarChat() {
  if (ditado) ditado.stop();
  const txt = $("chatTxt").value.trim() || (chatAnexo ? (chatAnexo.word ? "Revê este ofício antes de seguir para assinatura." : "Resume este documento, diz o que é pedido e propõe um rascunho de resposta.") : ""), st = $("chatStatus");
  if (!txt || chatOcupado) return;
  if (semChave()) { st.textContent = "O MESTRE ainda não está configurado (falta a chave do Groq)."; st.className = "status err"; return; }
  let c = chatConvs.find((x) => x.id === chatAtual);
  if (!c) { c = { id: "n" + Date.now().toString(36), titulo: txt.slice(0, 60), em: new Date().toISOString(), msgs: [] }; chatConvs.unshift(c); chatAtual = c.id; }
  const anexo = chatAnexo; chatAnexo = null; desenharAnexo();
  const mu = { r: "user", t: txt };
  if (anexo) { mu.anexo = anexo.nome; if (anexo.tipo === "doc") mu.doc = anexo.texto; }
  c.msgs.push(mu); c.msgs.push({ r: "assistant", t: "" });
  c.em = new Date().toISOString(); chatConvs = [c, ...chatConvs.filter((x) => x.id !== c.id)];
  $("chatTxt").value = ""; chatOcupado = true; $("mestreHead").classList.add("pensando"); $("btnChatEnviar").disabled = true; st.textContent = "A responder…"; st.className = "status";
  desenharChat();
  const resp = c.msgs[c.msgs.length - 1];
  try {
    const hist = c.msgs.slice(0, -1).slice(-20).map((m) => ({ role: m.r, content: limparPensar(m.t) + (m.doc ? `\n\n[Documento anexado «${m.anexo}»]:\n${m.doc}` : m.anexo ? `\n\n[Foi anexado «${m.anexo}» (imagem)]` : "") }));
    const comImg = anexo && anexo.tipo === "img";
    if (comImg) { const u = hist[hist.length - 1]; u.content = [{ type: "text", text: u.content }, ...anexo.imgs.map((url) => ({ type: "image_url", image_url: { url } }))]; }
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + GROQ_API_KEY },
      body: JSON.stringify({ model: comImg ? await escolherModelo() : await modeloTexto(), temperature: 0.15, stream: true, messages: [{ role: "system", content: promptSistema(c.msgs.slice(-4).map((m) => m.t + " " + (m.doc || "").slice(0, 3000)).join(" ")) }, ...hist] }),
    });
    if (!r.ok || !r.body) throw new Error("groq " + r.status);
    const leitor = r.body.getReader(), dec = new TextDecoder(); let buf = "", ultimo = 0;
    for (;;) {
      const { done, value } = await leitor.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      const partes = buf.split("\n"); buf = partes.pop();
      for (const p of partes) {
        const s = p.trim(); if (!s.startsWith("data:")) continue;
        const d = s.slice(5).trim(); if (d === "[DONE]") continue;
        try { const j = JSON.parse(d); resp.t += j.choices?.[0]?.delta?.content || ""; } catch {}
      }
      if (Date.now() - ultimo > 120) { ultimo = Date.now(); desenharChat(); }
    }
    resp.t = expandirExtenso(expandirCaucao(limparPensar(resp.t))) || "Não obtive resposta. Tente reformular a pergunta.";
    st.textContent = "";
  } catch (e) {
    resp.t = resp.t || "Não foi possível obter resposta (sem ligação ou limite do serviço atingido). Tente daqui a pouco.";
    st.textContent = String(e.message).includes("429") ? "Limite de pedidos do Groq atingido; aguarde um minuto." : "Erro ao contactar o MESTRE."; st.className = "status err";
  }
  c.msgs = c.msgs.slice(-CHAT_MAX_MSG);
  chatOcupado = false; $("mestreHead").classList.remove("pensando"); $("btnChatEnviar").disabled = false; await chatGravar(c); desenharChat(); $("chatTxt").focus();
}
function olaMestre() {
  try { if (sessionStorage.getItem("kz-mestre-ola")) return; sessionStorage.setItem("kz-mestre-ola", "1"); } catch {}
  setTimeout(() => {
    if ($("btnMestreAbrir").hidden || !$("mestre").hidden) return;
    $("mestreOla").hidden = false;
    setTimeout(() => { $("mestreOla").hidden = true; }, 7000);
  }, 2500);
}
$("mestreOla").addEventListener("click", () => { $("mestreOla").hidden = true; abrirAssistente(); });
function fecharMestre() { $("mestreOla").hidden = true; $("mestre").hidden = true; $("btnMestreAbrir").setAttribute("aria-expanded", "false"); $("btnMestreAbrir").classList.remove("aberto"); }
$("btnMestreAbrir").addEventListener("click", () => ($("mestre").hidden ? abrirAssistente() : fecharMestre()));
$("btnMestreFechar").addEventListener("click", fecharMestre);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("mestre").hidden) fecharMestre(); });
$("btnMestreConversas").addEventListener("click", () => {
  const box = $("mestreHist"), abrir = box.hidden;
  box.hidden = !abrir; $("btnMestreConversas").setAttribute("aria-expanded", String(abrir));
});
$("btnChatNova").addEventListener("click", () => { chatAtual = null; $("mestreHist").hidden = true; $("chatStatus").textContent = ""; desenharChat(); $("chatTxt").focus(); });
$("chatForm").addEventListener("submit", (e) => { e.preventDefault(); enviarChat(); });
$("chatTxt").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviarChat(); } });
$("chatSug").addEventListener("click", (e) => { const b = e.target.closest("[data-sug]"); if (!b) return; $("chatTxt").value = b.dataset.sug; $("chatTxt").focus(); });
$("chatHist").addEventListener("click", (e) => {
  const rm = e.target.closest("[data-conv-rm]");
  if (rm) { const id = rm.dataset.convRm; chatConvs = chatConvs.filter((x) => x.id !== id); if (chatAtual === id) chatAtual = chatConvs[0]?.id || null; fb.D.remove(chatRef(id)).catch(() => {}); desenharChat(); return; }
  const b = e.target.closest("[data-conv]"); if (!b) return; chatAtual = b.dataset.conv; $("mestreHist").hidden = true; $("btnMestreConversas").setAttribute("aria-expanded", "false"); desenharChat();
});
$("btnChatApagarTudo").addEventListener("click", (e) => {
  const b = e.currentTarget;
  if (b.dataset.ok !== "1") { b.dataset.ok = "1"; b.textContent = "Confirmar apagar tudo"; setTimeout(() => { b.dataset.ok = ""; b.textContent = "Apagar histórico"; }, 4000); return; }
  chatConvs = []; chatAtual = null; fb.D.remove(chatRef()).catch(() => {}); b.dataset.ok = ""; b.textContent = "Apagar histórico"; desenharChat();
});
/* Enviar para assinatura: cria o Edoc urgente «Ofício por assinar» (o link do Edoc é obrigatório). */
function formAssinar(texto) {
  const o = partesOficio(texto);
  const edoc = ((o.ref || "").match(/[A-Z_]+\/\d{4}\/\d+/i) || [""])[0].toUpperCase();
  const assunto = /^\[/.test(o.assunto) ? "" : o.assunto;
  return `<form class="acao assinar">
    <strong>Enviar para assinatura</strong>
    <span class="muted small">Cria o Edoc urgente na situação «Ofício por assinar» e avisa quem tem as notificações ligadas.</span>
    <label class="f">N.º do Edoc<input type="text" name="edoc" value="${esc(edoc)}" placeholder="Ex.: OD/2026/36597" required></label>
    <label class="f">De que se trata<input type="text" name="assunto" value="${esc(assunto ? "Ofício: " + assunto : "Ofício")}"></label>
    <label class="f">Prioridade<select name="prio"><option value="1">Muito urgente</option><option value="2" selected>Urgente</option><option value="3">Normal</option></select></label>
    <label class="f">Link do Edoc<input type="url" name="link" placeholder="https://edoc.cm-matosinhos.pt/..." required></label>
    <div class="actions"><button class="btn small ghost" type="button" data-fechar-assinar>Cancelar</button><button class="btn small primary" type="submit">Criar «Ofício por assinar»</button></div>
  </form>`;
}
async function submeterAssinar(f, st) {
  const edoc = normEdocTxt(f.edoc.value), link = linkEdoc(f.link.value);
  if (!edoc) { st.textContent = "Indique o n.º do Edoc."; st.className = "status err"; f.edoc.focus(); return false; }
  if (!link) { st.textContent = "Cole o link da página do Edoc (https://edoc.cm-matosinhos.pt/...)."; st.className = "status err"; f.link.focus(); return false; }
  const ja = est.urgentes.find((u) => !u.tratado && u.edoc === edoc);
  try {
    if (ja) regHist(ja, "Enviado para assinatura");
    if (ja) await fb.D.update(fb.D.ref(fb.db, `${COL_URGENTES}/${ja.id}`), { situacao: "Ofício por assinar", situacaoEm: new Date().toISOString(), situacaoPor: euNome() || quem(), link: ja.link || link });
    else { const r = fb.D.push(fb.D.ref(fb.db, COL_URGENTES)), novo = {
      edoc, assunto: f.assunto.value.trim().slice(0, 200), prio: +f.prio.value || 2, nota: "Assinar o ofício", resp: "", prazo: "",
      situacao: "Ofício por assinar", situacaoEm: new Date().toISOString(), link, tratado: false, criadoPor: euNome() || quem(), criadoEm: new Date().toISOString(),
    }; await fb.D.set(r, novo); regHist({ id: r.key, ...novo }, "Adicionado e enviado para assinatura"); }
    st.textContent = ja ? `${edoc} já estava nos urgentes: passou para «Ofício por assinar».` : `${edoc} criado como «Ofício por assinar».`; st.className = "status";
    return true;
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; return false; }
}
$("chatMsgs").addEventListener("submit", async (e) => {
  const fl = e.target.closest("form.lembrar");
  if (fl) {
    e.preventDefault();
    const c = chatConvs.find((x) => x.id === chatAtual); const m = c && c.msgs[+fl.dataset.lembrar]; const lb = m && lerLembrar(m.t); if (!lb) return;
    if (await guardarRegra(lb.texto, lb.tema, $("chatStatus"))) { m.lembrado = true; chatGravar(c); desenharChat(); }
    return;
  }
  const fa = e.target.closest("form.assinar");
  if (fa) { e.preventDefault(); if (await submeterAssinar(fa, $("chatStatus"))) fa.outerHTML = `<p class="ok-t small">Enviado para assinatura.</p>`; return; }
  const f = e.target.closest("form.acao"); if (!f) return; e.preventDefault();
  const c = chatConvs.find((x) => x.id === chatAtual); const m = c && c.msgs[+f.dataset.acao]; const ac = m && lerAcao(m.t); if (!ac) return;
  const link = linkEdoc(f.querySelector("input").value), st = $("chatStatus");
  if (!link) { st.textContent = "Cole o link da página do Edoc (https://edoc.cm-matosinhos.pt/...)."; st.className = "status err"; f.querySelector("input").focus(); return; }
  const edoc = normEdocTxt(ac.edoc);
  if (est.urgentes.some((u) => !u.tratado && u.edoc === edoc)) { st.textContent = `O ${edoc} já está na lista de urgentes.`; st.className = "status err"; return; }
  try {
    const rM = fb.D.push(fb.D.ref(fb.db, COL_URGENTES));
    await fb.D.set(rM, {
      edoc, assunto: String(ac.assunto || "").slice(0, 200), prio: [1, 2, 3].includes(+ac.prio) ? +ac.prio : 2, nota: String(ac.nota || "").slice(0, 300),
      resp: EQUIPA.some((p) => p.nome === ac.resp) ? ac.resp : "", prazo: isoData(ac.prazo) ? ac.prazo : "",
      situacao: SITUACOES.includes(ac.situacao) ? ac.situacao : "Outro", situacaoEm: new Date().toISOString(), link,
      tratado: false, criadoPor: euNome() || quem(), criadoEm: new Date().toISOString(),
    });
    regHist({ id: rM.key, edoc, assunto: ac.assunto, prio: ac.prio, link }, "Adicionado (pelo MESTRE)");
    m.feito = true; await chatGravar(c); desenharChat(); st.textContent = `${edoc} adicionado aos Edocs urgentes.`; st.className = "status";
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; }
});
/* Passar a Word: usa o modelo de ofício da Secretaria (vendor/modelo-oficio.docx), com os campos {{...}} preenchidos. */
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const iniciais = (n) => String(n || "").split(/\s+/).filter((p) => p && !/^(d[aeo]s?|e)$/i.test(p)).map((p) => p[0].toUpperCase()).filter((c, k, l) => k === 0 || k === l.length - 1).join("") || "[iniciais]";
function partesOficio(texto) {
  const r = { trat: "EXMO.(A) SENHOR(A)", dest: ["[Nome do destinatário]", "[E-mail ou morada]"], ref: "[Referência]", assunto: "[Assunto]", corpo: [] };
  const fecho = /^(com os melhores cumprimentos|a coordenadora|o coordenador|departamento de conservação|cd\/|\(\*\)|pede-se o favor|nota\s*:|modelo usado\s*:)/i;
  for (const l0 of String(texto).replace(/\*\*/g, "").split("\n")) {
    const l = l0.trim(); if (!l) continue;
    let m;
    if ((m = l.match(/^destinat[aá]rio\s*:\s*(.+)$/i))) { const p = m[1].split("|").map((x) => x.trim()).filter(Boolean); if (p.length) { if (/^exm[oa]/i.test(p[0])) r.trat = p.shift().toUpperCase(); if (p.length) r.dest = p; } continue; }
    if ((m = l.match(/^(?:nossa\s+)?refer[eê]ncia\s*:\s*(.+)$/i))) { r.ref = m[1]; continue; }
    if ((m = l.match(/^assunto\s*:\s*(.+)$/i))) { r.assunto = m[1]; continue; }
    if (fecho.test(l)) continue;
    if (!r.corpo.length && /^exm[oa]\.?/i.test(l)) continue; // saudação: no modelo o destinatário vai no cabeçalho
    r.corpo.push(l.replace(/^\s*(?:[-*•])\s+/, "- ").replace(/^#{1,4}\s*/, ""));
  }
  return r;
}
function trocarParagrafo(xml, marca, linhas) {
  const i = xml.indexOf(marca); if (i < 0) return xml;
  const a = xml.lastIndexOf("<w:p ", i), b = xml.indexOf("</w:p>", i) + 6;
  const p = xml.slice(a, b);
  return xml.slice(0, a) + linhas.map((t) => p.replace(marca, xmlEsc(t))).join("") + xml.slice(b);
}
async function passarAWord(texto) {
  if (!window.JSZip) throw new Error("sem JSZip");
  const zip = await JSZip.loadAsync(await (await fetch("vendor/modelo-oficio.docx")).arrayBuffer());
  let x = await zip.file("word/document.xml").async("string");
  const o = partesOficio(texto);
  const dest = o.dest.length > 1 ? o.dest : [o.dest[0], ""];
  x = trocarParagrafo(x, "{{DEST1}}", dest.slice(0, -1));
  x = x.replace("{{DEST2}}", xmlEsc(dest[dest.length - 1]));
  x = x.replace("{{TRAT}}", xmlEsc(o.trat)).replace("{{REF}}", xmlEsc(o.ref)).replace("{{DATA}}", xmlEsc(new Date().toLocaleDateString("pt-PT")))
    .replace("{{ASSUNTO}}", xmlEsc(o.assunto)).replace("{{INI}}", xmlEsc(iniciais(euNome())));
  x = trocarParagrafo(x, "{{CORPO}}", o.corpo.length ? o.corpo : ["[Texto do ofício]"]);
  zip.file("word/document.xml", x);
  const blob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const nome = `Oficio_${(o.ref.match(/[A-Z_]+\/\d{4}\/\d+/) || [new Date().toISOString().slice(0, 10)])[0].replace(/\//g, "-")}.docx`;
  const el = document.createElement("a"); el.href = URL.createObjectURL(blob); el.download = nome; el.click();
  setTimeout(() => URL.revokeObjectURL(el.href), 5000);
}
$("chatMsgs").addEventListener("click", async (e) => {
  if (e.target.closest("[data-fechar-assinar]")) { e.target.closest("form.assinar").remove(); return; }
  const as = e.target.closest("[data-assinar]");
  if (as) {
    const c = chatConvs.find((x) => x.id === chatAtual); const m = c && c.msgs[+as.dataset.assinar]; if (!m) return;
    const box = $("chatMsgs").querySelector(`[data-box="${as.dataset.assinar}"]`); if (box.innerHTML) { box.innerHTML = ""; return; }
    box.innerHTML = formAssinar(semAcao(m.t)); box.querySelector('[name="link"]').focus(); return;
  }
  const w = e.target.closest("[data-word]");
  if (w) {
    const c = chatConvs.find((x) => x.id === chatAtual); const m = c && c.msgs[+w.dataset.word]; if (!m) return;
    w.disabled = true; w.textContent = "A preparar…";
    try { await passarAWord(semAcao(m.t)); w.textContent = "Word descarregado"; }
    catch { $("chatStatus").textContent = "Não consegui gerar o Word."; $("chatStatus").className = "status err"; w.textContent = "Passar a Word"; }
    setTimeout(() => { w.disabled = false; w.textContent = "Passar a Word"; }, 2500);
    return;
  }
  const b = e.target.closest("[data-copiar]"); if (!b) return;
  const c = chatConvs.find((x) => x.id === chatAtual); const m = c && c.msgs[+b.dataset.copiar]; if (!m) return;
  try { await navigator.clipboard.writeText(semAcao(m.t)); b.textContent = "Copiado"; setTimeout(() => (b.textContent = "Copiar"), 1500); } catch {}
});

/* ---------------- Mapas (Excel partilhados no SharePoint/OneDrive da Câmara) ---------------- */
// Os links ficam na base de dados (só visível com sessão iniciada), nunca no código, que é público.
const linkMapa = (s) => { try { const u = new URL(String(s || "").trim()); return u.protocol === "https:" && /^(cmmat|cmmat-my)\.sharepoint\.com$/.test(u.hostname) ? u.href : ""; } catch { return ""; } };
function origemMapa(l) {
  try {
    const u = new URL(l), p = u.pathname;
    const pes = p.match(/\/personal\/([a-z0-9_]+?)_cm-matosinhos_pt/i);
    if (pes) return "OneDrive de " + pes[1].split("_").map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" ");
    const site = p.match(/\/s\/([^/]+)/); if (site) return "SharePoint · " + decodeURIComponent(site[1]);
  } catch {}
  return "SharePoint da Câmara";
}
function desenharMapas() {
  const fixos = (MAPAS || []).map((m, i) => ({ ...m, id: "", fixo: true, ordem: i }));
  const extra = [...est.mapas].sort((a, b) => (a.ordem ?? 999) - (b.ordem ?? 999) || String(a.nome).localeCompare(String(b.nome), "pt"));
  const l = [...fixos, ...extra];
  $("mapasLista").innerHTML = l.length ? l.map((m) => `<div class="mapa">
      <div class="mapa-main"><strong>${esc(m.nome)}</strong>${m.desc ? `<span>${esc(m.desc)}</span>` : ""}<span class="muted small">${esc(origemMapa(m.link))}</span></div>
      <div class="mapa-acts">${linkMapa(m.link) ? `<a class="btn small primary" href="${esc(linkMapa(m.link))}" target="_blank" rel="noopener">Abrir</a>` : ""}
        ${tipoDoMapa(m) ? `<button class="btn small" type="button" data-mapa-painel="${tipoDoMapa(m)}">Painel</button>` : ""}
        ${m.fixo ? "" : `<button class="btn small ghost" type="button" data-mapa-nome="${esc(m.id)}" aria-label="Mudar o nome de ${esc(m.nome)}">Mudar nome</button>`}
        ${m.fixo ? "" : `<button class="btn small ghost danger" type="button" data-mapa-rm="${esc(m.id)}" aria-label="Retirar ${esc(m.nome)}">Retirar</button>`}</div></div>`).join("")
    : `<p class="empty">Ainda não há mapas. Use «Adicionar mapa» para juntar os links dos Excel partilhados.</p>`;
  if (!l.length) $("mapasAddBox").open = true;
}
$("btnMapas").addEventListener("click", () => { $("mapasStatus").textContent = ""; desenharMapas(); mostrar("vMapas"); });
$("btnVoltarMapas").addEventListener("click", () => mostrar("vPainel"));
$("mapaForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const st = $("mapasStatus"), nome = $("mapaNome").value.trim(), link = linkMapa($("mapaLink").value);
  if (!nome) { $("mapaNome").focus(); return; }
  if (!link) { st.textContent = "O link tem de ser de um ficheiro no SharePoint/OneDrive da Câmara (cmmat.sharepoint.com ou cmmat-my.sharepoint.com)."; st.className = "status err"; $("mapaLink").focus(); return; }
  try {
    await fb.D.set(fb.D.push(fb.D.ref(fb.db, COL_MAPAS)), { nome, desc: $("mapaDesc").value.trim(), link, ordem: (MAPAS || []).length + est.mapas.length, criadoPor: euNome() || quem(), criadoEm: new Date().toISOString() });
    $("mapaForm").reset(); st.textContent = `«${nome}» adicionado.`; st.className = "status"; $("mapaNome").focus();
  } catch { st.textContent = "Não consegui guardar. Verifique a internet."; st.className = "status err"; }
});
$("mapasLista").addEventListener("click", async (e) => {
  const pn = e.target.closest("[data-mapa-painel]"); if (pn) { abrirPainelMapa(pn.dataset.mapaPainel); return; }
  const rn = e.target.closest("[data-mapa-nome]");
  if (rn) {
    const m = est.mapas.find((x) => x.id === rn.dataset.mapaNome); if (!m) return;
    const novo = (prompt("Novo nome do mapa:", m.nome || "") || "").trim();
    if (!novo || novo === m.nome) return;
    try { await fb.D.update(fb.D.ref(fb.db, `${COL_MAPAS}/${m.id}`), { nome: novo }); $("mapasStatus").textContent = `Nome mudado para «${novo}».`; $("mapasStatus").className = "status"; }
    catch { $("mapasStatus").textContent = "Não consegui mudar o nome. Verifique a internet."; $("mapasStatus").className = "status err"; }
    return;
  }
  const b = e.target.closest("[data-mapa-rm]"); if (!b) return;
  if (b.dataset.ok !== "1") { b.dataset.ok = "1"; b.textContent = "Confirmar retirar"; setTimeout(() => { b.dataset.ok = ""; b.textContent = "Retirar"; }, 4000); return; }
  try { await fb.D.remove(fb.D.ref(fb.db, `${COL_MAPAS}/${b.dataset.mapaRm}`)); }
  catch { $("mapasStatus").textContent = "Não consegui retirar. Verifique a internet."; $("mapasStatus").className = "status err"; }
});

/* ---------------- Fundo personalizado (por conta) ---------------- */
// Guardado em kaizen_fundos/<nome> (imagem reduzida, JPEG) e em cache local para aparecer logo ao abrir.
const COL_FUNDOS = "kaizen_fundos";
const chaveFundo = () => (est.conta || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Transparência das caixas (0 = opacas): o mínimo de opacidade depende de a foto ser clara ou escura e do tema, para o texto continuar legível
let fundoTransp = (() => { try { return +localStorage.getItem("kz-fundo-transp") || 0; } catch { return 0; } })(), fundoLuz = 0.5;
const temaEscuro = () => matchMedia("(prefers-color-scheme: dark)").matches;
function aplicarTransp() {
  const contraste = temaEscuro() ? fundoLuz > 0.55 : fundoLuz < 0.45; // foto «contra» o texto do tema
  const t = fundoTransp / 100, minimo = contraste ? 0.22 : 0.06, a = 1 - t * (1 - minimo);
  const st = document.body.style;
  st.setProperty("--painel-a", `${Math.round(a * 100)}%`);
  st.setProperty("--painel-blur", `${Math.round(16 - t * 12)}px`);
  st.setProperty("--fundo-veu", `${Math.round(35 - t * 25)}%`);
  document.body.classList.toggle("transp-alta", t >= 0.55);
  document.body.classList.toggle("transp", document.body.classList.contains("com-fundo") && fundoTransp > 0);
  if ($("fundoTranspV")) $("fundoTranspV").textContent = fundoTransp ? `${fundoTransp}%` : "desligada";
}
function medirLuz(img) {
  const im = new Image();
  im.onload = () => { try { const c = document.createElement("canvas"); c.width = c.height = 24; const g = c.getContext("2d"); g.drawImage(im, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    fundoLuz = s / (d.length / 4); aplicarTransp(); } catch {} };
  im.src = img;
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", aplicarTransp);
// Com o Modo Natal ligado mostra-se o fundo de Natal; o fundo de cada pessoa fica guardado e volta ao desligar
const NATAL_FUNDO = "icons/natal-fundo.jpg";
let fundoProprio = null;
function fundoNoEcra() {
  const img = document.body.classList.contains("com-neve") ? NATAL_FUNDO : fundoProprio;
  document.body.classList.toggle("com-fundo", !!img);
  document.body.style.setProperty("--fundo-img", img ? `url("${img}")` : "none");
  if (img) medirLuz(img);
  aplicarTransp();
}
function aplicarFundo(img) {
  fundoProprio = img || null; fundoNoEcra();
  const pv = $("fundoPrev"); if (pv) { pv.hidden = !img; pv.style.backgroundImage = img ? `url("${img}")` : ""; }
  $("fundoRemover").hidden = !img;
  $("fundoTranspBox").hidden = $("fundoTranspAj").hidden = !img; $("fundoTransp").value = fundoTransp;
}
try { const c = JSON.parse(localStorage.getItem("kz-fundo") || "null"); if (c && c.img) aplicarFundo(c.img); } catch {}
async function carregarFundo() {
  const k = chaveFundo(); if (!k || !fb) return;
  try {
    const snap = await fb.D.get(fb.D.ref(fb.db, `${COL_FUNDOS}/${k}`)); const v = snap.val();
    if (chaveFundo() !== k) return;
    if (v && typeof v.transp === "number") { fundoTransp = v.transp; try { localStorage.setItem("kz-fundo-transp", String(fundoTransp)); } catch {} }
    aplicarFundo(v && v.img ? v.img : "");
    try { localStorage.setItem("kz-fundo", JSON.stringify(v && v.img ? { k, img: v.img } : null)); } catch {}
    let viuManual = true;
    try { viuManual = !!(await fb.D.get(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/manual4`))).val(); } catch {}
    if (chaveFundo() !== k) return;
    if (!v) abrirFundo(true, !viuManual); // ainda nunca respondeu: pergunta uma vez
    else if (!viuManual) abrirAvisoManual();
    avisoNatal(k);
    guiaAviso(k);
  } catch {}
}
// Aviso do manual da plataforma: aparece uma vez por conta (junto com a pergunta do fundo, ou sozinho)
const COL_AVISOS = "kaizen_avisos";
function marcarManualVisto() { const k = chaveFundo(); if (k && fb) fb.D.set(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/manual4`), new Date().toISOString()).catch(() => {}); }
function abrirAvisoManual() {
  const d = $("dlgFundo");
  d.classList.add("so-manual"); $("fundoMan").hidden = false; d.dataset.manual = "1"; d.dataset.pergunta = "";
  $("dlgFundoT").textContent = "Manual de utilização da plataforma";
  $("dlgFundoTxt").textContent = `Olá ${est.conta.split(" ")[0]}. Já está disponível o manual de utilização da plataforma, com os passos de cada secção e imagens. Vale a pena dar uma vista de olhos.`;
  $("fundoFechar").textContent = "Mais tarde"; $("fundoStatus").textContent = "";
  if (!d.open) d.showModal();
}
function abrirFundo(pergunta = false, comManual = false) {
  const d0 = $("dlgFundo"); d0.classList.remove("so-manual"); $("dlgFundoT").textContent = "Imagem de fundo";
  $("fundoMan").hidden = !comManual; d0.dataset.manual = comManual ? "1" : "";
  $("dlgFundoTxt").textContent = pergunta
    ? `Olá ${est.conta.split(" ")[0]}. Agora pode escolher uma fotografia para o fundo da aplicação. Fica só na sua conta e aparece em todos os aparelhos onde entrar. Pode mudar mais tarde no botão «Fundo».`
    : "Escolha uma fotografia para o fundo da aplicação. Fica só na sua conta e aparece em todos os aparelhos onde entrar.";
  $("fundoFechar").textContent = pergunta ? "Agora não" : "Fechar";
  $("fundoStatus").textContent = "";
  const d = $("dlgFundo"); if (!d.open) d.showModal();
  d.dataset.pergunta = pergunta ? "1" : "";
}
async function guardarFundo(v) {
  const k = chaveFundo(); if (!k || !fb) throw new Error("sem conta");
  await fb.D.set(fb.D.ref(fb.db, `${COL_FUNDOS}/${k}`), v);
  try { localStorage.setItem("kz-fundo", JSON.stringify(v.img ? { k, img: v.img } : null)); } catch {}
}
// Reduz a fotografia (lado maior 1600 px, JPEG) para caber bem na base de dados
function reduzirFundo(f, max = 1600, q = 0.72) {
  return new Promise((ok, falha) => {
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => {
      const r = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * r); c.height = Math.round(im.naturalHeight * r);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      let d = c.toDataURL("image/jpeg", q); if (d.length > 600000) d = c.toDataURL("image/jpeg", 0.5);
      ok(d);
    };
    im.onerror = () => { URL.revokeObjectURL(url); falha(new Error("img")); };
    im.src = url;
  });
}
$("btnFundo").addEventListener("click", () => abrirFundo(false));
let transpT = 0;
$("fundoTransp").addEventListener("input", (e) => {
  fundoTransp = +e.target.value; aplicarTransp();
  try { localStorage.setItem("kz-fundo-transp", String(fundoTransp)); } catch {}
  clearTimeout(transpT); transpT = setTimeout(() => { const k = chaveFundo(); if (k && fb) fb.D.update(fb.D.ref(fb.db, `${COL_FUNDOS}/${k}`), { transp: fundoTransp }).catch(() => {}); }, 600);
});
$("fundoEscolher").addEventListener("click", () => $("fundoFicheiro").click());
$("fundoFicheiro").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const st = $("fundoStatus"); st.className = "status"; st.textContent = "A preparar a fotografia…";
  try {
    const img = await reduzirFundo(f);
    await guardarFundo({ img, em: new Date().toISOString(), transp: fundoTransp });
    aplicarFundo(img); $("dlgFundo").dataset.pergunta = "";
    st.textContent = "Fundo guardado."; $("fundoFechar").textContent = "Fechar";
  } catch { st.textContent = "Não consegui usar esta imagem. Experimente outra (JPG ou PNG)."; st.className = "status err"; }
});
$("fundoRemover").addEventListener("click", async () => {
  try { await guardarFundo({ recusado: true, em: new Date().toISOString() }); aplicarFundo(""); $("fundoStatus").textContent = "Fundo removido."; $("fundoStatus").className = "status"; }
  catch { $("fundoStatus").textContent = "Não consegui remover. Tente outra vez."; $("fundoStatus").className = "status err"; }
});
// «Agora não» na primeira pergunta: não volta a perguntar
$("fundoManAbrir").addEventListener("click", () => { const d = $("dlgFundo"); if (d.dataset.manual === "1") { d.dataset.manual = ""; marcarManualVisto(); } if (d.classList.contains("so-manual")) d.close(); });
$("dlgFundo").addEventListener("close", () => { if ($("dlgFundo").dataset.manual === "1") { $("dlgFundo").dataset.manual = ""; marcarManualVisto(); } });
$("dlgFundo").addEventListener("close", () => { if ($("dlgFundo").dataset.pergunta === "1") { $("dlgFundo").dataset.pergunta = ""; guardarFundo({ recusado: true, em: new Date().toISOString() }).catch(() => {}); } });

/* ---------------- Fixados (por conta) ---------------- */
// Secções e ferramentas à escolha de cada pessoa, numa barra por baixo do menu, como o acesso rápido do Windows.
// Ficam em kaizen_avisos/<nome>/fixados e em cache local, para aparecerem logo ao abrir.
const PINO = '<svg class="fix-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/></svg>';
const FIX_KEY = "kz-fixados";
let fixados = [];
const fixAlvos = new Map(); // id → { nome, abrir, pino, icone }
const fixSlug = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function fixPino(id, nome) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "fix-p"; b.dataset.fix = id; b.innerHTML = PINO; b.dataset.nome = nome;
  b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); fixAlternar(id); });
  return b;
}
function fixPreparar() {
  for (const b of document.querySelectorAll("#mainNav .nav-b")) {
    const c = b.cloneNode(true); c.querySelectorAll(".badge").forEach((x) => x.remove());
    const id = `s-${b.dataset.v}`, nome = c.textContent.trim();
    fixAlvos.set(id, { nome, abrir: () => b.click(), icone: b.querySelector(".nav-i").outerHTML });
    b.title = "Clique com o botão direito para fixar ou desafixar";
    b.addEventListener("contextmenu", (e) => { e.preventDefault(); fixAlternar(id); });
  }
  for (const d of document.querySelectorAll("#vFerramentas .leg-sec, #vOficios .leg-sec")) {
    const s = d.querySelector("summary"), nome = s.textContent.trim(), v = d.closest(".view").id;
    const id = `f-${d.id || fixSlug(nome)}`, seccao = document.querySelector(`#mainNav .nav-b[data-v="${v}"]`);
    const pino = fixPino(id, nome); s.append(pino);
    fixAlvos.set(id, { nome, pino, abrir: () => {
      seccao.click(); d.open = true;
      requestAnimationFrame(() => { const y = d.getBoundingClientRect().top + scrollY - document.querySelector(".cabeca").offsetHeight - 12; window.scrollTo({ top: Math.max(0, y) }); s.focus({ preventScroll: true }); });
    } });
  }
}
function fixDesenhar() {
  const l = $("fixLista"), ids = fixados.filter((id) => fixAlvos.has(id));
  $("fixWrap").hidden = !est.user || !ids.length;
  l.innerHTML = "";
  for (const id of ids) {
    const a = fixAlvos.get(id), c = document.createElement("div");
    c.className = "fix-c"; c.setAttribute("role", "listitem"); c.draggable = true; c.dataset.fix = id;
    c.innerHTML = '<button type="button" class="fix-b"></button><button type="button" class="fix-x"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
    const [b, x] = c.children;
    b.innerHTML = a.icone || ""; b.append(a.nome); b.addEventListener("click", a.abrir);
    x.setAttribute("aria-label", `Desafixar ${a.nome}`); x.title = "Desafixar"; x.addEventListener("click", () => fixAlternar(id));
    c.addEventListener("dragstart", (e) => { c.classList.add("a-mover"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", id); });
    c.addEventListener("dragend", () => { c.classList.remove("a-mover"); fixados = [...l.children].map((n) => n.dataset.fix); fixGuardar(); });
    l.append(c);
  }
  for (const [id, a] of fixAlvos) if (a.pino) {
    const on = fixados.includes(id);
    a.pino.classList.toggle("on", on); a.pino.setAttribute("aria-pressed", on);
    a.pino.title = on ? "Desafixar" : "Fixar no topo"; a.pino.setAttribute("aria-label", `${on ? "Desafixar" : "Fixar"} ${a.nome}`);
  }
}
$("fixLista").addEventListener("dragover", (e) => {
  const m = document.querySelector(".fix-c.a-mover"); if (!m) return; e.preventDefault();
  const o = e.target.closest(".fix-c"); if (!o || o === m) return;
  const r = o.getBoundingClientRect(); o[e.clientX < r.left + r.width / 2 ? "before" : "after"](m);
});
function fixAlternar(id) {
  fixados = fixados.includes(id) ? fixados.filter((x) => x !== id) : [...fixados, id];
  fixDesenhar(); fixGuardar();
}
function fixGuardar() {
  const k = chaveFundo(); if (!k) return;
  try { localStorage.setItem(FIX_KEY, JSON.stringify({ k, ids: fixados })); } catch {}
  if (fb) fb.D.set(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/fixados`), JSON.stringify(fixados)).catch(() => {});
}
async function carregarFixados() {
  const k = chaveFundo(); fixados = [];
  try { const c = JSON.parse(localStorage.getItem(FIX_KEY) || "null"); if (c && c.k === k && Array.isArray(c.ids)) fixados = c.ids; } catch {}
  fixDesenhar();
  if (!k || !fb) return;
  try { const v = JSON.parse((await fb.D.get(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/fixados`))).val() || "null"); if (Array.isArray(v) && chaveFundo() === k) { fixados = v; fixDesenhar(); } } catch {}
}
fixPreparar();

/* ---------------- Organizar: ordem das secções (por conta) ---------------- */
// Cada pessoa escolhe a ordem do menu e das secções de cada página. Fica em kaizen_avisos/<nome>/ordem e em cache local.
const ORD_KEY = "kz-ordem";
const ORD_GRUPOS = []; // { id, nome, vista, itens: [{ id, nome, el, fix }], lugares }
let ordem = {};
const ordNome = (el) => { const c = el.cloneNode(true); c.querySelectorAll("span, button, svg").forEach((x) => x.remove()); return c.textContent.replace(/\s+/g, " ").trim(); };
function ordGrupo(id, nome, vista, itens) {
  // um marcador em cada lugar: assim só mudam de sítio estes blocos e o resto da página fica como está
  const lugares = itens.map((i) => { const m = document.createComment("lugar"); i.el.before(m); return m; });
  ORD_GRUPOS.push({ id, nome, vista, itens, lugares });
}
function ordPreparar() {
  const q = (s) => [...document.querySelectorAll(s)];
  const sec = (els) => els.map((el) => { const nome = ordNome(el.querySelector("summary")), id = el.id || fixSlug(nome); return { id, nome, el, fix: `f-${id}` }; });
  ordGrupo("menu", "Menu principal", "", q("#mainNav .nav-b").map((el) => ({ id: el.dataset.v, nome: ordNome(el), el, fix: `s-${el.dataset.v}` })));
  ordGrupo("diario", "Trabalho diário", "vDiario", sec(q("#vDiario details.urg-done, #vDiario details.urg-notif")));
  const [of1, of2] = q("#vOficios > .panel");
  ordGrupo("oficios", "Ofícios: ferramentas", "vOficios", sec([...of1.querySelectorAll(":scope > .leg-sec")]));
  ordGrupo("legislacao", "Ofícios: legislação de apoio", "vOficios", sec([...of2.querySelectorAll(":scope > .leg-sec")]));
  ordGrupo("painel", "Reuniões Kaizen: blocos", "vPainel", [["temas", "Assuntos para a próxima reunião", ".temas-panel"], ["graficos", "Gráficos", ".charts"], ["tarefas", "Tarefas e mapa de presenças", ".dash"]]
    .map(([id, nome, s]) => ({ id, nome, el: document.querySelector(`#vPainel > ${s}`) })));
  ordGrupo("graficos", "Reuniões Kaizen: gráficos", "vPainel", q("#vPainel > .charts > .panel").map((el) => { const nome = ordNome(el.querySelector("h2")); return { id: fixSlug(nome), nome, el }; }));
  ordGrupo("reuniao", "Reunião: separadores", "vReuniao", q("#vReuniao .tab").map((el) => ({ id: el.dataset.tab, nome: ordNome(el), el })));
  ordGrupo("ferramentas", "Ferramentas", "vFerramentas", sec(q("#vFerramentas .leg-sec")));
  $("orgGrupo").innerHTML = ORD_GRUPOS.map((g) => `<option value="${g.id}">${esc(g.nome)}</option>`).join("");
}
// Ordem guardada; o que for novo na app entra no lugar de origem
function ordItens(g) {
  const ids = Array.isArray(ordem[g.id]) ? ordem[g.id] : [], l = ids.map((id) => g.itens.find((i) => i.id === id)).filter(Boolean);
  g.itens.forEach((i, n) => { if (!l.includes(i)) l.splice(Math.min(n, l.length), 0, i); });
  return l;
}
function ordAplicar(g) {
  ordItens(g).forEach((i, n) => {
    const m = g.lugares[n]; if (m.nextSibling === i.el) return;
    // moveBefore não recarrega o que está dentro (a rádio continua a tocar)
    if (m.parentNode.moveBefore) m.parentNode.moveBefore(i.el, m.nextSibling); else m.after(i.el);
  });
}
function ordTudo() { ORD_GRUPOS.forEach(ordAplicar); navSetas(); }
function ordGuardar() {
  const k = chaveFundo(); if (!k) return;
  try { localStorage.setItem(ORD_KEY, JSON.stringify({ k, ordem })); } catch {}
  if (fb) fb.D.set(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/ordem`), JSON.stringify(ordem)).catch(() => {});
}
async function carregarOrdem() {
  const k = chaveFundo(); ordem = {};
  try { const c = JSON.parse(localStorage.getItem(ORD_KEY) || "null"); if (c && c.k === k && c.ordem) ordem = c.ordem; } catch {}
  ordTudo();
  if (!k || !fb) return;
  try { const v = JSON.parse((await fb.D.get(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/ordem`))).val() || "null"); if (v && typeof v === "object" && chaveFundo() === k) { ordem = v; ordTudo(); } } catch {}
}
const orgG = () => ORD_GRUPOS.find((g) => g.id === $("orgGrupo").value);
const SETA = (d) => `<svg class="fix-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${d < 0 ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"}"/></svg>`;
function orgDesenhar() {
  const g = orgG(), l = ordItens(g).filter((i) => !i.el.hidden);
  $("orgLista").innerHTML = l.map((i, n) => {
    const on = i.fix && fixados.includes(i.fix), pode = i.fix && fixAlvos.has(i.fix);
    return `<li data-id="${esc(i.id)}"><span class="org-pega" title="Arrastar" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg></span><span class="org-n">${esc(i.nome)}</span>`
      + (pode ? `<button type="button" class="fix-p${on ? " on" : ""}" data-a="pino" aria-pressed="${on}" title="${on ? "Desafixar" : "Fixar no topo"}" aria-label="${on ? "Desafixar" : "Fixar"} ${esc(i.nome)}">${PINO}</button>` : "")
      + `<button type="button" class="fix-p" data-a="-1" ${n ? "" : "disabled"} aria-label="Subir ${esc(i.nome)}">${SETA(-1)}</button><button type="button" class="fix-p" data-a="1" ${n < l.length - 1 ? "" : "disabled"} aria-label="Descer ${esc(i.nome)}">${SETA(1)}</button></li>`;
  }).join("");
  $("orgRepor").disabled = !ordem[g.id];
}
function orgLer() { // guarda a ordem que está na lista; os escondidos ficam a seguir ao que tinham antes
  const g = orgG(), vis = [...$("orgLista").children].map((x) => x.dataset.id), novo = [...vis];
  ordItens(g).forEach((i, n, t) => { if (!vis.includes(i.id)) novo.splice(n ? novo.indexOf(t[n - 1].id) + 1 : 0, 0, i.id); });
  ordem[g.id] = novo; ordAplicar(g); ordGuardar(); navSetas();
}
$("btnOrg").addEventListener("click", () => {
  const v = VISTAS.find((x) => !$(x).hidden), g = ORD_GRUPOS.find((x) => x.vista === v);
  $("orgGrupo").value = g ? g.id : "menu"; orgDesenhar(); $("dlgOrg").showModal();
});
$("orgGrupo").addEventListener("change", orgDesenhar);
$("orgRepor").addEventListener("click", () => { const g = orgG(); delete ordem[g.id]; ordAplicar(g); ordGuardar(); orgDesenhar(); navSetas(); $("orgAviso").textContent = "Ordem original reposta"; });
$("orgLista").addEventListener("click", (e) => {
  const b = e.target.closest("[data-a]"); if (!b) return;
  const li = b.closest("li"), id = li.dataset.id, a = b.dataset.a;
  if (a === "pino") fixAlternar(orgG().itens.find((i) => i.id === id).fix);
  else { if (a === "-1") li.previousElementSibling.before(li); else li.nextElementSibling.after(li); orgLer(); }
  orgDesenhar();
  const n = [...$("orgLista").children].find((x) => x.dataset.id === id), alvo = n.querySelector(`[data-a="${a}"]`);
  (alvo.disabled ? n.querySelector(`[data-a="${-a}"]`) : alvo).focus();
  if (a !== "pino") $("orgAviso").textContent = `${n.querySelector(".org-n").textContent}: posição ${[...$("orgLista").children].indexOf(n) + 1}`;
});
// arrastar com o rato ou com o dedo
$("orgLista").addEventListener("pointerdown", (e) => {
  const p = e.target.closest(".org-pega"); if (!p) return;
  e.preventDefault(); const li = p.closest("li"), l = $("orgLista"); li.classList.add("a-mover");
  const mover = (ev) => {
    const o = [...l.children].find((x) => { if (x === li) return false; const r = x.getBoundingClientRect(); return ev.clientY > r.top && ev.clientY < r.bottom; });
    if (o) { const r = o.getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) o.before(li); else o.after(li); }
    const c = l.getBoundingClientRect(); if (ev.clientY < c.top + 24) l.scrollTop -= 8; else if (ev.clientY > c.bottom - 24) l.scrollTop += 8;
  };
  const fim = () => { removeEventListener("pointermove", mover); removeEventListener("pointerup", fim); removeEventListener("pointercancel", fim); li.classList.remove("a-mover"); orgLer(); orgDesenhar(); };
  addEventListener("pointermove", mover); addEventListener("pointerup", fim); addEventListener("pointercancel", fim);
});
ordPreparar();

/* ---------------- Tutorial: fixar e organizar ---------------- */
// Aponta para cada botão, passo a passo. Aparece uma vez por conta e volta a ver-se em Organizar e no Manual.
// Só mostra: o exemplo da barra «Fixados» não é guardado e no fim tudo volta ao que a pessoa tinha.
const GUIA_KEY = "tutFixar1";
const guia = { i: 0, passos: [], vista: "", ativo: false };
const guiaToque = matchMedia("(hover: none)").matches;
function guiaPassos() {
  const sec = document.querySelector("#vFerramentas .leg-sec"), pino = sec.querySelector(".fix-p"), id = pino.dataset.fix;
  const ferr = () => { $("btnFerramentas").click(); };
  return [
    { t: "Novidade: a plataforma à sua maneira", x: "Já pode fixar o que mais usa e escolher a ordem do menu e das secções. Cada pessoa tem a sua, sem mudar nada às colegas. São 5 passos rápidos." },
    { antes: ferr, alvo: () => pino, t: "Fixar uma ferramenta", x: "Carregue no pino ao lado do nome. Nos Ofícios também há um pino em cada ferramenta e em cada tema da legislação." },
    { antes: () => { ferr(); if (!fixados.length) { fixados = [id]; fixDesenhar(); } }, alvo: () => $("fixWrap"), t: "A barra «Fixados»", x: guiaToque
      ? "O que fixar aparece aqui, por baixo do menu, sempre à mão. Toque no nome para abrir e no × para tirar."
      : "O que fixar aparece aqui, por baixo do menu, sempre à mão. Clique no nome para abrir, arraste para mudar a ordem e use o × para tirar." },
    { antes: ferr, alvo: () => $("btnOrg"), t: "Mudar a ordem", x: guiaToque
      ? "O botão «Organizar» abre a lista da página onde está. É também aí que fixa as secções do menu."
      : "O botão «Organizar» abre a lista da página onde está. Para fixar uma secção do menu, pode também clicar nela com o botão direito do rato." },
    { antes: () => { ferr(); $("orgGrupo").value = "ferramentas"; orgDesenhar(); if (!$("dlgOrg").open) $("dlgOrg").showModal(); }, alvo: () => $("orgLista"), t: "Arrastar ou usar as setas", x: "Arraste pelos pontos, à esquerda, ou use as setas para subir e descer. O pino também está aqui. Fica guardado logo." },
    { antes: () => { if (!$("dlgOrg").open) $("dlgOrg").showModal(); }, alvo: () => $("orgGrupo"), t: "Escolher o que organizar", x: "Aqui escolhe o menu principal ou as secções de outra página. Se se arrepender, «Repor ordem original» volta ao início. Pode rever este tutorial em «Organizar» ou no Manual." },
  ];
}
function guiaColocar() {
  if (!guia.ativo) return;
  const p = guia.passos[guia.i], el = p.alvo && p.alvo(), f = $("guiaFoco"), c = $("guiaCx"), W = innerWidth, H = innerHeight;
  c.style.left = c.style.top = "0px";
  const cw = c.offsetWidth, ch = c.offsetHeight;
  if (!el) { f.style.cssText = `left:${W / 2}px;top:${H / 2}px;width:0;height:0`; f.classList.add("sem"); c.style.left = `${(W - cw) / 2}px`; c.style.top = `${Math.max(12, (H - ch) / 2)}px`; return; }
  f.classList.remove("sem");
  const r = el.getBoundingClientRect(), m = 6, x = Math.max(4, r.left - m), y = Math.max(4, r.top - m), x2 = Math.min(W - 4, r.right + m), y2 = Math.min(H - 4, r.bottom + m);
  f.style.cssText = `left:${x}px;top:${y}px;width:${x2 - x}px;height:${y2 - y}px`;
  let top = y2 + 14, left = Math.min(Math.max(12, (x + x2) / 2 - cw / 2), W - cw - 12);
  if (top + ch > H - 12) top = y - ch - 14;            // não cabe por baixo: por cima
  if (top < 12) {                                       // nem por cima: ao lado ou no fundo do ecrã
    if (x2 + 14 + cw < W - 12) { left = x2 + 14; top = Math.max(12, Math.min(y, H - ch - 12)); }
    else if (x - 14 - cw > 12) { left = x - 14 - cw; top = Math.max(12, Math.min(y, H - ch - 12)); }
    else top = H - ch - 12;
  }
  c.style.left = `${left}px`; c.style.top = `${top}px`;
}
function guiaIr(i) {
  guia.i = i; const p = guia.passos[i], d = $("dlgGuia"), n = guia.passos.length;
  if (d.open) d.close();
  if ($("dlgOrg").open && i < 4) $("dlgOrg").close();
  if (p.antes) p.antes();
  $("guiaN").textContent = i ? `Passo ${i} de ${n - 1}` : ""; $("guiaN").hidden = !i;
  $("guiaT").textContent = p.t; $("guiaX").textContent = p.x;
  $("guiaAnt").hidden = !i; $("guiaSair").hidden = i === n - 1;
  $("guiaSair").textContent = i ? "Saltar" : "Agora não"; $("guiaSeg").textContent = i === 0 ? "Começar" : i === n - 1 ? "Concluir" : "Seguinte";
  const el = p.alvo && p.alvo();
  if (el && !el.closest("dialog, .cabeca")) { const y = el.getBoundingClientRect().top + scrollY - innerHeight / 3; window.scrollTo({ top: Math.max(0, y), behavior: "instant" }); }
  d.showModal(); guiaColocar(); $("guiaT").focus({ preventScroll: true });
  requestAnimationFrame(guiaColocar); setTimeout(guiaColocar, 350);
}
function guiaAbrir() {
  if (guia.ativo) return;
  if ($("dlgOrg").open) $("dlgOrg").close();
  guia.vista = VISTAS.find((v) => !$(v).hidden) || ""; guia.y = scrollY; guia.passos = guiaPassos(); guia.ativo = true;
  guiaIr(0);
}
function guiaFim() {
  if (!guia.ativo) return;
  const andou = guia.i > 0; guia.ativo = false;
  if ($("dlgGuia").open) $("dlgGuia").close();
  if ($("dlgOrg").open) $("dlgOrg").close();
  if (andou) {
    carregarFixados(); // tira o exemplo e repõe os da pessoa
    const b = document.querySelector(`#mainNav .nav-b[data-v="${guia.vista}"]`); if (b && guia.vista !== "vFerramentas") b.click();
    window.scrollTo({ top: guia.y, behavior: "instant" });
  }
  const k = chaveFundo(); if (k && fb) fb.D.set(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/${GUIA_KEY}`), new Date().toISOString()).catch(() => {});
}
$("guiaSeg").addEventListener("click", () => { if (guia.i < guia.passos.length - 1) guiaIr(guia.i + 1); else guiaFim(); });
$("guiaAnt").addEventListener("click", () => guiaIr(guia.i - 1));
$("guiaSair").addEventListener("click", guiaFim);
$("dlgGuia").addEventListener("cancel", (e) => { e.preventDefault(); guiaFim(); });
$("dlgGuia").addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" && guia.i < guia.passos.length - 1) { e.preventDefault(); guiaIr(guia.i + 1); }
  else if (e.key === "ArrowLeft" && guia.i) { e.preventDefault(); guiaIr(guia.i - 1); }
});
addEventListener("resize", guiaColocar);
$("orgGuia").addEventListener("click", guiaAbrir);
$("manGuia").addEventListener("click", guiaAbrir);
// Uma vez por conta, ao abrir a app, depois de fechados os outros avisos; nunca a meio de uma reunião ou de um registo
async function guiaAviso(k) {
  try { if ((await fb.D.get(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/${GUIA_KEY}`))).val()) return; } catch { return; }
  const ate = Date.now() + 3 * 60000;
  const t = setInterval(() => {
    if (chaveFundo() !== k || Date.now() > ate || guia.ativo) { clearInterval(t); return; }
    const v = VISTAS.find((x) => !$(x).hidden);
    if (document.querySelector("dialog[open]") || !document.querySelector(`#mainNav .nav-b[data-v="${v}"]`) || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    clearInterval(t); guiaAbrir();
  }, 2500);
}

/* ---------------- Painéis dos mapas (Empreitadas / Fornecimentos) ---------------- */
// Os dados só existem na base de dados: quem tem o Excel carrega uma cópia e o painel fica igual para todos.
const COL_MAPAS_DADOS = "kaizen_mapas_dados";
const NOME_PAINEL = { empreitadas: "Empreitadas", fornecimentos: "Fornecimentos e aquisição de bens e serviços" };
const tipoDoMapa = (m) => /empreitada/i.test(m.nome || "") ? "empreitadas" : /fornecimento|aquisi/i.test(m.nome || "") ? "fornecimentos" : "";
const mp = { tipo: "", ano: "", dados: {}, ouvidos: {} };
const eurC = (v) => { const a = Math.abs(v || 0); return a >= 1e6 ? `${(v / 1e6).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} M€` : a >= 1e3 ? `${Math.round(v / 1e3).toLocaleString("pt-PT")} mil €` : `${fmtEuros(v || 0)} €`; };
const eurT = (v) => `${fmtEuros(v || 0)} €`;
const corta = (t, n = 30) => { t = String(t || ""); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const COR_EST = { exec: "--s1", conc: "--s3", susp: "--s2", canc: "--s0", outro: "--muted", "": "--grid" };

function abrirPainelMapa(tipo) {
  if (mp.tipo !== tipo) { $("mpQ").value = ""; mp.div = ""; }
  mp.tipo = tipo; mp.ano = "";
  $("mpTitulo").textContent = "Painel · " + NOME_PAINEL[tipo];
  $("mpStatus").textContent = "";
  if (!mp.ouvidos[tipo] && fb) {
    mp.ouvidos[tipo] = true;
    $("mpMeta").textContent = "A carregar…";
    fb.D.onValue(fb.D.ref(fb.db, `${COL_MAPAS_DADOS}/${tipo}`), (snap) => { mp.dados[tipo] = snap.val(); if (mp.tipo === tipo && !$("vMapaPainel").hidden) desenharPainelMapa(); },
      () => { $("mpMeta").textContent = ""; $("mpStatus").textContent = "Não consegui ler os dados do mapa."; $("mpStatus").className = "status err"; });
  }
  mostrar("vMapaPainel");
  desenharPainelMapa();
}
$("btnVoltarMp").addEventListener("click", () => { desenharMapas(); mostrar("vMapas"); });
$("mpDiv").addEventListener("change", (e) => { mp.div = e.target.value; desenharPainelMapa(); });
$("mpAnos").addEventListener("click", (e) => { const b = e.target.closest("[data-mp-ano]"); if (b) { mp.ano = b.dataset.mpAno; desenharPainelMapa(); } });
$("mpCarregar").addEventListener("click", () => $("mpFicheiro").click());
let mpQT = 0;
$("mpQ").addEventListener("input", () => { clearTimeout(mpQT); mpQT = setTimeout(desenharPainelMapa, 250); });
$("mpRes").addEventListener("click", (e) => { if (e.target.closest("#mpQLimpar")) { $("mpQ").value = ""; desenharPainelMapa(); $("mpQ").focus(); } });
$("mpCorpo").addEventListener("click", (e) => { const b = e.target.closest("[data-mp-q]"); if (b) { $("mpQ").value = b.dataset.mpQ; desenharPainelMapa(); $("mpQ").scrollIntoView({ block: "start", behavior: "smooth" }); } });
$("mpFicheiro").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const st = $("mpStatus"); st.className = "status"; st.textContent = "A ler o Excel…";
  try {
    if (!window.JSZip) throw new Error("zip");
    const folhas = await folhasXlsx(await f.arrayBuffer());
    const t = tipoMapa(folhas);
    if (t !== mp.tipo) { st.textContent = t ? `Este ficheiro parece ser o mapa de ${NOME_PAINEL[t]}, não o de ${NOME_PAINEL[mp.tipo]}.` : "Não reconheci as colunas deste Excel. Confirme que é uma cópia do mapa."; st.className = "status err"; return; }
    const r = lerMapa(folhas, t);
    if (!r.linhas.length) { st.textContent = `Não encontrei folhas de ${ANO_INICIO} em diante com linhas preenchidas.`; st.className = "status err"; return; }
    const prox = {}; folhas.forEach((x) => { const c = proximaFatura(x); if (c) prox[x.nome.replace(/[.#$/\[\]]/g, "_")] = c; });
    // contratos de anos anteriores (2023…) ficam à parte: não entram nos painéis, só servem para encontrar o contrato de uma fatura
    const antigas = t === "fornecimentos" ? [...lerMapa(folhas, t, 2019).linhas.filter((x) => x.ano < ANO_INICIO), ...lerAntigas(folhas)] : [];
    const proprias = t === "fornecimentos" ? lerProprias(folhas) : [];
    // empreitadas: as obras de todas as folhas (anos anteriores e folhas sem ano) servem para as faturas de autos
    const outras = t === "empreitadas" ? lerMapa(folhas, t, 0, true).linhas.filter((x) => !(x.ano >= ANO_INICIO)) : [];
    const reg = { linhas: r.linhas, antigas, proprias, outras, folhas: r.folhas, todas: folhas.map((x) => x.nome), prox, ficheiro: f.name.slice(0, 120), carregadoPor: euNome() || quem(), carregadoEm: new Date().toISOString() };
    if (!fb) throw new Error("fb");
    await fb.D.set(fb.D.ref(fb.db, `${COL_MAPAS_DADOS}/${t}`), reg);
    mp.dados[t] = reg; mp.ano = "";
    st.textContent = `Carregadas ${r.linhas.length} linhas (${r.folhas.join(", ")})${outras.length ? ` e mais ${outras.length} obras de outras folhas, para as faturas de autos` : ""}.`;
    desenharPainelMapa();
  } catch { st.textContent = "Não consegui ler ou guardar o ficheiro. Confirme que é .xlsx e que tem internet."; st.className = "status err"; }
});

function graficoBarrasH(id, pares, { euros = false, rotulo = "" } = {}) {
  const base = baseOpcoes();
  desenharGrafico(id, {
    type: "bar",
    data: { labels: pares.map(([k]) => corta(k, 28)), datasets: [{ label: rotulo, data: pares.map(([, v]) => Math.round(v)), backgroundColor: cssVar("--s1"), borderRadius: 4, borderSkipped: "start", maxBarThickness: 22 }] },
    options: baseOpcoes({
      indexAxis: "y",
      plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { title: (it) => pares[it[0].dataIndex][0], label: (c) => euros ? eurT(c.raw) : `${c.raw}` } } },
      scales: { x: { ...base.scales.y, ticks: { ...base.scales.y.ticks, maxRotation: 0, maxTicksLimit: 6, callback: (v) => euros ? eurC(v) : v } }, y: { ...base.scales.x, ticks: { ...base.scales.x.ticks, autoSkip: false } } },
    }),
  });
}
function listaMapa(titulo, sub, cab, linhas, vazio, cls = "") {
  return `<div class="panel mp-lista ${cls}"><div class="panel-head"><h2>${esc(titulo)} <span class="muted">(${linhas.length})</span></h2>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</div>
    ${linhas.length ? `<div class="scroll"><table><thead><tr>${cab.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${linhas.map((l) => `<tr>${l.map((v, i) => `<td${i === 0 ? ' class="des"' : ""}>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="empty">${esc(vazio)}</p>`}</div>`;
}
const celDes = (x) => `${esc(x.des)}${x.edoc ? `<br><span class="muted small"><button type="button" class="lnk" data-mp-q="${esc(x.edoc)}" title="Ver a ficha">${esc(x.edoc)}</button>${x.div ? " · " + esc(x.div) : ""}</span>` : ""}`;
function fichaMapa(t, x) {
  const E = ESTADOS[t], d = (v) => v ? fmt(v) : "", e = (v) => v || v === 0 ? eurT(v) : "";
  const campos = t === "empreitadas" ? [
    ["Ano (folha)", x.ano], ["EDOC", x.edoc], ["N.º de obra", x.obra], ["Divisão", x.div], ["Gestor do contrato", x.gestor], ["Diretor de fiscalização", x.fisc],
    ["Adjudicatário", x.adj], ["Data da contratualização", d(x.dCont)], ["Valor s/ IVA", e(x.valor)], ["Valor c/ IVA", e(x.valorIva)], ["Prazo", x.prazo ? x.prazo + " dias" : ""],
    ["Consignação", d(x.cons)], ["Conclusão", d(x.concl)], ["Estado", x.estado || E[x.est]], ["Observações", x.obs],
    ["Auto de receção provisória", x.rp ? `${d(x.rp)}${x.eRp ? " · " + x.eRp : ""}` : x.eRp || ""],
    ...[1, 2, 3, 4, 5].map((k) => [`Liberação ${k}.º ano`, x.rp && x["a" + k] ? `${d(x["a" + k])} · ${x["e" + k] ? x["e" + k] : "EDOC por registar"}` : ""]),
    ["Auto de receção definitiva", x.rp && x.rd ? `${d(x.rd)}${x.eRd ? " · " + x.eRd : ""}` : ""],
  ] : [
    ["Ano (folha)", x.ano], ["Processo", x.nproc], ["EDOC", x.edoc], ["Divisão", x.div], ["Gestor do contrato", x.gestor], ["Adjudicatário", x.adj],
    ["Tipo de procedimento", x.proc], ["Data da contratualização", d(x.dCont)], ["Valor (acresce IVA)", e(x.valor)], ["Faturado", e(x.fat)],
    ["Por faturar", x.porFat || x.porFat === 0 ? `${eurT(x.porFat)}${x.valor ? ` (${Math.round(((x.fat || 0) / x.valor) * 100)}% faturado)` : ""}` : ""],
    ["Prazo", x.prazo ? x.prazo + " dias" : ""], ["Início", d(x.ini)], ["Conclusão", d(x.concl)], ["Estado", x.estado || E[x.est]], ["Ponto de situação", x.ponto],
  ];
  const atraso = x.est === "exec" && x.concl && x.concl < hoje();
  return `<div class="mp-ficha"><h3>${esc(x.des)}</h3>${atraso ? `<p class="tag-late">Prazo ultrapassado: a conclusão estava prevista para ${fmt(x.concl)}.</p>` : ""}
    <dl>${campos.filter(([, v]) => v !== "" && v !== undefined && v !== null).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(String(v))}</dd></div>`).join("")}</dl></div>`;
}
function desenharProcuraMapa() {
  const d = mp.dados[mp.tipo], q = $("mpQ").value, box = $("mpRes");
  if (!d || !Array.isArray(d.linhas) || q.trim().length < 2) { box.hidden = true; box.innerHTML = ""; return; }
  const r = procurar(d.linhas, q).filter((x) => !mp.div || x.div === mp.div);
  box.hidden = false;
  const ab = r.length <= 3;
  box.innerHTML = `<div class="panel-head"><h2>Resultados <span class="muted">(${r.length})</span></h2><button class="btn small ghost" type="button" id="mpQLimpar">Limpar</button></div>` +
    (r.length ? `<p class="muted small">Os indicadores, gráficos e listas abaixo mostram só estes ${r.length === 1 ? "dados" : r.length + " contratos"}. Use «Limpar» para voltar a ver tudo.</p>` : "") +
    (r.length ? (ab ? "" : '<div class="mp-fds">') + r.slice(0, 50).map((x) => ab ? fichaMapa(mp.tipo, x) : `<details class="mp-fd"><summary><strong>${esc(x.des)}</strong> <span class="muted small">· ${x.ano} · ${esc(ESTADOS[mp.tipo][x.est] || "Sem estado")}${x.valor ? " · " + eurT(x.valor) : ""}</span></summary>${fichaMapa(mp.tipo, x)}</details>`).join("") + (ab ? "" : "</div>") + (r.length > 50 ? `<p class="muted small">Na lista aparecem 50 de ${r.length} (os indicadores contam todos). Escreva mais para afinar a procura.</p>` : "")
      : `<p class="empty">Nada encontrado com «${esc(q.trim())}».</p>`);
}

function desenharPainelMapa() {
  const t = mp.tipo, d = mp.dados[t];
  const tem = d && Array.isArray(d.linhas) && d.linhas.length;
  $("mpVazio").hidden = !!tem || !mp.ouvidos[t] || d === undefined;
  $("mpCorpo").hidden = !tem;
  $("mpMeta").textContent = tem ? `Dados de «${d.ficheiro || "Excel"}», carregados em ${fmt(String(d.carregadoEm || "").slice(0, 10))}${d.carregadoPor ? " por " + d.carregadoPor : ""}. Folhas lidas: ${(d.folhas || []).join(", ")}.` : d === undefined && fb ? "A carregar…" : "";
  $("mpProcura").hidden = !tem;
  if (!tem) { $("mpAnos").innerHTML = ""; $("mpRes").hidden = true; $("mpPdf").hidden = true; return; }
  const q = $("mpQ").value.trim(), filtro = q.length >= 2;
  const divs = [...new Set(d.linhas.map((x) => x.div).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
  if (mp.div && !divs.includes(mp.div)) mp.div = "";
  $("mpDiv").innerHTML = `<option value="">Todas</option>` + divs.map((v) => `<option${v === mp.div ? " selected" : ""}>${esc(v)}</option>`).join("");
  let linhas = filtro ? procurar(d.linhas, q) : d.linhas;
  if (mp.div) linhas = linhas.filter((x) => x.div === mp.div);
  const i = indicadores(t, linhas, { ano: mp.ano });
  const anosTodos = [...new Set(d.linhas.map((x) => x.ano))].sort();
  mp.ultimo = { i, q: filtro ? q : "", d, div: mp.div };
  $("mpPdf").hidden = false;
  $("mpAnos").innerHTML = ["", ...anosTodos].map((a) => `<button type="button" class="ano" data-mp-ano="${a}" aria-pressed="${String(a) === String(mp.ano)}">${a || "Todos os anos"}</button>`).join("");
  const E = ESTADOS[t], n = (e) => (i.estados.find((x) => x[0] === e) || [0, 0])[1];
  const emp = t === "empreitadas";
  const tiles = emp ? [
    [i.total, "Obras" + (mp.ano ? " de " + mp.ano : ""), `${n("conc")} concluídas · ${n("canc")} canceladas`],
    [eurC(i.valor), "Valor contratado s/ IVA", "sem as canceladas", true],
    [i.exec.length, "Em execução", `${i.aTerminar.length} terminam nos próximos 60 dias`],
    [i.atrasados.length, "Prazo ultrapassado", "em execução com conclusão já passada", false, "late"],
    [i.liberacoes.filter((x) => x.atraso).length, "Liberações de caução", `vencidas sem EDOC · ${i.liberacoes.filter((x) => !x.atraso).length} nos próximos 60 dias`, false, "late"],
  ] : [
    [i.total, "Contratos" + (mp.ano ? " de " + mp.ano : ""), `${n("exec")} em execução · ${n("conc")} concluídos`],
    [eurC(i.valor), "Valor contratado", "acresce IVA · sem os cancelados", true],
    [eurC(i.faturado), "Faturado", i.valor ? `${Math.round((i.faturado / i.valor) * 100)}% do valor contratado` : "", true],
    [eurC(i.porFaturar), "Por faturar", `${i.concluidosPorFaturar.length} concluídos ainda com valor por faturar`, true],
    [i.atrasados.length, "Prazo ultrapassado", "em execução com conclusão já passada", false, "late"],
  ];
  $("mpTiles").className = "tiles t5";
  $("mpTiles").innerHTML = tiles.map(([v, l, sub, eur, cls]) => `<div class="tile${cls ? " " + cls : ""}"><span class="n${eur ? " eur" : ""}">${esc(String(v))}</span><span class="l">${esc(l)}</span>${sub ? `<span class="d">${esc(sub)}</span>` : ""}</div>`).join("");

  // 1. Por ano e estado (sempre todos os anos, para comparar)
  const ests = ["exec", "conc", "susp", "canc", ""].filter((e) => i.porAnoEstado.some((a) => a[e]));
  $("mpT1").textContent = (emp ? "Obras" : "Contratos") + " por ano e estado"; $("mpS1").textContent = filtro ? `só «${q}»` : "todas as folhas";
  $("mpLg1").innerHTML = ests.map((e) => `<span><i class="sw" style="background:var(${COR_EST[e]})"></i>${esc(E[e])}</span>`).join("");
  const b1 = baseOpcoes();
  desenharGrafico("mpCh1", { type: "bar",
    data: { labels: i.porAnoEstado.map((a) => String(a.ano)), datasets: ests.map((e) => ({ label: E[e], data: i.porAnoEstado.map((a) => a[e]), backgroundColor: cssVar(COR_EST[e]), borderColor: cssVar("--surface"), borderWidth: { top: 2 }, borderRadius: 4, borderSkipped: "start", maxBarThickness: 56 })) },
    options: baseOpcoes({ scales: { x: { ...b1.scales.x, stacked: true }, y: { ...b1.scales.y, stacked: true } } }) });
  $("mpCh1").setAttribute("aria-label", $("mpT1").textContent);
  $("mpTb1").innerHTML = tabelaHTML(["Ano", ...ests.map((e) => E[e]), "Total"], i.porAnoEstado.map((a) => [a.ano, ...ests.map((e) => a[e]), ests.reduce((s, e) => s + a[e], 0) + (a.outro || 0)]));

  const graf = (k, titulo, sub, pares, euros, cabV) => {
    $("mpT" + k).textContent = titulo; $("mpS" + k).textContent = sub; $("mpCh" + k).setAttribute("aria-label", titulo);
    graficoBarrasH("mpCh" + k, pares, { euros, rotulo: cabV });
    $("mpTb" + k).innerHTML = tabelaHTML(["", cabV], pares.map(([a, v]) => [a, euros ? eurT(v) : v]));
  };
  if (mp.div) {
    const m = new Map(); for (const x of linhas.filter((x) => (!mp.ano || String(x.ano) === String(mp.ano)) && x.est !== "canc")) { const k = x.gestor || "Sem indicação"; m.set(k, (m.get(k) || 0) + (x.valor || 0)); }
    graf(2, "Valor contratado por gestor do contrato", `${mp.div} · ${emp ? "s/ IVA" : "acresce IVA"}`, [...m].sort((a, b) => b[1] - a[1]).slice(0, 10), true, "Valor");
  } else graf(2, "Valor contratado por divisão", emp ? "s/ IVA" : "acresce IVA", i.valorDiv, true, "Valor");
  if (emp) {
    graf(3, "Obras em execução por gestor do contrato", mp.ano ? "" : "todos os anos", i.execGestor, false, "Obras");
    graf(4, "Maiores adjudicatários", "por valor contratado", i.topAdj, true, "Valor");
  } else {
    graf(3, "Valor por tipo de procedimento", "", i.valorProc, true, "Valor");
    graf(4, "Maiores adjudicatários", "por valor contratado", i.topAdj, true, "Valor");
  }

  const hj = hoje();
  const L = [];
  L.push(listaMapa("Prazo ultrapassado", "em execução, com a data de conclusão já passada", [emp ? "Obra" : "Contrato", "Gestor", "Conclusão", "Valor"],
    i.atrasados.map((x) => [celDes(x), esc(x.gestor || ""), `<span class="tag-late nw">${fmt(x.concl)}</span>`, `<span class="nw">${eurT(x.valor)}</span>`]), "Nenhum contrato em execução com o prazo ultrapassado."));
  L.push(listaMapa("Terminam nos próximos 60 dias", "", [emp ? "Obra" : "Contrato", "Gestor", "Conclusão", "Valor"],
    i.aTerminar.map((x) => [celDes(x), esc(x.gestor || ""), `<span class="nw">${fmt(x.concl)}</span>`, `<span class="nw">${eurT(x.valor)}</span>`]), "Nenhum termina nos próximos 60 dias."));
  if (emp) {
    L.push(listaMapa("Liberações de caução", "auto do ano já vencido ou nos próximos 60 dias, sem EDOC registado", ["Obra", "Liberação", "Data", "Adjudicatário"],
      i.liberacoes.map((x) => [celDes(x), esc(x.fase), `<span class="nw${x.quando < hj ? " tag-late" : ""}">${fmt(x.quando)}</span>`, esc(x.adj || "")]), "Sem liberações pendentes."));
    L.push(listaMapa("Concluídas sem auto de receção provisória", "a data do auto de RP não está preenchida", ["Obra", "Conclusão", "Adjudicatário"],
      i.semRp.map((x) => [celDes(x), `<span class="nw">${fmt(x.concl || "")}</span>`, esc(x.adj || "")]), "Todas as concluídas têm o auto de RP."));
  } else {
    L.push(listaMapa("Quanto falta faturar por processo", "todos os contratos não cancelados com valor por faturar, do maior para o menor", ["Contrato", "Estado", "Adjudicatário", "Valor", "Faturado", "Por faturar", "% faturado"],
      i.porFaturarLista.map((x) => [celDes(x), `<span class="nw">${esc(E[x.est] || "Sem estado")}</span>`, esc(corta(x.adj, 50)), `<span class="nw">${eurT(x.valor)}</span>`, `<span class="nw">${eurT(x.fat)}</span>`,
        `<span class="nw"><strong>${eurT(x.porFat)}</strong></span>`, x.valor ? `<span class="nw">${Math.round(((x.fat || 0) / x.valor) * 100)}%</span>` : ""]), "Não há valores por faturar.", "mp-larga"));
    L.push(listaMapa("Concluídos com valor por faturar", "", ["Contrato", "Adjudicatário", "Valor", "Por faturar"],
      i.concluidosPorFaturar.map((x) => [celDes(x), esc(corta(x.adj, 60)), `<span class="nw">${eurT(x.valor)}</span>`, `<span class="tag-late nw">${eurT(x.porFat)}</span>`]), "Todos os concluídos estão faturados."));
    L.push(listaMapa("Em execução por gestor do contrato", "", ["Gestor", "Contratos"], i.execGestor.map(([g, v]) => [esc(g), v]), "Nenhum contrato em execução."));
  }
  $("mpListas").innerHTML = L.join("");
  desenharProcuraMapa();
}

// Relatório em PDF (impressão do navegador → «Guardar como PDF»), com a marca de água do autor
function relatorioMapaHTML() {
  const { i, q, d, div } = mp.ultimo, t = mp.tipo, emp = t === "empreitadas", E = ESTADOS[t], hj = hoje(), MAX = 60;
  const n = (e) => (i.estados.find((x) => x[0] === e) || [0, 0])[1];
  const tab = (titulo, cab, linhas, nota = "") => `<h3 class="rel-h">${esc(titulo)} (${linhas.length})</h3>${nota ? `<p class="mpp-nota">${esc(nota)}</p>` : ""}` +
    (linhas.length ? `<table class="sh-table mpp-t"><thead><tr>${cab.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${linhas.slice(0, MAX).map((l) => `<tr>${l.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table>` +
      (linhas.length > MAX ? `<p class="mpp-nota">Mostram-se ${MAX} de ${linhas.length}. A lista completa está na app.</p>` : "") : `<p class="mpp-nota">Nenhum.</p>`);
  const nw = (v) => `<span class="nw">${v}</span>`;
  const des = (x) => `${esc(x.des)}${x.edoc ? `<br><small>${esc(x.edoc)}${x.div ? " · " + esc(x.div) : ""}</small>` : ""}`;
  const img = (id, titulo) => { const c = $(id); let u = ""; try { u = c.toDataURL("image/png"); } catch {} return u ? `<figure class="mpp-g"><figcaption>${esc(titulo)}</figcaption><img src="${u}" alt=""></figure>` : ""; };
  const kpis = emp ? [["Obras", i.total], ["Concluídas", n("conc")], ["Em execução", i.exec.length], ["Canceladas", n("canc")], ["Valor contratado s/ IVA", eurT(i.valor)], ["Prazo ultrapassado", i.atrasados.length], ["Liberações de caução vencidas sem EDOC", i.liberacoes.filter((x) => x.atraso).length]]
    : [["Contratos", i.total], ["Em execução", n("exec")], ["Concluídos", n("conc")], ["Valor contratado (acresce IVA)", eurT(i.valor)], ["Faturado", `${eurT(i.faturado)}${i.valor ? ` (${Math.round((i.faturado / i.valor) * 100)}%)` : ""}`], ["Por faturar", eurT(i.porFaturar)], ["Prazo ultrapassado", i.atrasados.length]];
  let h = `<div class="sh-head"><img src="icons/logo-matosinhos.png" alt="Câmara Municipal de Matosinhos"><div class="sh-title"><b>Relatório · ${esc(emp ? "Empreitadas" : "Fornecimentos e aquisições")}${div ? " · " + esc(div) : ""}</b><span>Subunidade Orgânica da Conservação — Secretaria</span></div><img src="icons/logo-kaizen.png" alt="Kaizen Institute"></div>
  <div class="sh-meta"><span>Ano: <b>${esc(mp.ano || "todos (" + i.anos.join(", ") + ")")}</b></span>${div ? `<span>Unidade: <b>${esc(div)}</b></span>` : ""}${q ? `<span>Filtro: <b>«${esc(q)}»</b></span>` : ""}<span>Dados: <b>${esc(d.ficheiro || "Excel")}</b>, de ${esc(fmt(String(d.carregadoEm || "").slice(0, 10)))}</span><span>Gerado a <b>${esc(fmt(hj))}</b></span></div>
  <table class="sh-table mpp-k"><tbody>${kpis.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v))}</td></tr>`).join("")}</tbody></table>
  <div class="mpp-gs">${[1, 2, 3, 4].map((k) => img("mpCh" + k, $("mpT" + k).textContent)).join("")}</div>`;
  h += tab("Prazo ultrapassado", [emp ? "Obra" : "Contrato", "Gestor", "Conclusão", "Valor"], i.atrasados.map((x) => [des(x), esc(x.gestor || ""), nw(fmt(x.concl)), nw(eurT(x.valor))]));
  h += tab("Terminam nos próximos 60 dias", [emp ? "Obra" : "Contrato", "Gestor", "Conclusão", "Valor"], i.aTerminar.map((x) => [des(x), esc(x.gestor || ""), nw(fmt(x.concl)), nw(eurT(x.valor))]));
  if (emp) {
    h += tab("Liberações de caução", ["Obra", "Liberação", "Data", "Adjudicatário"], i.liberacoes.map((x) => [des(x), esc(x.fase), nw(fmt(x.quando)) + (x.quando < hj ? " (vencida)" : ""), esc(x.adj || "")]), "Auto do ano já vencido ou nos próximos 60 dias, sem EDOC registado.");
    h += tab("Concluídas sem auto de receção provisória", ["Obra", "Conclusão", "Adjudicatário"], i.semRp.map((x) => [des(x), nw(fmt(x.concl || "")), esc(x.adj || "")]));
  } else {
    h += tab("Quanto falta faturar por processo", ["Contrato", "Estado", "Valor", "Faturado", "Por faturar"], i.porFaturarLista.map((x) => [des(x), esc(E[x.est] || "Sem estado"), nw(eurT(x.valor)), nw(eurT(x.fat)), nw(`<b>${eurT(x.porFat)}</b>`)]), "Do maior para o menor valor por faturar.");
    h += tab("Concluídos com valor por faturar", ["Contrato", "Adjudicatário", "Valor", "Por faturar"], i.concluidosPorFaturar.map((x) => [des(x), esc(corta(x.adj, 50)), nw(eurT(x.valor)), nw(eurT(x.porFat))]));
  }
  if (q) { const r = procurar(d.linhas, q); if (r.length && r.length <= 5) h += `<h3 class="rel-h">Ficha${r.length > 1 ? "s" : ""}</h3>` + r.map((x) => fichaMapa(t, x)).join(""); }
  return h;
}
$("mpPdf").addEventListener("click", () => {
  if (!mp.ultimo) return;
  $("mpPrint").innerHTML = `<div class="sheet rel mpp">${relatorioMapaHTML()}</div>`;
  document.body.classList.add("p-mapa");
  const t0 = document.title; document.title = `Relatório ${mp.tipo === "empreitadas" ? "Empreitadas" : "Fornecimentos"}${mp.div ? " " + mp.div : ""} ${hoje()}`;
  setTimeout(() => { window.print(); document.title = t0; }, 150);
});
window.addEventListener("afterprint", () => { document.body.classList.remove("p-mapa"); $("mpPrint").innerHTML = ""; });

/* ---------------- Reclamações (Power BI) ---------------- */
// O painel só é carregado quando se abre esta aba, para não pesar no arranque da app.
if (!POWERBI_URL) $("btnPowerBI").hidden = true;
$("pbiAbrir").href = POWERBI_URL || "#";
$("btnPowerBI").addEventListener("click", () => {
  const f = $("pbiFrame");
  if (!f.getAttribute("src")) f.src = POWERBI_URL;
  $("pbiStatus").hidden = navigator.onLine;
  mostrar("vPowerBI");
});
$("btnVoltarPbi").addEventListener("click", () => mostrar("vPainel"));
$("fPeriodo").addEventListener("change", desenharRelatorio);

function desenharRelatorio() {
  const rs = reunioesDoPeriodo(), ref = hoje();
  const todas = rs.flatMap((r) => r.tarefas.map((t) => ({ ...t, reuniao: r.data })));
  const ult = rs[0];
  const abertas = ult ? ult.tarefas.filter((t) => t.coluna !== "Concluído") : [];
  const comPres = rs.filter(marcada);
  const media = comPres.length ? Math.round((comPres.reduce((s, r) => s + contaPres(r), 0) / comPres.reduce((s, r) => s + tamEq(r), 0)) * 100) : null;
  const CAB = `<div class="sh-head"><img src="icons/logo-matosinhos.png" alt="Câmara Municipal de Matosinhos"><div class="sh-title"><b>Relatório Kaizen</b><span>Subunidade Orgânica da Conservação — Secretaria</span></div><img src="icons/logo-kaizen.png" alt="Kaizen Institute"></div>`;
  const kpi = (n, l) => `<div class="rk"><b>${n}</b><span>${l}</span></div>`;
  const ordRs = [...rs].reverse();
  $("folhaRel").innerHTML = CAB +
    `<div class="sh-meta"><span>Período: <b>${esc(nomePeriodo())}</b></span><span>Reuniões: <b>${rs.length}</b></span><span>Gerado a <b>${esc(fmt(ref))}</b></span></div>` +
    `<div class="rel-kpis">${kpi(rs.length, "Reuniões")}${kpi(media == null ? "–" : media + "%", "Presença média")}${kpi(todas.filter((t) => t.coluna === "Concluído").length, "Tarefas concluídas (registos)")}${kpi(abertas.length, "Por fechar na última reunião")}${kpi(abertas.filter((t) => emAtraso(t, ref)).length, "Em atraso")}</div>` +
    `<h3 class="rel-h">Reuniões</h3><table class="sh-table"><thead><tr><th>Data</th><th class="c">Semana</th><th class="c">Presentes</th>${COLS.map((c) => `<th class="c">${esc(c)}</th>`).join("")}</tr></thead><tbody>${
      rs.map((r) => `<tr><td>${esc(fmt(r.data))}</td><td class="c">${esc(r.semana ?? "")}</td><td class="c">${marcada(r) ? `${contaPres(r)}/${tamEq(r)}` : "—"}</td>${COLS.map((c, i) => `<td class="c">${r.tarefas.filter((t) => colIdx(t.coluna) === i).length}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="7">Sem reuniões neste período.</td></tr>`
    }</tbody></table>` +
    `<h3 class="rel-h">Tarefas por fechar${ult ? ` (reunião de ${esc(fmt(ult.data))})` : ""}</h3><table class="sh-table"><thead><tr><th>O que fazer</th><th>Responsável</th><th>Prazo</th><th>Estado</th></tr></thead><tbody>${
      abertas.map((t) => `<tr><td>${esc(t.tarefa)}</td><td>${esc(t.responsavel)}</td><td>${esc(fmt(t.prazo))}${emAtraso(t, ref) ? ' <span class="sh-tag late">atraso</span>' : ""}</td><td>${esc(t.coluna)}</td></tr>`).join("") || `<tr><td colspan="4">Nenhuma.</td></tr>`
    }</tbody></table>` +
    `<h3 class="rel-h">Presenças</h3><table class="sh-table rel-pres"><thead><tr><th>N.º</th><th>Nome</th>${ordRs.map((r) => `<th class="c">${esc(fmtCurto(r.data))}</th>`).join("")}<th class="c">Total</th></tr></thead><tbody>${
      equipaDoConjunto(rs).map((p) => `<tr><td>${esc(p.mec)}</td><td>${esc(p.nome)}${p.saiu ? " (saiu)" : ""}</td>${ordRs.map((r) => { const v = r.presencas[p.mec]; return `<td class="c">${esc(v || "")}</td>`; }).join("")}<td class="c"><b>${ordRs.filter((r) => r.presencas[p.mec] === "P").length}</b></td></tr>`).join("")
    }</tbody></table>`;
}
$("btnPdf").addEventListener("click", () => {
  document.body.classList.remove("p-a4", "p-a3", "p-pres"); document.body.classList.add("p-rel");
  setTimeout(() => window.print(), 50);
});
window.addEventListener("afterprint", () => document.body.classList.remove("p-rel"));

/* Excel: preenche o modelo-kaizen.xlsx (tabelas + painel com gráficos ligados) */
const xe = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const serial = (iso) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 864e5;
const letra = (i) => String.fromCharCode(65 + i);
function celula(ref, v, s) {
  const st = s ? ` s="${s}"` : "";
  if (v === null || v === undefined || v === "") return `<c r="${ref}"${st}/>`;
  if (typeof v === "object") return isoData(v.d) ? `<c r="${ref}"${st}><v>${serial(v.d)}</v></c>` : `<c r="${ref}"${st}/>`;
  if (typeof v === "number" && isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
  return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`;
}
function preencherFolha(xml, linhas) {
  // estilos de cada coluna tirados da linha de exemplo (linha 2) do modelo
  const ex = (xml.match(/<row r="2"[^>]*>([\s\S]*?)<\/row>/) || [])[1] || "";
  const estilos = {};
  ex.replace(/<c r="([A-Z]+)2"(?:[^>]*?s="(\d+)")?/g, (m, col, st) => { estilos[col] = st; return m; });
  const n = Math.max(1, linhas.length);
  const rows = (linhas.length ? linhas : [[]]).map((l, i) => `<row r="${i + 2}">${l.map((v, j) => celula(letra(j) + (i + 2), v, estilos[letra(j)])).join("")}</row>`).join("");
  return { xml: xml.replace(/<row r="2"[^>]*>[\s\S]*?<\/row>/, rows).replace(/<dimension ref="A1:([A-Z]+)\d+"\/>/, (m, c) => `<dimension ref="A1:${c}${n + 1}"/>`), n };
}
function porCelula(xml, ref, novo) {
  const r = ref.replace(/[A-Z]+/, "");
  const re = new RegExp(`<c r="${ref}"(?:[^>]*/>|[^>]*>[\\s\\S]*?</c>)`);
  if (re.test(xml)) return xml.replace(re, novo);
  return xml.replace(new RegExp(`(<row r="${r}"[^>]*>)`), `$1${novo}`);
}
async function exportarExcel() {
  const st = $("expStatus");
  if (!window.JSZip) { st.textContent = "Não consegui carregar o gerador de Excel. Verifique a internet."; st.className = "status err"; return; }
  st.className = "status"; st.textContent = "A preparar o Excel…";
  try {
    const zip = await JSZip.loadAsync(await (await fetch("modelo-kaizen.xlsx", { cache: "no-cache" })).arrayBuffer());
    const rs = [...reunioesDoPeriodo()].reverse(), ref = hoje();
    const ESTN = { P: "Presente", F: "Falta", J: "Justificada" };
    const folhas = {
      2: rs.map((r) => [{ d: r.data }, r.semana ?? "", marcada(r) ? contaPres(r) : "", tamEq(r), marcada(r) ? contaPres(r) / tamEq(r) : "", ...COLS.map((c, i) => r.tarefas.filter((t) => colIdx(t.coluna) === i).length), r.tarefas.filter((t) => emAtraso(t, ref)).length, r.notas || "", r.convidados || ""]),
      3: rs.flatMap((r) => r.tarefas.map((t) => [{ d: r.data }, t.tarefa, t.responsavel || "", { d: t.prazo }, t.coluna, emAtraso(t, ref) ? "Sim" : "Não"])),
      4: rs.flatMap((r) => equipaDe(r).filter((p) => r.presencas[p.mec]).map((p) => [{ d: r.data }, String(p.mec), p.nome, ESTN[r.presencas[p.mec]]]))
    };
    const tam = {};
    for (const [i, linhas] of Object.entries(folhas)) {
      const f = `xl/worksheets/sheet${i}.xml`;
      const { xml, n } = preencherFolha(await zip.file(f).async("string"), linhas);
      zip.file(f, xml); tam[i] = n;
      const tf = `xl/tables/table${i - 1}.xml`;
      let t = await zip.file(tf).async("string");
      t = t.replace(/ref="A1:([A-Z]+)\d+"/g, (m, c) => `ref="A1:${c}${n + 1}"`);
      zip.file(tf, t);
    }
    // Painel: responsáveis da última reunião e equipa
    const ult = rs[rs.length - 1];
    const resp = ult ? [...new Set(ult.tarefas.map((t) => (t.responsavel || "").trim()).filter(Boolean))].slice(0, 20) : [];
    const eq = equipaDoConjunto(rs).slice(0, 20);
    let pn = await zip.file("xl/worksheets/sheet1.xml").async("string");
    for (let k = 0; k < 20; k++) {
      pn = porCelula(pn, `A${20 + k}`, celula(`A${20 + k}`, resp[k] ?? ""));
      pn = porCelula(pn, `B${44 + k}`, celula(`B${44 + k}`, eq[k] ? String(eq[k].mec) : ""));
      pn = porCelula(pn, `A${44 + k}`, celula(`A${44 + k}`, eq[k] ? eq[k].nome : ""));
    }
    zip.file("xl/worksheets/sheet1.xml", pn);
    // Gráficos: acertar os intervalos ao número real de linhas
    const ajusta = async (f, de, para) => { let x = await zip.file(f).async("string"); x = x.split(de).join(para); zip.file(f, x); };
    await ajusta("xl/charts/chart2.xml", "$61<", `$${tam[2] + 1}<`);
    await ajusta("xl/charts/chart3.xml", "$61<", `$${tam[2] + 1}<`);
    await ajusta("xl/charts/chart4.xml", "$39<", `$${19 + Math.max(1, resp.length)}<`);
    await ajusta("xl/charts/chart5.xml", "$63<", `$${43 + Math.max(1, eq.length)}<`);
    const blob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `Kaizen_Secretaria_${$("fPeriodo").value}_${hoje()}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    st.textContent = "Excel descarregado. Abra a folha «Painel» para ver os gráficos.";
  } catch (e) { st.textContent = "Não consegui gerar o Excel. Tente outra vez."; st.className = "status err"; }
}
$("btnExcel").addEventListener("click", exportarExcel);

/* ---------------- Guardar ---------------- */
$("btnGuardar").addEventListener("click", async () => {
  lerLinhas();
  const st = $("saveStatus"), btn = $("btnGuardar");
  const data = $("fData").value;
  if (!data) { st.textContent = "Indique a data da reunião."; st.className = "status err"; return; }
  btn.disabled = true; st.className = "status"; st.textContent = "A guardar…";
  try {
    const { D, db } = fb;
    const ref = est.editId ? D.ref(db, COL_REUNIOES + "/" + est.editId) : D.push(D.ref(db, COL_REUNIOES));
    const ant = est.reunioes.find((r) => r.id === est.editId);
    const agora = new Date().toISOString();
    await D.set(ref, {
      data, semana: $("fSemana").value ? Number($("fSemana").value) : null,
      presencas: est.pres, equipa: est.eqForm, convidados: $("fConvidados").value.trim(),
      tarefas: est.linhas.filter((t) => t.tarefa).map(({ _k, ...t }) => t), notas: $("fNotas").value.trim(),
      temFoto: !!est.fotos.postits || !!(ant && ant.temFoto),
      fotos: Object.fromEntries(Object.keys(TIPOS_FOTO).map((k) => [k, !!est.fotos[k] || !!(ant && temFotoDe(ant, k))])),
      criadoPor: ant?.criadoPor || est.user.email || "", criadoEm: ant?.criadoEm || agora,
      atualizadoPor: est.user.email || "", atualizadoEm: agora
    });
    // assuntos marcados ficam ligados a esta reunião e saem da lista; os desmarcados voltam à lista
    const upd = {};
    for (const t of est.temas || []) {
      if (est.temasSel.has(t.id) && t.reuniao !== ref.key) { upd[`${t.id}/reuniao`] = ref.key; upd[`${t.id}/abordadoEm`] = data; }
      else if (!est.temasSel.has(t.id) && t.reuniao === ref.key) { upd[`${t.id}/reuniao`] = null; upd[`${t.id}/abordadoEm`] = null; }
    }
    if (Object.keys(upd).length) await D.update(D.ref(db, COL_TEMAS), upd);
    const novasFotos = Object.fromEntries(Object.entries(est.fotos).filter(([, v]) => v));
    if (Object.keys(novasFotos).length) await D.update(D.ref(db, COL_FOTOS + "/" + ref.key), novasFotos);
    abrirReuniao(ref.key, "postits");
  } catch (e) {
    st.className = "status err";
    st.textContent = String(e.code || e.message).includes("permission") ? "Sem permissão para guardar. Confirme as regras da base de dados." : "Não consegui guardar. Verifique a internet e tente outra vez.";
  } finally { btn.disabled = false; }
});

iniciarFirebase().catch(() => { mostrar("vConfig"); });

/* MESTRE em ecrã grande (fica lembrado neste computador) */
function mestreGrande(on) {
  $("mestre").classList.toggle("grande", on);
  $("btnMestreGrande").setAttribute("aria-pressed", String(on));
  $("btnMestreGrande").textContent = on ? "Ecrã pequeno" : "Ecrã grande";
  try { localStorage.setItem("kz-mestre-grande", on ? "1" : ""); } catch {}
  const m = $("chatMsgs"); m.scrollTop = m.scrollHeight;
}
$("btnMestreGrande").addEventListener("click", () => mestreGrande(!$("mestre").classList.contains("grande")));
try { if (localStorage.getItem("kz-mestre-grande")) mestreGrande(true); } catch {}

/* ---------------- Do Edoc ao ofício ---------------- */
let eoModeloUsado = "";
function desenharEoModelos(sel = "") {
  const grupos = [...new Set(MODELOS_OFICIO.map((m) => m.g))];
  $("eoModelo").innerHTML = `<option value="">Escolher automaticamente pelo relatório</option>` + grupos.map((g) => `<optgroup label="${esc(g)}">${MODELOS_OFICIO.map((m, i) => m.g !== g ? "" : `<option value="${i}"${String(i) === String(sel) ? " selected" : ""}>${esc(m.t)}</option>`).join("")}</optgroup>`).join("");
}
desenharEoModelos();
async function textoDeFicheiro(f) {
  if (f.size > 15 * 1024 * 1024) throw new Error("grande");
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
    const lib = await carregarPdfjs();
    const pdf = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    let t = "";
    for (let p = 1; p <= Math.min(pdf.numPages, 20); p++) { const pg = await pdf.getPage(p); const tc = await pg.getTextContent(); t += tc.items.map((i) => i.str).join(" ") + "\n\n"; }
    return t.replace(/[ \t]+/g, " ").trim();
  }
  if (/\.docx$/i.test(f.name)) {
    const z = await JSZip.loadAsync(await f.arrayBuffer());
    const x = await z.file("word/document.xml").async("string");
    return x.replace(/<w:tab\/>/g, "\t").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\n{3,}/g, "\n\n").trim();
  }
  return (await f.text()).trim();
}
const eoMsg = (id, t, err) => { $(id).textContent = t; $(id).className = "status" + (err ? " err" : ""); };
$("btnEoAnexar").addEventListener("click", () => $("eoFicheiro").click());
$("eoFicheiro").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  eoMsg("eoStatus", `A ler «${f.name}»…`);
  try {
    const t = await textoDeFicheiro(f);
    if (t.length < 80) { eoMsg("eoStatus", "Este PDF parece digitalizado (sem texto). Copie o texto do relatório no Edoc e cole-o aqui.", true); return; }
    $("eoRel").value = t.slice(0, 15000); $("eoAnexo").textContent = f.name; eoMsg("eoStatus", "");
  } catch (err) { eoMsg("eoStatus", err.message === "grande" ? "Ficheiro demasiado grande (máximo 15 MB)." : "Não consegui ler esse ficheiro.", true); }
});
function camposPorPreencher(t) { return [...new Set((t.match(/\[[^\]\n]{2,80}\]/g) || []).filter((c) => !/^\[\[/.test(c)))]; }
function desenharEoInfo() {
  const t = $("eoTexto").value, falta = camposPorPreencher(t);
  $("eoInfo").innerHTML = `<p><strong>Modelo:</strong> ${esc(eoModeloUsado)}</p>` + (falta.length
    ? `<p class="eo-falta"><strong>${falta.length} campo${falta.length > 1 ? "s" : ""} por preencher:</strong> ${falta.map((c) => `<span class="eo-c">${esc(c)}</span>`).join(" ")}</p>`
    : `<p class="eo-ok">Todos os campos preenchidos. Reveja o texto antes de enviar.</p>`);
}
$("eoTexto").addEventListener("input", () => desenharEoInfo());
$("btnEoPreencher").addEventListener("click", async () => {
  const rel = $("eoRel").value.trim(), b = $("btnEoPreencher");
  if (rel.length < 80) { eoMsg("eoStatus", "Cole primeiro o relatório detalhado do Edoc (ou anexe o PDF).", true); $("eoRel").focus(); return; }
  if (semChave()) { eoMsg("eoStatus", "O MESTRE ainda não está configurado (falta a chave do Groq).", true); return; }
  let m = $("eoModelo").value !== "" ? MODELOS_OFICIO[+$("eoModelo").value] : modelosRelevantes(rel, 1)[0];
  if (!m) { eoMsg("eoStatus", "Não consegui perceber o tipo de ofício pelo relatório. Escolha o modelo na lista.", true); $("eoModelo").focus(); return; }
  eoModeloUsado = m.t + ($("eoModelo").value === "" ? " (escolhido automaticamente)" : "");
  b.disabled = true; eoMsg("eoStatus", `A preencher «${m.t}»…`);
  const pedido = `Faz o ofício com o modelo «${m.t}» a partir deste relatório detalhado do Edoc.
Copia o modelo abaixo palavra a palavra e substitui apenas os campos entre [ ] pelos dados do relatório. O que o relatório não disser fica entre [ ]. Responde só com o ofício (as três linhas iniciais e o corpo) e, no fim, a linha «Nota:».

MODELO «${m.t}»:
${m.x}

RELATÓRIO DETALHADO DO EDOC:
${rel.slice(0, 12000)}`;
  try {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + GROQ_API_KEY },
      body: JSON.stringify({ model: await modeloTexto(), temperature: 0.05, messages: [{ role: "system", content: promptSistema(m.t + " " + rel.slice(0, 3000)) }, { role: "user", content: pedido }] }),
    });
    if (!r.ok) throw new Error("groq " + r.status);
    const j = await r.json();
    let t = expandirExtenso(expandirCaucao(limparPensar(j.choices?.[0]?.message?.content || "")));
    if (!t) throw new Error("vazio");
    $("eoTexto").value = t; $("eoRes").hidden = false; $("eoAssinar").innerHTML = ""; desenharEoInfo(); eoMsg("eoStatus", ""); eoMsg("eoStatus2", "");
    $("eoRes").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    eoMsg("eoStatus", String(e.message).includes("429") ? "Limite de pedidos do Groq atingido; aguarde um minuto." : "Não consegui contactar o MESTRE. Verifique a internet e tente outra vez.", true);
  }
  b.disabled = false;
});
$("btnEoCopiar").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("eoTexto").value); eoMsg("eoStatus2", "Texto copiado."); }
  catch { $("eoTexto").select(); eoMsg("eoStatus2", "Selecionei o texto: use Ctrl+C para copiar."); }
});
$("btnEoWord").addEventListener("click", async () => {
  try { await passarAWord($("eoTexto").value); eoMsg("eoStatus2", "Word descarregado: reveja os campos entre [ ]."); } catch { eoMsg("eoStatus2", "Não consegui gerar o Word.", true); }
});
$("btnEoAssinar").addEventListener("click", () => {
  const box = $("eoAssinar"); if (box.innerHTML) { box.innerHTML = ""; return; }
  box.innerHTML = formAssinar($("eoTexto").value); box.querySelector('[name="link"]').focus();
});
$("eoAssinar").addEventListener("click", (e) => { if (e.target.closest("[data-fechar-assinar]")) $("eoAssinar").innerHTML = ""; });
$("eoAssinar").addEventListener("submit", async (e) => {
  const f = e.target.closest("form.assinar"); if (!f) return; e.preventDefault();
  if (await submeterAssinar(f, $("eoStatus2"))) $("eoAssinar").innerHTML = "";
});
function abrirEdocOficio(titulo) {
  const i = MODELOS_OFICIO.findIndex((m) => m.t === titulo);
  desenharEoModelos(i >= 0 ? i : "");
  $("eoSec").open = true; mostrar("vOficios");
  setTimeout(() => { $("eoSec").scrollIntoView({ behavior: "smooth", block: "start" }); $("eoRel").focus({ preventScroll: true }); }, 50);
}

/* ---------------- Manual da Secretaria ---------------- */
est.manualBD = est.manualBD || [];
let manArea = "", manEditar = null;
function manualLista() {
  const bd = Object.fromEntries((est.manualBD || []).map((r) => [r.id, r]));
  const base = MANUAL_BASE.filter((m) => !(bd[m.id] && bd[m.id].apagado)).map((m) => (bd[m.id] && bd[m.id].titulo ? { ...m, ...bd[m.id], base: true, editado: true } : { ...m, base: true }));
  const novos = (est.manualBD || []).filter((r) => !r.id.startsWith("base-") && !r.apagado && r.titulo);
  return [...base, ...novos];
}
function manualPrompt(pedido) {
  const r = procedimentosRelevantes(manualLista(), pedido, 2);
  return r.map((m) => `«${m.titulo}» (${m.area})\nQuando: ${m.quando || "-"}\nPassos:\n${(m.passos || []).map((p, i) => `${i + 1}. ${p}`).join("\n")}${m.prazos ? "\nPrazos: " + m.prazos : ""}${m.legislacao ? "\nLegislação: " + m.legislacao : ""}${(m.modelos || []).length ? "\nModelos: " + m.modelos.join("; ") : ""}${m.notas ? "\nNotas: " + m.notas : ""}`).join("\n\n").slice(0, 3500);
}
const semAcento = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function desenharManual() {
  if (!$("manLista")) return;
  const todos = manualLista(), q = semAcento($("manQ").value.trim());
  const areas = [...new Set(todos.map((m) => m.area))];
  $("manAreas").innerHTML = [["", "Todos"], ...areas.map((a) => [a, a])].map(([v, t]) => `<button type="button" class="fchip${v === manArea ? " on" : ""}" data-area="${esc(v)}" aria-pressed="${v === manArea}">${esc(t)} <span class="muted">${v ? todos.filter((m) => m.area === v).length : todos.length}</span></button>`).join("");
  const lista = todos.filter((m) => (!manArea || m.area === manArea) && (!q || semAcento([m.titulo, m.quando, ...(m.passos || []), m.legislacao, ...(m.p || [])].join(" ")).includes(q)));
  $("manSub").textContent = `${todos.length} procedimentos`;
  $("manLista").innerHTML = lista.length ? lista.map((m) => `<details class="man-item" data-id="${esc(m.id)}">
    <summary><span class="man-t">${esc(m.titulo)}</span><span class="man-a">${esc(m.area)}</span></summary>
    <div class="man-corpo">
      ${m.quando ? `<p class="man-q">${esc(m.quando)}</p>` : ""}
      <h4>Passos</h4><ol class="man-passos">${(m.passos || []).map((p) => `<li>${esc(p)}</li>`).join("")}</ol>
      ${m.prazos ? `<h4>Prazos</h4><p>${esc(m.prazos)}</p>` : ""}
      ${m.legislacao ? `<h4>Legislação</h4><p>${esc(m.legislacao)}</p>` : ""}
      ${m.notas ? `<h4>Notas</h4><p>${esc(m.notas)}</p>` : ""}
      ${m.pdf ? `<h4>Apresentação</h4><div class="man-doc"><button type="button" class="btn small primary" data-man-pdf="${esc(m.id)}">Ver apresentação</button><span class="muted small">${esc(m.pdf.nome || "")}${m.pdf.paginas ? ` · ${m.pdf.paginas} diapositivos` : ""}</span></div><div class="man-embed" data-man-pv="${esc(m.id)}"></div>` : ""}
      ${docUrl(m.doc) ? `<h4>${m.pdf ? "Original" : "Apresentação / documento"}</h4><div class="man-doc"><a class="btn small primary" href="${esc(docUrl(m.doc))}" target="_blank" rel="noopener">Abrir${/sharepoint\.com|onedrive|1drv\.ms/i.test(m.doc) ? " no PowerPoint" : ""}</a>${embedUrl(m.doc) ? `<button type="button" class="btn small ghost" data-man-ver="${esc(m.id)}">Ver aqui</button>` : ""}<span class="muted small">Precisa de ter sessão iniciada com a conta da Câmara.</span></div><div class="man-embed" data-man-embed="${esc(m.id)}"></div>` : ""}
      ${(m.modelos || []).length ? `<h4>Modelos de ofício</h4><div class="man-mods">${m.modelos.map((t) => `<button type="button" class="ct-b" data-man-mod="${esc(t)}" title="Abrir em Do Edoc ao ofício">${esc(t)}</button>`).join("")}</div>` : ""}
      <div class="man-acoes">
        <span class="muted small">${m.editadoEm ? `Atualizado por ${esc(m.editadoPor || "?")} em ${esc(quando(m.editadoEm))}` : "Versão inicial do manual"}</span>
        <button type="button" class="ct-b" data-man-perg="${esc(m.id)}">Perguntar ao MESTRE</button>
        <button type="button" class="ct-b" data-man-edit="${esc(m.id)}">Editar</button>
        ${m.editado ? `<button type="button" class="ct-b" data-man-repor="${esc(m.id)}">Repor original</button>` : ""}
        ${!m.base ? `<button type="button" class="ct-b" data-man-rm="${esc(m.id)}">Apagar</button>` : ""}
      </div>
    </div></details>`).join("") : `<p class="muted">Nenhum procedimento encontrado.</p>`;
}
$("manQ").addEventListener("input", desenharManual);
$("manAreas").addEventListener("click", (e) => { const b = e.target.closest("[data-area]"); if (!b) return; manArea = b.dataset.area; desenharManual(); });
// Visualizador de apresentações (PDF guardado na base de dados): diapositivo a diapositivo, com ecrã inteiro
const pdfCache = {};
async function verApresentacao(m, b) {
  const box = m && $("manLista").querySelector(`[data-man-pv="${CSS.escape(m.id)}"]`); if (!box) return;
  if (box.innerHTML) { box.innerHTML = ""; b.textContent = "Ver apresentação"; return; }
  b.textContent = "A abrir…"; b.disabled = true;
  try {
    if (!pdfCache[m.pdf.chave]) {
      const s = await fb.D.get(fb.D.ref(fb.db, `${COL_DOCS}/${m.pdf.chave}/b64`));
      if (!s.exists()) throw new Error("sem ficheiro");
      const bin = atob(s.val()), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      pdfCache[m.pdf.chave] = await (await carregarPdfjs()).getDocument({ data: u8 }).promise;
    }
    const pdf = pdfCache[m.pdf.chave]; let pag = 1;
    box.innerHTML = `<div class="pv" tabindex="0" aria-label="Apresentação ${esc(m.titulo)}"><div class="pv-palco"><canvas></canvas></div>
      <div class="pv-barra"><button type="button" class="btn small ghost" data-pv="ant" aria-label="Diapositivo anterior">‹</button><span class="pv-n"></span><button type="button" class="btn small ghost" data-pv="seg" aria-label="Diapositivo seguinte">›</button><span class="pv-esp"></span><button type="button" class="btn small ghost" data-pv="ecra">Ecrã inteiro</button></div></div>`;
    const pv = box.querySelector(".pv"), cv = pv.querySelector("canvas");
    const desenhar = async () => {
      const p = await pdf.getPage(pag), w = pv.querySelector(".pv-palco").clientWidth || 800;
      const v1 = p.getViewport({ scale: 1 }), esc2 = Math.min(3, (w * (window.devicePixelRatio || 1)) / v1.width), vp = p.getViewport({ scale: esc2 });
      cv.width = vp.width; cv.height = vp.height; await p.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise;
      pv.querySelector(".pv-n").textContent = `${pag} / ${pdf.numPages}`;
    };
    const ir = (d) => { const n = Math.min(pdf.numPages, Math.max(1, pag + d)); if (n !== pag) { pag = n; desenhar(); } };
    pv.addEventListener("click", (e) => { const a = e.target.closest("[data-pv]"); if (!a) { if (e.target === cv) ir(1); return; }
      if (a.dataset.pv === "ant") ir(-1); else if (a.dataset.pv === "seg") ir(1); else if (document.fullscreenElement) document.exitFullscreen(); else pv.requestFullscreen?.().catch(() => {}); });
    pv.addEventListener("keydown", (e) => { if (["ArrowRight", "PageDown", " "].includes(e.key)) { e.preventDefault(); ir(1); } if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); ir(-1); } });
    pv.addEventListener("fullscreenchange", () => setTimeout(desenhar, 100));
    await desenhar(); pv.focus(); b.textContent = "Fechar apresentação";
  } catch { box.innerHTML = `<p class="status err">Não consegui abrir a apresentação. Verifique a internet.</p>`; b.textContent = "Ver apresentação"; }
  b.disabled = false;
}
// link de um documento (SharePoint/OneDrive da Câmara): só se aceita https; fica guardado na base de dados, não no código
const docUrl = (u) => { try { const x = new URL(String(u || "").trim()); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const embedUrl = (u) => { const h = docUrl(u); if (!/\.sharepoint\.com\//i.test(h)) return ""; const x = new URL(h); x.searchParams.set("action", "embedview"); return x.href; };
function abrirManForm(m) {
  manEditar = m ? m.id : null;
  $("manFormT").textContent = m ? "Editar procedimento" : "Novo procedimento";
  $("mfArea").innerHTML = AREAS_MANUAL.map((a) => `<option${m && m.area === a ? " selected" : ""}>${esc(a)}</option>`).join("");
  $("mfTitulo").value = m ? m.titulo : ""; $("mfQuando").value = m ? m.quando || "" : "";
  $("mfPassos").value = m ? (m.passos || []).join("\n") : ""; $("mfPrazos").value = m ? m.prazos || "" : "";
  $("mfLeg").value = m ? m.legislacao || "" : ""; $("mfNotas").value = m ? m.notas || "" : ""; $("mfDoc").value = m ? m.doc || "" : "";
  $("mfPdf").value = ""; $("mfPdfInfo").textContent = m && m.pdf ? `Atual: ${m.pdf.nome || "apresentação"}. Escolha outro ficheiro para substituir.` : "";
  const sel = new Set(m ? m.modelos || [] : []);
  $("mfMods").innerHTML = MODELOS_OFICIO.map((x) => `<label class="mf-chk"><input type="checkbox" value="${esc(x.t)}"${sel.has(x.t) ? " checked" : ""}> ${esc(x.t)}</label>`).join("");
  $("manForm").hidden = false; $("manForm").scrollIntoView({ behavior: "smooth", block: "start" }); $("mfTitulo").focus({ preventScroll: true });
}
$("btnManNovo").addEventListener("click", () => abrirManForm(null));
$("btnManCancelar").addEventListener("click", () => { $("manForm").hidden = true; manEditar = null; });
const manMsg = (t, err) => { $("manStatus").textContent = t; $("manStatus").className = "status" + (err ? " err" : ""); };
$("manForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const passos = $("mfPassos").value.split("\n").map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).slice(0, 30);
  if (!$("mfTitulo").value.trim() || !passos.length) { manMsg("Indique o título e pelo menos um passo.", true); return; }
  const atual = manEditar ? manualLista().find((m) => m.id === manEditar) : null;
  const dados = { titulo: $("mfTitulo").value.trim().slice(0, 120), area: $("mfArea").value, quando: $("mfQuando").value.trim().slice(0, 400), passos,
    prazos: $("mfPrazos").value.trim().slice(0, 800), legislacao: $("mfLeg").value.trim().slice(0, 800), notas: $("mfNotas").value.trim().slice(0, 2500), doc: docUrl($("mfDoc").value),
    modelos: [...$("mfMods").querySelectorAll("input:checked")].map((i) => i.value), p: atual ? atual.p || [] : [],
    editadoPor: euNome() || quem(), editadoEm: new Date().toISOString() };
  if (atual && atual.pdf) dados.pdf = atual.pdf;
  const fPdf = $("mfPdf").files[0];
  if (fPdf) {
    if (!/\.pdf$/i.test(fPdf.name) && fPdf.type !== "application/pdf") { manMsg("A apresentação tem de estar em PDF (no PowerPoint: Ficheiro → Exportar → PDF).", true); return; }
    if (fPdf.size > 6e6) { manMsg("O PDF tem mais de 6 MB. Exporte-o com qualidade «mínima» ou «para a Web».", true); return; }
    try {
      const buf = new Uint8Array(await fPdf.arrayBuffer());
      const paginas = (await (await carregarPdfjs()).getDocument({ data: buf.slice() }).promise).numPages;
      let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      const docId = manEditar || ("novo-" + Date.now());
      await fb.D.set(fb.D.ref(fb.db, `${COL_DOCS}/${docId.replace(/[.#$\[\]\/]/g, "_")}`), { b64: btoa(bin), nome: fPdf.name.slice(0, 120), por: dados.editadoPor, em: dados.editadoEm });
      dados.pdf = { chave: docId.replace(/[.#$\[\]\/]/g, "_"), nome: fPdf.name.slice(0, 120), paginas };
    } catch { manMsg("Não consegui ler ou guardar o PDF.", true); return; }
  }
  try {
    if (manEditar) await fb.D.set(fb.D.ref(fb.db, `${COL_MANUAL}/${manEditar}`), dados);
    else await fb.D.set(fb.D.push(fb.D.ref(fb.db, COL_MANUAL)), { ...dados, criadoPor: dados.editadoPor, criadoEm: dados.editadoEm });
    $("manForm").hidden = true; manEditar = null; manMsg("Procedimento guardado.");
  } catch { manMsg("Não consegui guardar. Verifique a internet.", true); }
});
$("manLista").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const lista = manualLista();
  if (b.dataset.manMod) return abrirEdocOficio(b.dataset.manMod);
  if (b.dataset.manEdit) return abrirManForm(lista.find((m) => m.id === b.dataset.manEdit));
  if (b.dataset.manPdf) return verApresentacao(lista.find((x) => x.id === b.dataset.manPdf), b);
  if (b.dataset.manVer) {
    const m = lista.find((x) => x.id === b.dataset.manVer), box = $("manLista").querySelector(`[data-man-embed="${CSS.escape(b.dataset.manVer)}"]`);
    if (!m || !box) return;
    if (box.innerHTML) { box.innerHTML = ""; b.textContent = "Ver aqui"; return; }
    box.innerHTML = `<iframe src="${esc(embedUrl(m.doc))}" title="${esc(m.titulo)}" allowfullscreen loading="lazy"></iframe><p class="muted small">Se aparecer um pedido de início de sessão ou ficar em branco, use «Abrir no PowerPoint».</p>`;
    b.textContent = "Fechar"; return;
  }
  if (b.dataset.manPerg) { const m = lista.find((x) => x.id === b.dataset.manPerg); abrirAssistente(); $("chatTxt").value = `Tenho um caso de «${m.titulo}». `; $("chatTxt").focus(); return; }
  const id = b.dataset.manRepor || b.dataset.manRm; if (!id) return;
  if (b.dataset.ok !== "1") { const t = b.textContent; b.dataset.ok = "1"; b.textContent = "Confirmar"; setTimeout(() => { b.dataset.ok = ""; b.textContent = t; }, 4000); return; }
  try { await fb.D.remove(fb.D.ref(fb.db, `${COL_MANUAL}/${id}`)); manMsg(b.dataset.manRepor ? "Reposta a versão original." : "Procedimento apagado."); } catch { manMsg("Não consegui guardar. Verifique a internet.", true); }
});
$("btnManual").addEventListener("click", () => { manMsg(""); desenharManual(); mostrar("vManual"); });
desenharManual();

// Neve de Natal: flocos a cair (afastam-se do rato e são soprados quando o rato passa depressa; um clique
// solta um punhado; no fundo a neve acumula e o rato tira-a como uma pá), montes de neve e luzes de Natal.
// Cada pessoa liga o «Modo Natal» no botão do topo (fica guardado neste computador); o botão só aparece de 25/11 a 6/1.
function epocaNeve(d = new Date()) { const m = d.getMonth() + 1, dia = d.getDate(); return (m === 11 && dia >= 25) || m === 12 || (m === 1 && dia <= 6); }
const NEVE_KEY = "kz-neve";
const NEVE_COL = 4, NEVE_MAX = 46; // colunas do monte do fundo (px) e altura máxima
const neve = { on: false, cv: null, cx: null, flocos: [], pousados: [], chao: new Float32Array(0), caixas: [], rato: { x: -999, y: -999, vx: 0, vy: 0, t: 0 }, raf: 0, ultimo: 0, medido: 0 };
function neveLigada() { try { return localStorage.getItem(NEVE_KEY) === "1"; } catch { return false; } }
function neveFloco(topo) {
  const w = innerWidth, r = 1 + Math.random() * 2.6;
  return { x: Math.random() * w, y: topo ? -10 - Math.random() * innerHeight * 0.3 : Math.random() * innerHeight, r,
    vy: 0.35 + r * 0.32 + Math.random() * 0.3, vx: 0, fase: Math.random() * 6.28, osc: 0.4 + Math.random() * 0.8, a: 0.55 + Math.random() * 0.4 };
}
// Neve em cima de cada caixa: uma fila de colunas (como o monte do fundo) que acompanha a caixa ao fazer scroll
const NEVE_CX_COL = 3, NEVE_CX_MAX = 17;
let neveMontes = new WeakMap();
function neveMonte(el, largura) {
  const n = Math.max(2, Math.ceil(largura / NEVE_CX_COL) + 1);
  let m = neveMontes.get(el);
  if (!m) { m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = 3 + Math.random() * 3; neveMontes.set(el, m); return m; }
  if (m.length !== n) { const novo = new Float32Array(n); for (let i = 0; i < n; i++) novo[i] = m[Math.min(m.length - 1, Math.round(i * m.length / n))]; neveMontes.set(el, novo); return novo; }
  return m;
}
const cabecaFundo = () => { const c = document.querySelector(".cabeca"); return c ? c.getBoundingClientRect().bottom : 0; };
function neveMedir() {
  neve.caixas = [...document.querySelectorAll("main .panel, .equipa-hoje")].filter((e) => e.offsetParent)
    .map((el) => { const r = el.getBoundingClientRect(); return { el, left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width }; })
    .filter((c) => c.top > cabecaFundo() + 6 && c.top < innerHeight + 40 && c.w > 60)
    .map((c) => Object.assign(c, { m: neveMonte(c.el, c.w) }));
}
function neveTamanho() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  neve.cv.width = innerWidth * dpr; neve.cv.height = innerHeight * dpr; neve.cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const alvo = neve.alvo = Math.round(Math.min(220, (innerWidth * innerHeight) / 9000));
  while (neve.flocos.length < alvo) neve.flocos.push(neveFloco(false));
  neve.flocos.length = alvo; neveMedir();
  const n = Math.ceil(innerWidth / NEVE_COL) + 1, velho = neve.chao; neve.chao = new Float32Array(n);
  for (let i = 0; i < n; i++) neve.chao[i] = velho[Math.min(velho.length - 1, Math.round(i * velho.length / n))] || 0;
}
function nevePasso(t) {
  neve.raf = requestAnimationFrame(nevePasso);
  const dt = Math.min(3, (t - (neve.ultimo || t)) / 16.7 || 1); neve.ultimo = t;
  if (t - neve.medido > 400) { neveMedir(); neve.medido = t; }
  const cx = neve.cx, w = innerWidth, h = innerHeight, R = neve.rato, claro = !temaEscuro();
  R.vx *= 0.9; R.vy *= 0.9;
  cx.clearRect(0, 0, w, h);
  cx.fillStyle = claro ? "#f4f8fd" : "#fff"; cx.shadowColor = claro ? "rgba(40,70,115,.85)" : "rgba(255,255,255,.35)"; cx.shadowBlur = claro ? 4 : 4;
  for (const f of neve.flocos) {
    f.fase += 0.012 * dt * f.osc;
    const dx = f.x - R.x, dy = f.y - R.y, d2 = dx * dx + dy * dy;
    if (d2 < 110 * 110 && !f.torrao) { // perto do rato: afasta-se e é levado pelo movimento
      const d = Math.sqrt(d2) || 1, k = (1 - d / 110);
      f.vx += (dx / d) * k * 0.9 * dt + R.vx * k * 0.08; f.vy += (dy / d) * k * 0.5 * dt + R.vy * k * 0.05;
    }
    if (f.torrao) { f.vy += 0.2 * dt; f.vx *= 0.995; } else { f.vx *= 0.96; f.vy += ((0.35 + f.r * 0.32) - f.vy) * 0.03 * dt; }
    f.x += (f.vx + Math.sin(f.fase) * 0.45 * f.osc) * dt; f.y += f.vy * dt;
    // pousa em cima de uma caixa e junta-se ao monte dessa caixa
    if (f.vy > 0) for (const c of neve.caixas) {
      if (f.x <= c.left || f.x >= c.right) continue;
      const i = Math.round((f.x - c.left) / NEVE_CX_COL), m = c.m, sup = c.top - m[i];
      if (f.y >= sup && f.y - f.vy * dt < sup + 2) {
        const add = f.vol || f.r * 0.5;
        if (m[i] < NEVE_CX_MAX) { m[i] += add; if (i > 0) m[i - 1] += add * 0.35; if (i < m.length - 1) m[i + 1] += add * 0.35; }
        f.extra ? (f.morto = true) : Object.assign(f, neveFloco(true), { y: -10 });
        break;
      }
    }
    const col = Math.max(0, Math.min(neve.chao.length - 1, Math.round(f.x / NEVE_COL)));
    if (f.vy > 0 && f.y >= h - neve.chao[col]) { // chega ao monte do fundo
      const add = f.vol || f.r * 0.55;
      if (neve.chao[col] < NEVE_MAX) { neve.chao[col] += add; if (col > 0) neve.chao[col - 1] += add * 0.4; if (col < neve.chao.length - 1) neve.chao[col + 1] += add * 0.4; }
      f.extra ? (f.morto = true) : Object.assign(f, neveFloco(true), { y: -10 });
    }
    if (f.y > h + 10 || f.x < -30 || f.x > w + 30) f.extra ? (f.morto = true) : Object.assign(f, neveFloco(true), { y: -10 });
    cx.globalAlpha = f.a; cx.beginPath(); cx.arc(f.x, f.y, f.r, 0, 6.283); cx.fill();
  }
  // montes das caixas: escorregam, caem pelas pontas, derretem devagar e o rato arrasta-os
  const velR = Math.hypot(R.vx, R.vy);
  for (const c of neve.caixas) {
    const m = c.m, n = m.length;
    for (let i = 1; i < n; i++) { const d = m[i] - m[i - 1]; if (Math.abs(d) > 2.6) { const q = (d - Math.sign(d) * 2.6) * 0.3; m[i] -= q; m[i - 1] += q; } }
    for (const i of [0, n - 1]) if (m[i] > 2.5) { // cai pela ponta da caixa
      const sobra = m[i] - 2.5; m[i] = 2.5;
      if (Math.random() < sobra * 0.8 && neve.flocos.length < 460) { const f = neveFloco(false); Object.assign(f, { extra: true, x: c.left + (i ? c.w + 2 : -2), y: c.top - 2, r: 1 + Math.random() * 1.6, vx: (i ? 1 : -1) * (0.4 + Math.random()), vy: 0.6 }); neve.flocos.push(f); }
    }
    for (let i = 0; i < n; i++) m[i] = Math.max(0, m[i] - 0.0006 * dt);
    neveEmpurrar(c.m, NEVE_CX_COL, c.left, c.top + 1, c.el, dt, true);
    // desenho: um monte com contorno suave e sombra por baixo
    cx.globalAlpha = 1; cx.beginPath(); cx.moveTo(c.left, c.top + 1);
    for (let i = 0; i < n; i++) cx.lineTo(Math.min(c.right, c.left + i * NEVE_CX_COL), c.top + 1 - m[i]);
    cx.lineTo(c.right, c.top + 1); cx.closePath();
    cx.shadowColor = claro ? "rgba(40,70,115,.35)" : "rgba(0,0,0,.45)"; cx.shadowBlur = 5; cx.shadowOffsetY = 1;
    cx.fillStyle = claro ? "#fbfdff" : "#eef3f8"; cx.fill(); cx.shadowOffsetY = 0;
  }
  // monte do fundo: escorrega para os lados, derrete muito devagar e a pá (o rato) tira neve e atira-a
  const ch = neve.chao, n = ch.length;
  for (let i = 1; i < n; i++) { const d = ch[i] - ch[i - 1]; if (Math.abs(d) > 3.6) { const m = (d - Math.sign(d) * 3.6) * 0.3; ch[i] -= m; ch[i - 1] += m; } }
  for (let i = 0; i < n; i++) ch[i] = Math.max(0, ch[i] - 0.0008 * dt);
  neveEmpurrar(ch, NEVE_COL, 0, h, neve, dt, false);
  if (neve.flocos.some((f) => f.morto)) neve.flocos = neve.flocos.filter((f) => !f.morto);
  cx.globalAlpha = 1; cx.beginPath(); cx.moveTo(0, h);
  for (let i = 0; i < n; i++) cx.lineTo(i * NEVE_COL, h - ch[i]);
  cx.lineTo(w, h); cx.closePath();
  cx.shadowColor = claro ? "rgba(70,100,140,.45)" : "rgba(0,0,0,.5)"; cx.shadowBlur = 8; cx.fillStyle = claro ? "#fbfdff" : "#eef3f8"; cx.fill();
  cx.shadowColor = claro ? "rgba(40,70,115,.85)" : "rgba(255,255,255,.35)"; cx.shadowBlur = 4; cx.fillStyle = claro ? "#f4f8fd" : "#fff";
  cx.globalAlpha = 1;
}
function neveAplicar() {
  const quer = epocaNeve() && neveLigada() && est.user;
  $("btnNeve").setAttribute("aria-pressed", String(!!quer)); $("btnNeve").textContent = quer ? "Modo Natal: ligado" : "Modo Natal";
  $("btnNeve").title = quer ? "Desligar a neve e as luzes" : "Ligar a neve e as luzes de Natal";
  document.body.classList.toggle("com-neve", !!quer); luzesAplicar(!!quer); fundoNoEcra();
  if (quer && !neve.on) {
    neve.on = true;
    neve.cv = document.createElement("canvas"); neve.cv.className = "neve-cv"; neve.cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(neve.cv); neve.cx = neve.cv.getContext("2d"); neve.flocos = []; neve.pousados = [];
    neveTamanho();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) neve.raf = requestAnimationFrame(nevePasso);
  } else if (!quer && neve.on) {
    neve.on = false; cancelAnimationFrame(neve.raf); neve.cv.remove(); neve.cv = null; document.documentElement.classList.remove("neve-pa");
  }
}
addEventListener("resize", () => { if (neve.on) neveTamanho(); });
addEventListener("scroll", () => { if (neve.on) neveMedir(); }, { passive: true });
addEventListener("pointermove", (e) => {
  const R = neve.rato, t = performance.now(), dt = Math.max(8, t - R.t);
  if (R.t && t - R.t < 100) { R.vx = R.vx * 0.5 + ((e.clientX - R.x) / dt) * 16 * 0.5; R.vy = R.vy * 0.5 + ((e.clientY - R.y) / dt) * 16 * 0.5; }
  R.x = e.clientX; R.y = e.clientY; R.t = t;
  if (neve.on) nevePa(e.clientX, e.clientY);
}, { passive: true });
// Cursor em forma de pá quando está por cima da neve acumulada (no fundo do ecrã ou em cima de uma caixa)
// Pá: raspa a neve que está debaixo da lâmina e junta-a à frente, num monte que avança com ela;
// um gesto rápido atira essa neve em torrões, que voam em arco e se juntam ao monte onde caem.
const nevePas = new WeakMap(); // carga de neve na pá, por monte
function neveLancar(x, y, dir, quanto, vel) {
  const n = Math.min(14, Math.max(1, Math.ceil(quanto / 2.2)));
  for (let k = 0; k < n && neve.flocos.length < 480; k++) {
    const f = neveFloco(false), r = 1.8 + Math.random() * 2;
    Object.assign(f, { extra: true, torrao: true, vol: quanto / n, r, a: 0.95, x: x + dir * Math.random() * 8, y: y - Math.random() * 6,
      vx: dir * (1.5 + Math.random() * 2 + Math.min(9, vel * 0.45)), vy: -(2.5 + Math.random() * 2.5) - Math.min(4, vel * 0.18) });
    neve.flocos.push(f);
  }
}
function neveEmpurrar(m, colW, x0, y0, dono, dt, caixa) {
  const R = neve.rato, n = m.length;
  let st = nevePas.get(dono); if (!st) { st = { carga: 0 }; nevePas.set(dono, st); }
  const c0 = Math.round((R.x - x0) / colW), cc = Math.max(0, Math.min(n - 1, c0));
  const sup = y0 - m[cc], dentro = c0 >= -2 && c0 <= n + 1 && R.y >= sup - 10 && R.y <= y0 + (caixa ? 8 : 40);
  const sp = Math.abs(R.vx), dir = Math.sign(R.vx) || 1;
  if (!dentro) { if (st.carga > 0.6) neveLancar(R.x, sup, dir, st.carga, sp); st.carga = 0; return; }
  if (sp < 0.4) return;
  const meia = Math.max(2, Math.round(8 / colW));
  for (let i = c0 - meia; i <= c0 + meia; i++) { // raspa debaixo da lâmina
    if (i < 0 || i >= n) continue;
    const t = Math.max(0, m[i] - 0.4) * Math.min(1, 0.4 * dt * (0.6 + sp * 0.1));
    m[i] -= t; st.carga += t;
  }
  // a neve juntada fica à frente da pá, num monte arredondado que cresce enquanto se arrasta;
  // acima de certa altura rola por cima e cai mais à frente
  const pesos = [0.2, 0.19, 0.17, 0.14, 0.11, 0.08, 0.06, 0.05], larg = Math.max(1, Math.round(3 / colW));
  const teto = caixa ? NEVE_CX_MAX + 9 : NEVE_MAX + 16;
  let pos = 0, sobra = 0;
  const tot = st.carga * 0.6;
  for (let k = 0; k < pesos.length; k++) for (let w = 0; w < larg; w++) {
    const j = c0 + dir * (meia + 1 + k * larg + w); let q = tot * pesos[k] / larg + (k === pesos.length - 1 && w === larg - 1 ? sobra : 0); sobra = 0;
    pos += q;
    if (j >= 0 && j < n) {
      const cabe = Math.max(0, teto - m[j]);
      if (q > cabe) { sobra = q - cabe; q = cabe; }
      m[j] += q;
    } else if (caixa && Math.random() < q * 0.6 && neve.flocos.length < 480) { // cai pela ponta da caixa
      const f = neveFloco(false); Object.assign(f, { extra: true, torrao: true, vol: q * 1.5, r: 1.5 + Math.random() * 1.5, x: x0 + (j < 0 ? -3 : n * colW + 3), y: y0 - 2, vx: dir * (0.6 + sp * 0.15), vy: -0.5 });
      neve.flocos.push(f);
    }
  }
  if (sobra > 0.3 && neve.flocos.length < 480) { // rola por cima do monte e cai à frente
    const jf = Math.max(0, Math.min(n - 1, c0 + dir * (meia + pesos.length * larg)));
    const f = neveFloco(false); Object.assign(f, { extra: true, torrao: true, vol: sobra, r: 1.6 + Math.random() * 1.4, x: x0 + jf * colW, y: y0 - m[jf] - 2, vx: dir * (0.8 + Math.random()), vy: -0.6 });
    neve.flocos.push(f);
  }
  st.carga = Math.max(0, st.carga - pos);
  // gesto rápido: atira a neve da frente da pá
  if (sp > 9) {
    let lanc = st.carga;
    for (let k = 1; k <= meia * 3; k++) { const j = c0 + dir * k; if (j < 0 || j >= n) break; const q = m[j] * 0.75; m[j] -= q; lanc += q; }
    if (lanc > 0.6) neveLancar(R.x + dir * meia * colW, y0 - m[cc], dir, lanc, sp);
    st.carga = 0;
  } else if (Math.random() < sp * 0.04 && neve.flocos.length < 480) { // um pouco de pó de neve a saltar
    const f = neveFloco(false); Object.assign(f, { extra: true, x: R.x + dir * meia * colW, y: sup, r: 0.8 + Math.random(), vx: dir * (0.5 + Math.random() * 1.5), vy: -(0.8 + Math.random() * 1.2) });
    neve.flocos.push(f);
  }
}
function nevePa(x, y) {
  let em = false;
  const ch = neve.chao, i = Math.round(x / NEVE_COL);
  if (ch.length && i >= 0 && i < ch.length && ch[i] > 1.5 && y >= innerHeight - ch[i] - 6) em = true;
  if (!em) for (const c of neve.caixas) {
    if (x < c.left || x > c.right) continue;
    const j = Math.round((x - c.left) / NEVE_CX_COL), h = c.m[j] || 0;
    if (h > 1 && y >= c.top - h - 6 && y <= c.top + 3) { em = true; break; }
  }
  document.documentElement.classList.toggle("neve-pa", em);
}
document.addEventListener("pointerleave", () => { neve.rato.x = neve.rato.y = -999; });
addEventListener("pointerdown", (e) => { // um clique solta um punhado de neve
  if (!neve.on || e.target.closest("input,select,textarea")) return;
  for (let i = 0; i < 14; i++) { const f = neveFloco(false), a = Math.random() * 6.283, v = 1 + Math.random() * 2.5;
    Object.assign(f, { extra: true, x: e.clientX, y: e.clientY, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1 }); neve.flocos.push(f); }
}, { passive: true });
$("btnNeve").addEventListener("click", () => { try { localStorage.setItem(NEVE_KEY, neveLigada() ? "0" : "1"); } catch {} neveAplicar(); });

// Luzes de Natal: um fio de lâmpadas a piscar por baixo do cabeçalho e outro pendurado em cada caixa
const LUZ_CORES = ["#e53935", "#fbc02d", "#43a047", "#1e88e5", "#ec407a", "#ff8f00"];
function luzesFio(largura, vao = 150, queda = 16, desvio = 0) {
  const n = Math.max(1, Math.round(largura / vao)), passo = largura / n;
  let d = "M0 2", lamp = "", k = desvio;
  for (let i = 0; i < n; i++) {
    const x0 = i * passo, x1 = x0 + passo;
    d += ` Q${(x0 + x1) / 2} ${2 + queda * 2} ${x1} 2`;
    const porVao = Math.max(3, Math.round(passo / 34));
    for (let j = 1; j < porVao; j++) {
      const t = j / porVao, x = x0 + passo * t, y = 2 + queda * 2 * 2 * t * (1 - t) * 1; // ponto na curva
      const cor = LUZ_CORES[k++ % LUZ_CORES.length], ang = (t - 0.5) * 50, atraso = ((k * 0.37) % 2.4).toFixed(2);
      lamp += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(0)})"><rect x="-2.6" y="0" width="5.2" height="4" rx="1" fill="#3d4a3d"/>`
        + `<ellipse class="luz" style="--c:${cor};animation-delay:-${atraso}s" cx="0" cy="10" rx="4.6" ry="7" fill="${cor}"/></g>`;
    }
  }
  return `<svg width="${largura}" height="${queda * 2 + 22}" viewBox="0 0 ${largura} ${queda * 2 + 22}" aria-hidden="true"><path d="${d}" fill="none" stroke="#2f3b2f" stroke-width="1.6"/>${lamp}</svg>`;
}
let luzesLig = false, luzesLargs = new WeakMap();
function luzesDesenhar() {
  if (!luzesLig) return;
  const cab = document.querySelector(".cabeca");
  if (cab) {
    let f = cab.querySelector(":scope > .luzes-cab");
    if (!f) { f = document.createElement("div"); f.className = "luzes luzes-cab"; cab.appendChild(f); }
    if (luzesLargs.get(f) !== cab.clientWidth) { luzesLargs.set(f, cab.clientWidth); f.innerHTML = luzesFio(cab.clientWidth, 170, 9); }
  }
  document.querySelectorAll("main .panel, .equipa-hoje").forEach((p, i) => {
    if (!p.offsetParent) return;
    let f = p.querySelector(":scope > .luzes-cx");
    if (!f) { f = document.createElement("div"); f.className = "luzes luzes-cx"; p.prepend(f); }
    const w = p.clientWidth - 24;
    if (luzesLargs.get(f) !== w) { luzesLargs.set(f, w); f.innerHTML = luzesFio(w, 210, 8, i * 2); }
  });
}
function luzesAplicar(lig) {
  luzesLig = lig;
  if (!lig) { document.querySelectorAll(".luzes").forEach((e) => e.remove()); luzesLargs = new WeakMap(); return; }
  luzesDesenhar();
}
setInterval(() => { if (luzesLig) luzesDesenhar(); }, 1500);
addEventListener("resize", () => { if (luzesLig) luzesDesenhar(); });

// Aviso do Modo Natal: aparece uma vez por conta, na época, depois de qualquer outra pergunta que esteja aberta
async function avisoNatal(k) {
  if (!epocaNeve() || neveLigada()) return;
  try { if ((await fb.D.get(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/natal2026`))).val()) return; } catch { return; }
  if (chaveFundo() !== k) return;
  const abrir = () => { $("dlgNatalT").textContent = `Novidade: Modo Natal`; if (!$("dlgNatal").open) $("dlgNatal").showModal(); };
  if ($("dlgFundo").open) $("dlgFundo").addEventListener("close", () => setTimeout(abrir, 300), { once: true }); else abrir();
}
function natalVisto() { const k = chaveFundo(); if (k && fb) fb.D.set(fb.D.ref(fb.db, `${COL_AVISOS}/${k}/natal2026`), new Date().toISOString()).catch(() => {}); }
$("natalSim").addEventListener("click", () => { try { localStorage.setItem(NEVE_KEY, "1"); } catch {} natalVisto(); $("dlgNatal").close(); neveAplicar(); });
$("natalNao").addEventListener("click", () => { natalVisto(); $("dlgNatal").close(); });
$("dlgNatal").addEventListener("cancel", () => natalVisto());


/* ---------------- Ferramentas: fatura → texto do eDoc ---------------- */
// Os dados do contrato vêm do mapa de Fornecimentos carregado no Painel. A fatura é lida no browser (pdf.js);
// se o PDF não tiver texto legível (letras desenhadas ou digitalização), usa OCR (Tesseract) também no browser.
const fat = { dados: null, f: null, cands: [], i: 0 };
function fatOuvirMapa() {
  if (fat.ouvido || !fb) return; fat.ouvido = true;
  fb.D.onValue(fb.D.ref(fb.db, `${COL_MAPAS_DADOS}/fornecimentos`), (snap) => { fat.dados = snap.val(); if (fat.f) fatDesenhar(); }, () => {});
  fb.D.onValue(fb.D.ref(fb.db, `${COL_MAPAS_DADOS}/empreitadas`), (snap) => { fat.emp = snap.val(); if (fat.f && fat.f.auto) fatDesenhar(); }, () => {});
}
let tesseract = null;
async function carregarTesseract() {
  if (tesseract) return tesseract;
  // tudo vem do próprio site (vendor/tesseract): não depende de CDN nem envia a fatura para fora
  const base = new URL("vendor/tesseract/", location.href).href;
  await new Promise((ok, ko) => { const sc = document.createElement("script"); sc.src = base + "tesseract.min.js"; sc.onload = ok; sc.onerror = ko; document.head.appendChild(sc); });
  tesseract = await window.Tesseract.createWorker("por", 1, { workerPath: base + "worker.min.js", corePath: base, langPath: base, gzip: true });
  return tesseract;
}
const textoLegivel = (t) => (t.match(/[a-zà-ú]{3,}/gi) || []).length >= 25 && /\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}-\d{2}-\d{2}/.test(t);
// PDFium (o motor de PDF do Chrome) desenha faturas que o pdf.js não consegue (letras «Type3» de alguns programas de faturação)
let pdfium = null;
async function carregarPdfium() {
  if (pdfium) return pdfium;
  const base = new URL("vendor/pdfium/", location.href).href;
  const { init } = await import(base + "pdfium.mjs");
  pdfium = await init({ wasmBinary: await (await fetch(base + "pdfium.wasm")).arrayBuffer() });
  pdfium.PDFiumExt_Init();
  return pdfium;
}
// lê as primeiras «max» páginas e, se o PDF tiver mais, também a última (onde costumam estar os totais)
async function paginasComoImagem(bytes, max = 2, ultima = true) {
  const P = await carregarPdfium(), m = P.pdfium;
  const ptr = m.wasmExports.malloc(bytes.length); m.HEAPU8.set(bytes, ptr);
  const doc = P.FPDF_LoadMemDocument(ptr, bytes.length, "");
  if (!doc) { m.wasmExports.free(ptr); throw new Error("pdfium"); }
  const out = [];
  const nPag = P.FPDF_GetPageCount(doc), idx = [...Array(Math.min(nPag, max)).keys()];
  if (ultima && nPag > max) idx.push(nPag - 1);
  for (const i of idx) {
    const pg = P.FPDF_LoadPage(doc, i), k = 2.5;
    const w = Math.round(P.FPDF_GetPageWidthF(pg) * k), h = Math.round(P.FPDF_GetPageHeightF(pg) * k);
    const bmp = P.FPDFBitmap_Create(w, h, 1);
    P.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
    P.FPDF_RenderPageBitmap(bmp, pg, 0, 0, w, h, 0, 16);
    const buf = P.FPDFBitmap_GetBuffer(bmp), px = m.HEAPU8.slice(buf, buf + w * h * 4);
    for (let j = 0; j < px.length; j += 4) { const b = px[j]; px[j] = px[j + 2]; px[j + 2] = b; } // BGRA → RGBA
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
    out.push(c);
    P.FPDFBitmap_Destroy(bmp); P.FPDF_ClosePage(pg);
  }
  P.FPDF_CloseDocument(doc); m.wasmExports.free(ptr);
  return out;
}
// 1.ª e última folha numa só imagem, lado a lado (para a IA ver o cabeçalho e os totais)
function juntarPaginas(cs) {
  const h = Math.max(...cs.map((c) => c.height)), w = cs.reduce((a, c) => a + c.width, 0), o = document.createElement("canvas");
  o.width = w; o.height = h; const g = o.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  let x = 0; for (const c of cs) { g.drawImage(c, x, 0); x += c.width; }
  return o;
}
async function textoDaFatura(f) {
  const bytes = new Uint8Array(await f.arrayBuffer());
  fat.bytes = bytes; fat.img = null;
  if (f.type.startsWith("image/")) { const w = await carregarTesseract(); return (await w.recognize(f)).data.text; }
  const lib = await carregarPdfjs();
  const pdf = await lib.getDocument({ data: bytes.slice() }).promise;
  let t = "";
  // todas as folhas da fatura (até 40): nas faturas longas o total e o resumo do IVA estão na última
  for (let p = 1; p <= Math.min(pdf.numPages, 40); p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    let y = null; for (const it of tc.items) { const yy = Math.round(it.transform[5]); t += (y !== null && Math.abs(yy - y) > 3 ? "\n" : " ") + it.str; y = yy; }
    t += "\n";
  }
  if (textoLegivel(t)) return t;
  $("fatStatus").textContent = "O PDF não tem texto legível: a ler a imagem da fatura (uns segundos)…";
  const [w, imgs] = await Promise.all([carregarTesseract(), paginasComoImagem(bytes)]);
  fat.img = imgs.length > 1 ? juntarPaginas([imgs[0], imgs[imgs.length - 1]]) : imgs[0] || null;
  let o = "";
  for (const c of imgs) o += (await w.recognize(c)).data.text + "\n";
  return o;
}
async function fatLer(f) {
  const st = $("fatStatus"); st.className = "status"; st.textContent = `A ler «${f.name}»…`; $("fatRes").innerHTML = "";
  fatOuvirMapa();
  let passo = "abrir o ficheiro";
  try {
    const t = await textoDaFatura(f);
    passo = "interpretar o texto da fatura";
    fat.f = lerFatura(t); fat.f.ficheiro = f.name; fat.f.auto = lerAuto(t); fat.i = 0; fat.manual = null; fat.q = ""; fat.pq = "";
    st.textContent = (!fat.f.numero || !fat.f.total) ? "Alguns dados não foram lidos: confira-os em «Dados lidos da fatura» ou use «Ler com IA»." : "";
    passo = "procurar o contrato no mapa";
    fatDesenhar();
  } catch (e) {
    console.warn(e);
    st.textContent = `Falhou ao ${passo} (${String((e && e.message) || e).slice(0, 120)}). Envie esta mensagem ao João.`;
    st.className = "status err";
    if (fat.f && passo !== "abrir o ficheiro") { try { $("fatRes").innerHTML = `<div class="fat-texto"><ul>${textoEdoc(fat.f, {}).split("\n").map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>`; } catch {} }
  }
}
// Plano B: quando a leitura no computador falha, a 1.ª página (e a última, se houver mais) vai ao Groq (só quando se carrega no botão)
async function fatLerIA() {
  const st = $("fatStatus"); st.className = "status"; st.textContent = "A ler a fatura com IA…";
  try {
    let c = fat.img;
    if (!c && fat.bytes) { const im = await paginasComoImagem(fat.bytes, 1); c = im.length > 1 ? juntarPaginas(im) : im[0]; }
    if (!c) throw new Error("sem imagem");
    const k = Math.min(1, 1600 / Math.max(c.width, c.height)), r = document.createElement("canvas");
    r.width = Math.round(c.width * k); r.height = Math.round(c.height * k); r.getContext("2d").drawImage(c, 0, 0, r.width, r.height);
    const j = await groqVisao(r.toDataURL("image/jpeg", 0.85), `Isto é uma fatura dirigida ao Município de Matosinhos (NIF 501305912). Se a imagem tiver duas folhas lado a lado, são a primeira e a última da mesma fatura: o total está na última. Extrai os dados do FORNECEDOR que emitiu a fatura.
Responde com JSON: {"fornecedor": nome da empresa emitente, "nif": NIF do emitente (9 dígitos, nunca 501305912), "numero": número da fatura tal como aparece (ex.: "FAO04 FO2604/2954"), "data": data de emissão em dd/mm/aaaa (não a de vencimento), "total": total a pagar com IVA como número com ponto decimal, "requisicao": n.º de requisição se existir (ex.: "830/2026") ou "", "semIva": base tributável (total sem IVA) como número, "auto": n.º do auto de medição se for a fatura de um auto (ex.: "7") ou "", "empreitada": n.º da empreitada se existir (ex.: "84/25") ou "", "designacao": designação da obra/empreitada escrita na fatura, numa só linha, ou ""}.
${REGRAS}`);
    if (!j) throw new Error("json");
    const num = String(j.numero || "").trim().split(/\s+/).pop();
    const tot = typeof j.total === "number" ? j.total : parseFloat(String(j.total || "").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
    Object.assign(fat.f, {
      fornecedor: j.fornecedor || fat.f.fornecedor, nif: /^\d{9}$/.test(j.nif || "") && j.nif !== "501305912" ? j.nif : fat.f.nif,
      numero: num || fat.f.numero, data: /^\d{2}\/\d{2}\/\d{4}$/.test(j.data || "") ? j.data : fat.f.data,
      total: Number.isFinite(tot) ? Math.round(tot * 100) / 100 : fat.f.total, requisicao: j.requisicao || fat.f.requisicao,
    });
    const siv = typeof j.semIva === "number" ? j.semIva : parseFloat(String(j.semIva || "").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
    if (Number.isFinite(siv) && fat.f.semIva == null) fat.f.semIva = Math.round(siv * 100) / 100;
    // fatura de um auto de medição: completa (ou descobre) o n.º do auto, a empreitada e a designação
    if (j.auto || j.empreitada || fat.f.auto) {
      const au = fat.f.auto || (fat.f.auto = { auto: "", obra: "", contrato: "", designacao: "", mes: "" });
      if (!au.auto && j.auto) au.auto = String(j.auto).replace(/\D/g, "");
      if (!au.obra && j.empreitada) { const m = String(j.empreitada).match(/(\d{1,5})\s*\/\s*(\d{2,4})/); if (m) au.obra = `${+m[1]}/${m[2].slice(-2)}`; }
      if (!au.designacao && j.designacao) au.designacao = String(j.designacao).replace(/\s+/g, " ").trim().slice(0, 300);
    }
    fat.i = 0; st.textContent = "Dados lidos com IA: confirme-os antes de copiar.";
    fatDesenhar();
  } catch (e) { console.warn(e); st.textContent = erroGroq(e, "fatura"); st.className = "status err"; }
}
// Fatura de um auto de medição: empreitada do mapa de Empreitadas, texto do auto e botões para copiar o processo e o valor sem IVA
function fatDesenharAuto() {
  const res = $("fatRes"), f = fat.f, a = f.auto;
  const arr = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []).filter(Boolean);
  const linhas = [...arr(fat.emp && fat.emp.linhas), ...arr(fat.emp && fat.emp.outras)];
  fat.cands = candidatosEmp(f, a, linhas);
  if (fat.manual) fat.cands = [{ ...fat.manual, _certo: false }, ...fat.cands.filter((c) => !(c._f === fat.manual._f && c._r === fat.manual._r))];
  const x = fat.cands[fat.i] || {};
  const texto = textoAuto(a, x);
  const dl = String(x.dl || "").trim();
  const semIvaEst = f.semIva == null && f.total != null, semIvaV = f.semIva != null ? f.semIva : f.total != null ? Math.round(f.total / 1.06 * 100) / 100 : null;
  const mapa = [...(MAPAS || []), ...(est.mapas || [])].find((m) => /empreitada/i.test(m.nome || ""));
  const link = mapa && x._f ? linkCelula(mapa.link, x._f, `A${x._r || 1}`) : "";
  const av = [];
  if (!linhas.length) av.push("O mapa de Empreitadas ainda não foi carregado na app (Mapas → Empreitadas → Carregar Excel): o EDOC da adjudicação fica por preencher.");
  else if (!fat.cands.length) av.push("Não encontrei esta empreitada no mapa de Empreitadas. Pesquise abaixo pela obra, empresa ou designação.");
  else if (!x._certo) av.push("A empreitada foi escolhida pela empresa e pela designação (o n.º de obra da fatura não bate com o mapa): confirme se é a certa.");
  if (!a.auto) av.push("Não li o n.º do auto na fatura: corrija-o em «Dados lidos da fatura».");
  if (x.edoc === undefined || !x.edoc) av.push("Falta o EDOC da adjudicação: confirme-o no mapa.");
  if (linhas.length && fat.cands.length && !dl) av.push(linhas.some((c) => c.dl) ? "Esta empreitada não tem o n.º do Datalink no mapa." : "O n.º do Datalink ainda não está nos dados da app: volte a carregar o Excel do mapa de Empreitadas (Mapas → Empreitadas) para a app ler a coluna «Data link».");
  const nC = fat.cands.length;
  res.innerHTML = `
    <div class="fat-nc"><strong>Auto de medição n.º ${esc(a.auto || "?")}</strong>${a.mes ? ` · ${esc(a.mes)}` : ""}${a.obra ? ` · Empreitada ${esc(a.obra)}` : ""}${a.contrato ? ` · Contrato n.º ${esc(a.contrato)}` : ""}</div>
    ${x.gestor ? `<div class="fat-enviar">Enviar a: <strong>${esc(nomeProprio(x.gestor))}</strong><span class="muted small">gestor da empreitada</span></div>` : ""}
    ${nC > 1 ? `<div class="fat-cands"><div class="fat-cands-h">Empreitada <span class="muted">· ${nC} possíveis${x._certo ? "" : ". Escolha a certa"}</span></div>
      <div class="fat-cands-l" id="fatCands" role="radiogroup">${fat.cands.map((c, i) => `<button type="button" role="radio" aria-checked="${i === fat.i}" class="fat-cand${i === fat.i ? " on" : ""}" data-i="${i}"><span class="fc-t">${esc(corta(c.des || "", 110))}</span><span class="fc-m">${esc(corta(c.adj || "", 50))}${c.obra ? ` · Obra ${esc(c.obra)}` : ""}${c.edoc ? ` · ${esc(c.edoc)}` : ""}</span></button>`).join("")}</div></div>` : ""}
    ${linhas.length ? `<div class="fat-procura"><label for="fatProcQ">${nC ? "Não é nenhuma destas? Pesquisar no mapa" : "Pesquisar a empreitada no mapa"}</label>
      <input id="fatProcQ" class="fat-cands-q" type="search" placeholder="N.º de obra, empresa, EDOC ou designação" value="${esc(fat.pq || "")}" autocomplete="off"><div class="fat-cands-l" id="fatProcL"></div></div>` : ""}
    ${av.length ? `<ul class="fat-avisos">${av.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    <div class="fat-texto" id="fatTexto"><ul>${textoAutoPontos(a, x).map((ls) => `<li>${ls.map((l) => esc(l)).join("<br>")}</li>`).join("")}</ul></div>
    <div class="fat-acts">
      <button class="btn primary" type="button" id="fatCopiar">Copiar texto</button>
      <span class="fat-siva" title="N.º do Datalink da empreitada: pesquise o processo IE no eDoc por «Datalink: ${esc(dl || "N.º")}» para o associar (não vai no texto)"><label for="fatProc">Datalink</label><input id="fatProc" value="${esc(dl)}" placeholder="—"><button class="btn small" type="button" id="fatProcC">Copiar</button></span>
      ${semIvaV != null ? `<span class="fat-siva" title="${semIvaEst ? "Não encontrei a base na fatura: calculado com IVA a 6 %. Confirme." : "Base tributável lida na fatura"}"><label for="fatSIva">Sem IVA${semIvaEst ? " (estimado)" : ""}</label><input id="fatSIva" value="${esc(semIvaV.toFixed(2).replace(".", ","))}" readonly><button class="btn small" type="button" id="fatSIvaC">Copiar</button></span>` : ""}
      ${link ? `<a class="btn" href="${esc(link)}" target="_blank" rel="noopener">Abrir o mapa em ${esc(x._f)}, linha ${esc(x._r || "?")}</a>` : ""}
      ${!semChave() ? `<button class="btn${(!a.auto || !a.designacao || f.total == null) ? " primary" : " ghost"}" type="button" id="fatIA" title="Envia a imagem da 1.ª e da última página ao Groq para ler os dados">Ler com IA</button>` : ""}
      <button class="btn ghost" type="button" id="fatOutra">Outra fatura</button>
    </div>
    <details><summary>Dados lidos da fatura (pode corrigir)</summary>
      <div class="fat-dados">
        <label>N.º do auto<input id="fatAuto" value="${esc(a.auto)}"></label>
        <label>Designação<input id="fatDes" value="${esc(a.designacao)}"></label>
        <label>Empresa<input id="fatForn" value="${esc(f.fornecedor)}"></label>
        <label>N.º da fatura<input id="fatNum" value="${esc(f.numero)}"></label>
        <label>Total com IVA (€)<input id="fatTot" value="${f.total != null ? f.total.toFixed(2) : ""}" inputmode="decimal"></label>
        <label>Valor sem IVA (€)<input id="fatSemIva" value="${f.semIva != null ? f.semIva.toFixed(2) : ""}" inputmode="decimal"></label>
      </div>
      <button class="btn small" type="button" id="fatAtual">Atualizar o texto</button>
      <button class="btn small ghost" type="button" id="fatNaoAuto">Não é um auto: tratar como fatura normal</button>
    </details>`;
  const st = (m, err) => { $("fatStatus").textContent = m; $("fatStatus").className = err ? "status err" : "status"; };
  const copiar = async (id, msg) => { try { await navigator.clipboard.writeText($(id).value); st(msg($(id).value)); } catch { $(id).select(); } };
  if ($("fatCands")) $("fatCands").onclick = (e) => { const b = e.target.closest(".fat-cand"); if (!b) return; fat.i = +b.dataset.i; fatDesenhar(); };
  if ($("fatProcQ")) {
    const procurar = () => {
      const q = normCt($("fatProcQ").value || "").trim(); fat.pq = $("fatProcQ").value || ""; const L = $("fatProcL");
      if (q.length < 2) { L.innerHTML = ""; return; }
      const ws = q.split(/\s+/), achados = linhas.filter((c) => { const t = normCt([c.obra, c.adj, c.des, c.edoc, c.ano].filter(Boolean).join(" ")); return ws.every((w) => t.includes(w)); }).slice(0, 30);
      L.innerHTML = achados.length ? achados.map((c, k) => `<button type="button" class="fat-cand" data-k="${k}"><span class="fc-t">${esc(corta(c.des || "", 110))}</span><span class="fc-m">${esc(corta(c.adj || "", 50))}${c.obra ? ` · Obra ${esc(c.obra)}` : ""}${c.edoc ? ` · ${esc(c.edoc)}` : ""}</span></button>`).join("") : `<p class="muted small">Nenhuma empreitada encontrada.</p>`;
      L.onclick = (e) => { const b = e.target.closest(".fat-cand"); if (!b) return; fat.manual = achados[+b.dataset.k]; fat.i = 0; fat.pq = ""; fatDesenhar(); };
    };
    $("fatProcQ").oninput = procurar; if (fat.pq) procurar();
  }
  $("fatProcC").onclick = () => copiar("fatProc", (v) => `N.º do Datalink copiado: ${v}. Pesquise o processo IE no eDoc e associe-o.`);
  if ($("fatSIvaC")) $("fatSIvaC").onclick = () => copiar("fatSIva", (v) => `Valor sem IVA copiado: ${v} €`);
  $("fatOutra").onclick = () => { fat.f = null; res.innerHTML = ""; $("fatFile").click(); };
  if ($("fatIA")) $("fatIA").onclick = fatLerIA;
  $("fatNaoAuto").onclick = () => { fat.f.auto = null; fat.i = 0; fat.manual = null; fatDesenhar(); };
  $("fatAtual").onclick = () => {
    const n = (id) => { const v = parseFloat($(id).value.replace(",", ".")); return Number.isFinite(v) ? v : null; };
    Object.assign(fat.f, { fornecedor: $("fatForn").value.trim(), numero: $("fatNum").value.trim(), total: n("fatTot"), semIva: n("fatSemIva") });
    Object.assign(a, { auto: $("fatAuto").value.trim(), designacao: $("fatDes").value.trim() });
    fat.i = 0; fatDesenhar();
  };
  $("fatCopiar").onclick = async () => {
    const ls = textoAuto(a, x).split("\n"), html = `<ul style="list-style-type:circle">${textoAutoPontos(a, x).map((p) => `<li>${p.map((l) => esc(l)).join("<br>")}</li>`).join("")}</ul>`;
    try {
      if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([ls.join("\n")], { type: "text/plain" }) })]);
      else await navigator.clipboard.writeText(ls.join("\n"));
      st("Texto copiado. Cole-o na etapa do eDoc e associe o processo.");
    } catch { st("Não consegui copiar: selecione o texto e use Ctrl+C.", true); }
  };
}
function fatDesenhar() {
  const res = $("fatRes"), f = fat.f; if (!f) return;
  if (f.auto) return fatDesenharAuto();
  const arr = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []).filter(Boolean);
  const linhas = juntarProprias([...arr(fat.dados && fat.dados.linhas), ...arr(fat.dados && fat.dados.antigas)], arr(fat.dados && fat.dados.proprias));
  fat.cands = candidatos(f, linhas);
  if (fat.manual) fat.cands = [{ ...fat.manual, _certo: false, _manual: true }, ...fat.cands.filter((c) => !(c._f === fat.manual._f && c._r === fat.manual._r))];
  const x = fat.cands[fat.i] || {};
  const av = linhas.length ? (fat.cands.length ? avisosFatura(f, x, fat.cands) : ["Não encontrei este fornecedor no mapa de Fornecimentos. Procure o contrato no mapa ou corrija o nome em «Dados lidos da fatura»."]) : ["O mapa de Fornecimentos ainda não foi carregado: abra Mapas › Fornecimentos › Painel › Carregar Excel."];
  const info = av.filter((a) => /^Para informação/.test(a)), alertas = av.filter((a) => !/^Para informação/.test(a));
  const texto = textoEdoc(f, x);
  // valor sem IVA para o mapa: a base lida na fatura; se não houver, estimado com IVA a 23 %
  const semIvaEst = f.semIva == null && f.total != null, semIvaV = f.semIva != null ? f.semIva : f.total != null ? Math.round(f.total / 1.23 * 100) / 100 : null;
  const fmtSemIva = (v) => (f.credito ? "-" : "") + v.toFixed(2).replace(".", ","); // nota de crédito: valor negativo para abater no mapa
  const mapa = [...(MAPAS || []), ...(est.mapas || [])].find((m) => /fornecimento|aquisi/i.test(m.nome || ""));
  const propria = folhaPropria(x, (fat.dados && fat.dados.todas) || []);
  const proxs = (fat.dados && fat.dados.prox) || {};
  const cel = propria ? (x._prox || proxs[propria.replace(/[.#$/\[\]]/g, "_")] || "A1") : (x._fc && x._r ? `${x._fc}${x._r}` : "");
  const link = mapa && x._f ? linkCelula(mapa.link, propria || x._f, cel || "A1") : "";
  // lista de contratos para escolher (todos, com filtro quando são muitos); o texto e o link do Excel seguem o escolhido
  const nC = fat.cands.length;
  // pesquisa sempre à vista: por empresa, REC, compromisso, processo ou designação, em todos os contratos do mapa
  const procura = `<div class="fat-procura"><label for="fatProcQ">${nC ? "Não é nenhum destes? Pesquisar no mapa" : "Pesquisar o contrato no mapa"}</label>
      <input id="fatProcQ" class="fat-cands-q" type="search" placeholder="Empresa, REC, compromisso, processo ou designação" value="${esc(fat.pq || "")}" autocomplete="off">
      <div class="fat-cands-l" id="fatProcL"></div></div>`;
  const lista = nC > 1 ? `<div class="fat-cands">
      <div class="fat-cands-h">Contrato <span class="muted">· ${nC} deste fornecedor${x._certo ? "" : ". Escolha o certo"}</span></div>
      ${nC > 5 ? `<input id="fatCandQ" class="fat-cands-q" type="search" placeholder="Filtrar por designação, ano, processo ou REC" value="${esc(fat.q || "")}">` : ""}
      <div class="fat-cands-l" id="fatCands" role="radiogroup">${fat.cands.map((c, i) => `<button type="button" role="radio" aria-checked="${i === fat.i}" class="fat-cand${i === fat.i ? " on" : ""}" data-i="${i}" data-q="${esc([c.des, c.ano, c.nproc, c.rec, c.comp, c.edoc].filter(Boolean).join(" ").toLowerCase())}">
        <span class="fc-t">${esc(corta(c.des, 110))}</span>
        <span class="fc-m">${c._certo ? `<b class="fc-ok">Indicado na fatura</b> · ` : ""}${c._manual ? `<b class="fc-ok">Escolhido por si</b> · ` : ""}${esc(c.ano)} · ${esc(ESTADOS.fornecimentos[c.est] || "Sem estado")}${c.porFat != null ? ` · falta ${eurT(c.porFat)}` : ""}${c.nproc ? ` · Proc. ${esc(c.nproc)}` : ""}${c.rec ? ` · REC ${esc(c.rec)}` : ""}${c._f ? ` · folha ${esc(c._f)}${c._r ? `, linha ${esc(c._r)}` : ""}` : ""}</span>
      </button>`).join("")}</div>
    </div>` : "";
  res.innerHTML = `
    ${f.credito ? `<div class="fat-nc"><strong>Nota de crédito</strong>${f.faturaOrigem ? ` · refere-se à fatura ${esc(f.faturaOrigem)}` : " · confirme a que fatura se refere"} · o valor sem IVA vai negativo para abater no mapa</div>` : ""}
    ${x.gestor ? `<div class="fat-enviar">Enviar a: <strong>${esc(nomeProprio(x.gestor))}</strong><span class="muted small">gestor do contrato</span></div>` : ""}
    ${lista}
    ${linhas.length ? procura : ""}
    ${alertas.length ? `<ul class="fat-avisos">${alertas.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
    <div class="fat-texto" id="fatTexto"><ul>${texto.split("\n").map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>
    <div class="fat-acts">
      <button class="btn primary" type="button" id="fatCopiar">Copiar texto</button>
      ${link ? `<a class="btn" href="${esc(link)}" target="_blank" rel="noopener">Abrir o mapa em ${esc(propria || x._f)}!${esc(cel)}</a>` : ""}
      ${semIvaV != null ? `<span class="fat-siva" title="${semIvaEst ? "Não encontrei a base na fatura: calculado com IVA a 23 %. Confirme." : "Base tributável lida na fatura"}"><label for="fatSIva">Sem IVA${semIvaEst ? " (estimado)" : ""}</label><input id="fatSIva" value="${esc(fmtSemIva(semIvaV))}" readonly><button class="btn small" type="button" id="fatSIvaC">Copiar</button></span>` : ""}
      ${!semChave() ? `<button class="btn${(!f.numero || !f.data || f.total == null) ? " primary" : " ghost"}" type="button" id="fatIA" title="Envia a imagem da 1.ª e da última página ao Groq para ler os dados">Ler com IA</button>` : ""}
      <button class="btn ghost" type="button" id="fatOutra">Outra fatura</button>
    </div>
    ${propria ? `<p class="muted small">As faturas deste contrato registam-se na folha «${esc(propria)}»: a próxima vai na célula ${esc(cel)}.</p>` : x._f ? `<p class="muted small">No mapa: folha ${esc(x._f)}, linha ${esc(x._r || "?")}${x._fc ? `, coluna ${esc(x._fc)} (primeira «fatura» vazia)` : ""}.</p>` : ""}
    ${info.length ? `<ul class="fat-avisos info">${info.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
    <details><summary>Dados lidos da fatura (pode corrigir)</summary>
      <div class="fat-dados">
        <label>Fornecedor<input id="fatForn" value="${esc(f.fornecedor)}"></label>
        <label>N.º da fatura<input id="fatNum" value="${esc(f.numero)}"></label>
        <label>Data<input id="fatData" value="${esc(f.data)}" placeholder="dd/mm/aaaa"></label>
        <label>Total com IVA (€)<input id="fatTot" value="${f.total != null ? f.total.toFixed(2) : ""}" inputmode="decimal"></label>
        <label>Valor sem IVA (€)<input id="fatSemIva" value="${f.semIva != null ? f.semIva.toFixed(2) : ""}" inputmode="decimal" placeholder="lido da fatura"></label>
        <label>Requisição<input id="fatReq" value="${esc(f.requisicao)}"></label>
      </div>
      <button class="btn small" type="button" id="fatAtual">Atualizar o texto</button>
    </details>`;
  const filtrar = () => { const q = normCt($("fatCandQ")?.value || "").trim(); fat.q = $("fatCandQ")?.value || ""; document.querySelectorAll("#fatCands .fat-cand").forEach((b) => { b.hidden = !!q && !q.split(" ").every((w) => b.dataset.q.normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(w)); }); };
  // procura em todos os contratos do mapa (quando o automático não encontrou o certo)
  const procurarTodos = () => {
    const q = normCt($("fatProcQ")?.value || "").trim(); fat.pq = $("fatProcQ")?.value || "";
    const L = $("fatProcL"); if (!L) return;
    if (q.length < 2) { L.innerHTML = ""; return; }
    const ws = q.split(/\s+/);
    const achados = linhas.filter((c) => { const t = normCt([c.adj, c.des, c.ano, c.nproc, c.rec, c.comp, c.edoc].filter(Boolean).join(" ")); return ws.every((w) => t.includes(w)); }).slice(0, 30);
    L.innerHTML = achados.length ? achados.map((c, k) => `<button type="button" class="fat-cand" data-k="${k}"><span class="fc-t">${esc(corta(c.des, 110))}</span><span class="fc-m">${esc(corta(c.adj || "", 50))} · ${esc(c.ano)} · ${esc(ESTADOS.fornecimentos[c.est] || "Sem estado")}${c.porFat != null ? ` · falta ${eurT(c.porFat)}` : ""}${c.nproc ? ` · Proc. ${esc(c.nproc)}` : ""}${c.rec ? ` · REC ${esc(c.rec)}` : ""}${c.comp ? ` · Comp. ${esc(c.comp)}` : ""}</span></button>`).join("") : `<p class="muted small">Nenhum contrato encontrado.</p>`;
    L.onclick = (e) => { const b = e.target.closest(".fat-cand"); if (!b) return; fat.manual = achados[+b.dataset.k]; fat.i = 0; fat.pq = ""; fatDesenhar(); };
  };
  if ($("fatProcQ")) { $("fatProcQ").oninput = procurarTodos; if (fat.pq) procurarTodos(); }
  if ($("fatCands")) {
    $("fatCands").onclick = (e) => { const b = e.target.closest(".fat-cand"); if (!b) return; const top = $("fatCands").scrollTop; fat.i = +b.dataset.i; fatDesenhar(); $("fatCands").scrollTop = top; };
    if ($("fatCandQ")) { $("fatCandQ").oninput = filtrar; filtrar(); }
  }
  $("fatOutra").onclick = () => { fat.f = null; res.innerHTML = ""; $("fatFile").click(); };
  if ($("fatIA")) $("fatIA").onclick = fatLerIA;
  if ($("fatSIvaC")) $("fatSIvaC").onclick = async () => { try { await navigator.clipboard.writeText($("fatSIva").value); $("fatStatus").textContent = `Valor sem IVA copiado: ${$("fatSIva").value} €`; $("fatStatus").className = "status"; } catch { $("fatSIva").select(); } };
  $("fatAtual").onclick = () => {
    Object.assign(fat.f, { fornecedor: $("fatForn").value.trim(), numero: $("fatNum").value.trim(), data: $("fatData").value.trim(), requisicao: $("fatReq").value.trim(), total: (() => { const v = parseFloat($("fatTot").value.replace(",", ".")); return Number.isFinite(v) ? v : null; })(), semIva: (() => { const v = parseFloat($("fatSemIva").value.replace(",", ".")); return Number.isFinite(v) ? v : null; })() });
    fat.i = 0; fatDesenhar();
  };
  $("fatCopiar").onclick = async () => {
    const ls = texto.split("\n"), html = `<ul style="list-style-type:circle">${ls.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
    try {
      if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([ls.join("\n")], { type: "text/plain" }) })]);
      else await navigator.clipboard.writeText(ls.join("\n"));
      $("fatStatus").textContent = "Texto copiado. Cole-o na etapa do eDoc."; $("fatStatus").className = "status";
    } catch { $("fatStatus").textContent = "Não consegui copiar: selecione o texto e use Ctrl+C."; $("fatStatus").className = "status err"; }
  };
}
// só liga a ferramenta se a página tiver a caixa (uma página antiga em cache não pode parar o resto da app)
if ($("fatFile") && $("fatDrop")) {
  $("fatFile").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) fatLer(f); });
  ["dragenter", "dragover"].forEach((ev) => $("fatDrop").addEventListener(ev, (e) => { e.preventDefault(); $("fatDrop").classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => $("fatDrop").addEventListener(ev, (e) => { e.preventDefault(); $("fatDrop").classList.remove("over"); }));
  $("fatDrop").addEventListener("drop", (e) => { const f = [...(e.dataTransfer.files || [])].find((x) => /pdf$/i.test(x.type) || /\.pdf$/i.test(x.name)); if (f) fatLer(f); });
  $("btnFerramentas")?.addEventListener("click", () => fatOuvirMapa());
}

/* ---------------- Ferramentas: relatório detalhado → linha do mapa RCL ---------------- */
// O PDF é lido no browser. As colunas factuais saem por regras (rcl.js); as de leitura vêm da IA (Groq), sem dados pessoais.
const rcl = { r: null, l: null, nome: "" };
async function textoRelatorio(f) {
  const lib = await carregarPdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
  let t = "";
  // linhas reconstruídas pela posição na página (o relatório tem tabelas em colunas)
  for (let p = 1; p <= Math.min(pdf.numPages, 40); p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    const its = tc.items.filter((i) => i.str.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5] })).sort((a, b) => b.y - a.y || a.x - b.x);
    const L = []; for (const i of its) { const l = L[L.length - 1]; if (l && Math.abs(l.y - i.y) <= 3) l.it.push(i); else L.push({ y: i.y, it: [i] }); }
    for (const l of L) t += l.it.sort((a, b) => a.x - b.x).map((i) => i.s).join("  ") + "\n";
  }
  return t;
}
async function rclLer(f) {
  const st = $("rclStatus"); st.className = "status"; st.textContent = `A ler «${f.name}»…`; $("rclRes").innerHTML = "";
  try {
    const t = await textoRelatorio(f);
    const r = lerRelatorio(t);
    if (!r.id || !r.etapas.length) { st.textContent = "Este PDF não parece um Relatório Detalhado da Distribuição do eDoc (não encontrei o número nem as etapas)."; st.className = "status err"; return; }
    rcl.r = r; rcl.nome = f.name; rcl.l = montarLinha(r, new Date(), iniciais(euNome()).replace("[iniciais]", "")); rcl.ia = "";
    rclDesenhar();
    await rclIA();
  } catch (e) { console.warn(e); st.textContent = "Não consegui ler este PDF."; st.className = "status err"; }
}
// Tenta os modelos por ordem: cada modelo do Groq tem o seu limite por minuto e por dia (partilhado com o MESTRE),
// por isso, se um estiver no limite ou desligado, passa ao seguinte. Num limite por minuto espera e tenta outra vez.
const MODELOS_RCL = ["openai/gpt-oss-120b", "moonshotai/kimi-k2-instruct", "llama-3.3-70b-versatile", "openai/gpt-oss-20b"];
async function rclPedirIA(prompt, st) {
  if (!modelosDisp) { try { await escolherModelo(); } catch {} }
  const lista = MODELOS_RCL.filter((m) => !modelosDisp || !modelosDisp.size || modelosDisp.has(m));
  let ultimo = "";
  for (const modelo of lista.length ? lista : MODELOS_RCL) {
    for (let tent = 0; tent < 2; tent++) {
      const corpo = { model: modelo, temperature: 0.1, max_tokens: 1500, messages: [{ role: "user", content: prompt }] };
      if (/gpt-oss/.test(modelo)) corpo.reasoning_effort = "low";
      let r;
      try { r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + GROQ_API_KEY }, body: JSON.stringify(corpo) }); }
      catch (e) { ultimo = "sem ligação à Internet"; break; }
      if (r.ok) {
        const txt = (await r.json()).choices?.[0]?.message?.content || "";
        try { return extrairJSON(txt); } catch { ultimo = `${modelo}: resposta sem JSON`; break; }
      }
      let d = ""; try { d = ((await r.json()).error || {}).message || ""; } catch {}
      ultimo = `${modelo}: ${r.status} ${d.slice(0, 140)}`;
      console.warn("IA RCL", ultimo);
      if (r.status === 401 || r.status === 403) throw new Error("groq " + r.status);
      // limite por minuto: espera o que o Groq pedir (até 20 s) e tenta uma vez mais com o mesmo modelo
      const m = d.match(/try again in ([\d.]+)s/i);
      if (r.status === 429 && tent === 0 && m && +m[1] <= 20) { st.textContent = `A IA está no limite de pedidos por minuto: a tentar outra vez dentro de ${Math.ceil(+m[1])} s…`; await new Promise((ok) => setTimeout(ok, (+m[1] + 0.5) * 1000)); continue; }
      break; // limite diário, pedido grande demais ou modelo desligado: passa ao modelo seguinte
    }
  }
  throw new Error(ultimo || "sem resposta");
}
async function rclIA() {
  const st = $("rclStatus");
  if (semChave()) { st.textContent = "A IA ainda não está configurada: preencha à mão os campos assinalados."; st.className = "status err"; return; }
  st.className = "status"; st.textContent = "A IA está a ler as notas para propor a tipologia, a descrição e o local…";
  try {
    const j = await rclPedirIA(promptIA(rcl.r, rcl.l), st);
    aplicarIA(rcl.l, j); rcl.ia = "ok";
    st.textContent = "";
  } catch (e) {
    console.warn(e); rcl.ia = "erro"; st.className = "status err";
    const m = String((e && e.message) || e);
    st.textContent = /groq 40[13]/.test(m) ? "A chave da IA (Groq) não é válida ou foi desativada: é preciso pôr uma nova no GitHub (segredo GROQ_API_KEY)."
      : /429/.test(m) && /per day|TPD|RPD/i.test(m) ? `A IA atingiu o limite diário de pedidos da plataforma (é partilhado com o MESTRE). Preencha à mão os campos assinalados ou tente amanhã. Detalhe: ${m}`
      : `A IA não respondeu. Preencha à mão os campos assinalados ou carregue em «Tentar outra vez a IA». Detalhe: ${m}`;
  }
  rclDesenhar();
}
function rclDesenhar() {
  const { r, l } = rcl, v = l.v, o = l.origem, res = $("rclRes");
  const falta = emFalta(v);
  const mapa = (MAPAS || []).find((m) => /RCL/i.test(m.nome));
  const nomes = Object.fromEntries(COLUNAS);
  const lin = (c) => {
    const val = v[c] ?? "", cls = !val && OBRIGATORIAS.has(c) ? "falta" : o[c] === "ia" ? "ia" : !val ? "" : "rel";
    const lst = RCL_LISTAS[c];
    const campo = lst ? `<select data-c="${c}"><option value=""></option>${lst.map((x) => `<option${x === val ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`
      : ["L", "AA", "AB", "AP"].includes(c) ? `<textarea data-c="${c}" rows="${c === "AA" ? 4 : 2}">${esc(val)}</textarea>`
      : c === "Y" ? `<input value="${esc(val)}" readonly title="Igual à coluna C">`
      : `<input data-c="${c}" value="${esc(val)}"${DATAS.has(c) ? ' placeholder="dd/mm/aaaa" inputmode="numeric"' : ""}>`;
    return `<div class="rcl-l ${cls}"><span class="rcl-c">${c}</span><label>${esc(nomes[c])}${OBRIGATORIAS.has(c) ? " *" : ""}${campo}</label></div>`;
  };
  const bloco = (cols) => cols.filter((c) => !CALCULADAS.has(c)).map(lin).join("");
  const C1 = COLUNAS.map((x) => x[0]).slice(0, 31), C2 = COLUNAS.map((x) => x[0]).slice(35);
  res.innerHTML = `
    <div class="fat-enviar"><strong>${esc(r.id)}</strong><span>${esc(r.estado)} · ${r.etapas.length} etapas${r.antecedentes.length ? ` · antecedentes ${esc(r.antecedentes.map((a) => a.codigo).join(", "))}` : ""}</span></div>
    ${l.avisos.length || falta.length ? `<ul class="fat-avisos">${falta.length ? `<li>Em falta (obrigatórios): ${falta.map((c) => `${c} · ${esc(nomes[c])}`).join("; ")}.</li>` : ""}${l.avisos.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
    <div class="fat-acts">
      <button class="btn" type="button" id="rclC1">Copiar A a AE</button>
      <button class="btn" type="button" id="rclC2">Copiar AJ a AQ</button>
      ${mapa ? `<a class="btn ghost" href="${esc(mapa.link)}" target="_blank" rel="noopener">Abrir o mapa</a>` : ""}
      ${rcl.ia === "erro" ? `<button class="btn ghost" type="button" id="rclIA">Tentar outra vez a IA</button>` : ""}
      <button class="btn ghost" type="button" id="rclOutro">Outro relatório</button>
    </div>
    <p class="muted small">Cole «A a AE» na coluna A da primeira linha vazia por baixo da tabela (a tabela estende-se e as colunas calculadas preenchem-se sozinhas). Depois cole «AJ a AQ» na coluna AJ da mesma linha.</p>
    <div class="rcl-leg"><span class="rcl-k rel">Do relatório ou das regras do guia</span><span class="rcl-k ia">Proposto pela IA: confirme</span><span class="rcl-k falta">Obrigatório em falta</span></div>
    <h4 class="rcl-h">Colunas A a AE</h4><div class="rcl-g">${bloco(C1)}</div>
    <h4 class="rcl-h">Colunas AJ a AQ</h4><div class="rcl-g">${bloco(C2)}</div>`;
  res.querySelectorAll("[data-c]").forEach((el) => el.addEventListener("change", () => {
    const c = el.dataset.c; v[c] = el.value.trim(); o[c] = v[c] ? "rel" : "vazio";
    if (c === "C") { v.B = v.Y = v.C; o.B = o.Y = o.C; }
    rclDesenhar();
  }));
  const copiar = async (id, de, ate) => { const b = $(id); try { await navigator.clipboard.writeText(tsv(v, de, ate)); const t0 = b.textContent; b.textContent = "Copiado"; setTimeout(() => (b.textContent = t0), 1600); } catch { $("rclStatus").textContent = "O navegador não deixou copiar."; } };
  $("rclC1").onclick = () => copiar("rclC1", "A", "AE");
  $("rclC2").onclick = () => copiar("rclC2", "AJ", "AQ");
  if ($("rclIA")) $("rclIA").onclick = () => rclIA();
  $("rclOutro").onclick = () => { rcl.r = null; res.innerHTML = ""; $("rclStatus").textContent = ""; $("rclFile").click(); };
}
if ($("rclFile") && $("rclDrop")) {
  $("rclFile").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) rclLer(f); });
  ["dragenter", "dragover"].forEach((ev) => $("rclDrop").addEventListener(ev, (e) => { e.preventDefault(); $("rclDrop").classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => $("rclDrop").addEventListener(ev, (e) => { e.preventDefault(); $("rclDrop").classList.remove("over"); }));
  $("rclDrop").addEventListener("drop", (e) => { const f = [...(e.dataTransfer.files || [])].find((x) => /pdf$/i.test(x.type) || /\.pdf$/i.test(x.name)); if (f) rclLer(f); });
}

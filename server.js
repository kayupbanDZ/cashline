const express = require("express");
const TelegramBot = require("node-telegram-bot-api");
const cron = require("node-cron");
const fs = require("fs");

const app = express();
app.use(express.static("public"));
const bot = new TelegramBot(process.env.TOKEN, { polling: true });
const CANAL = process.env.CANAL;
const CANAL_VIP = process.env.CANAL_VIP || CANAL;
const ODDS_KEY = process.env.ODDS_API_KEY || "";
const SITE_URL = process.env.SITE_URL || "";
const ADMIN_ID = process.env.ADMIN_ID || "8942504326";

// ===== LES DONNÉES : AUJOURD'HUI SEULEMENT =====
let GAMES = [];
let MULTIS = [];
let STATS = { gagnes: 0, perdus: 0 };
try { STATS = JSON.parse(fs.readFileSync("stats.json", "utf8")); } catch(e) {}
function sauverStats() { try { fs.writeFileSync("stats.json", JSON.stringify(STATS)); } catch(e) {} }

// ===== LE VERROU ANTI-DOUBLON : un seul envoi par créneau d'heure =====
let slotEnvoye = "";
try { slotEnvoye = fs.readFileSync("slot.txt", "utf8").trim(); } catch(e) {}
function slotActuel() {
  const d = new Date();
  return d.toLocaleDateString("en-CA", { timeZone: "America/Toronto" }) + "_" +
         d.toLocaleTimeString("en-GB", { timeZone: "America/Toronto", hour: "2-digit" });
}
function dejaEnvoye() { return slotEnvoye === slotActuel(); }
function marquerSlot() { slotEnvoye = slotActuel(); try { fs.writeFileSync("slot.txt", slotEnvoye); } catch(e) {} }

const LIGUES = [
  { sport:"Basketball", espn:"basketball/nba", odds:"basketball_nba" },
  { sport:"Hockey", espn:"icehockey/nhl", odds:"icehockey_nhl" },
  { sport:"Football", espn:"football/nfl", odds:"americanfootball_nfl" },
  { sport:"Soccer", espn:"soccer/epl", odds:"soccer_epl" }
];

// Les props : tu les mets à jour chaque matin (2 minutes)
const PROPS = [
  { joueur:"Derik Queen (NOP)", prop:"3,5 rebonds ou plus", cote:1.26, t:"10/10 dans ses 10 derniers — 94,1% cette saison." },
  { joueur:"Matas Buzelis (CHI)", prop:"9,5 points ou plus", cote:1.26, t:"10/10 récents, 87,5% cette saison." },
  { joueur:"Amon-Ra St. Brown (DET)", prop:"5,5 réceptions", cote:1.79, t:"9/10 récents, 81,8% cette saison. Cible nº1." },
  { joueur:"Bukayo Saka", prop:"1 tir au but ou plus", cote:1.42, t:"9/10 récents, 85,7% cette saison." }
];

const NEWS = [
  { s:"🏀 BLESSURE", n:"Curry OUT (genou, day-to-day) — retour proche selon Kerr.", i:"Houston devient net favori." },
  { s:"⚽ RÉSULTATS D'HIER", n:"Man United 2-0 · Arsenal 2-1 · Chelsea 4-0 · Liverpool 5-2 — 4/4.", i:"La ligue la plus prévisible." }
];

const SOCIAL = [
  { s:"𝕏 Twitter/X", n:"Anthony Slater : Curry OUT — IRM sans gravité.", i:"La source première." },
  { s:"🎤 Interview", n:"Kerr : « On est encouragés — ce n'est pas long terme. »", i:"Absence courte = cotes qui remontent." }
];

// ===== LES OUTILS =====
function fc(cote) { return (cote && typeof cote === "number") ? cote.toFixed(2) : "?"; }

function verdictRiche(cote, domicile, absencesNous) {
  const prob = Math.round(100 / cote);
  const m = [];
  if (cote <= 1.6) m.push("Le marché voit un favori clair : cote " + cote.toFixed(2) + " = environ " + prob + "% implicite.");
  else if (cote <= 3.0) m.push("Cote " + cote.toFixed(2) + " = environ " + prob + "% implicite : le marché voit un match serré.");
  else m.push("Underdog : cote " + cote.toFixed(2) + " = environ " + prob + "% implicite.");
  m.push(domicile ? "Avantage du terrain." : "Il joue à l'extérieur — le déplacement pèse.");
  let q;
  if (cote <= 1.6) { q = "bon"; m.push("✅ BON PARI — risque faible. Mise : 2% du bankroll."); }
  else if (cote <= 3.0) { q = "risq"; m.push("⚠️ PARI RISQUÉ — mise réduite : 1%."); }
  else { q = "mauv"; m.push("❌ DÉCONSEILLÉ — perdant long terme."); }
  if (absencesNous && absencesNous >= 2 && q === "bon") {
    q = "risq";
    m.push("⚠️ " + absencesNous + " absences de ce côté — confiance réduite, mise 1%.");
  }
  return { q, t: m.join(" ") };
}

// ===== LES BLESSURES (cache 45 min) =====
let CACHE_BLESSURES = {};
async function blessuresDe(eventId, sportEspn) {
  const c = CACHE_BLESSURES[eventId];
  if (c && Date.now() - c.t < 45 * 60 * 1000) return c.data;
  const res = {};
  try {
    const r = await fetch("https://site.api.espn.com/apis/site/v2/sports/" + sportEspn + "/summary?event=" + eventId);
    if (r.ok) {
      const d = await r.json();
      (d.injuries || []).forEach(x => {
        const eq = x.team && x.team.displayName;
        const nom = x.athlete && x.athlete.displayName;
        const st = String(x.status || "?").toUpperCase();
        if (!eq || !nom) return;
        if (st !== "OUT" && st !== "DOUBTFUL" && st !== "QUESTIONABLE") return;
        (res[eq] = res[eq] || []).push(nom + " (" + st + ")");
      });
    }
  } catch(e) { console.log("Blessures:", e.message); }
  CACHE_BLESSURES[eventId] = { t: Date.now(), data: res };
  return res;
}

// ===== CHARGER LES MATCHS DU JOUR — AUJOURD'HUI SEULEMENT =====
let derniereRecup = 0;
let GAMES_FRAIS = null;

async function chargerCotes(cle) {
  const map = {};
  if (!ODDS_KEY) return map;
  try {
    const r = await fetch("https://api.the-odds-api.com/v4/sports/" + cle + "/odds/?apiKey=" + ODDS_KEY + "&regions=us&markets=h2h&format=decimal");
    if (!r.ok) { console.log("Odds " + cle + " : HTTP " + r.status); return map; }
    const d = await r.json();
    (d || []).forEach(ev => {
      const bk = (ev.bookmakers || [])[0];
      const ml = bk && (bk.markets || []).find(m => m.key === "h2h");
      (ml && ml.outcomes || []).forEach(o => {
        const k = ev.home_team + "|" + o.name;
        if (!map[k] || o.price > map[k]) map[k] = o.price;
      });
    });
  } catch(e) { console.log("Cotes " + cle + ":", e.message); }
  return map;
}

async function chargerLigue(l) {
  const cotes = await chargerCotes(l.odds);
  const jour = jourLocal();
  const r = await fetch("https://site.api.espn.com/apis/site/v2/sports/" + l.espn + "/scoreboard");
  if (!r.ok) return [];
  const d = await r.json();
  const out = [];
  for (const ev of d.events || []) {
    const comp = ev.competitions && ev.competitions[0];
    if (!comp) continue;
    const quand = new Date(ev.date).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
    if (quand !== jour) continue;
    const dom = comp.competitors.find(c => c.homeAway === "home");
    const ext = comp.competitors.find(c => c.homeAway === "away");
    if (!dom || !ext) continue;
    const nomDom = dom.team.displayName, nomExt = ext.team.displayName;
    const etat = (comp.status && comp.status.type && comp.status.type.state) || "pre";
    const bl = await blessuresDe(ev.id, l.espn);
    const absDom = bl[nomDom] || [], absExt = bl[nomExt] || [];
    const coteDe = nom => cotes[nomDom + "|" + nom] || null;
    const heure = new Date(ev.date).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", timeZone: "America/Toronto" });
    const paris = [
      { label: nomDom + " gagne", domicile: true, cote: coteDe(nomDom), abs: absDom },
      { label: nomExt + " gagne", domicile: false, cote: coteDe(nomExt), abs: absExt }
    ].map(p => {
      if (p.cote) { const v = verdictRiche(p.cote, p.domicile, p.abs.length); p.q = v.q; p.t = v.t; }
      else { p.q = "risq"; p.t = "Cote non publiée — vérifie sur ton bookmaker. Mise prudente : 1-2%."; }
      if (p.abs.length) p.t += " Absents : " + p.abs.join(", ") + ".";
      return p;
    });
    out.push({ sport: l.sport, espn: l.espn, espnId: ev.id, etat, heure, match: nomDom + " vs " + nomExt, paris });
  }
  return out;
}

async function chargerDepuisBookmakers() {
  if (!ODDS_KEY) return null;
  if (Date.now() - derniereRecup < 6 * 60 * 60 * 1000 && GAMES_FRAIS) return GAMES_FRAIS;
  const games = [];
  for (const l of LIGUES) {
    try { games.push(...await chargerLigue(l)); } catch(e) { console.log("Ligue " + l.sport + ":", e.message); }
  }
  if (games.length) { GAMES_FRAIS = games; derniereRecup = Date.now(); }
  return GAMES_FRAIS;
}

function choixDuMatch(g) {
  const bons = g.paris.filter(p => p.q === "bon" && p.cote);
  if (bons.length) return bons.sort((a, b) => a.cote - b.cote)[0];
  return g.paris.filter(p => p.cote).sort((a, b) => a.cote - b.cote)[0] || g.paris[0];
}

async function rafraichirTout() {
  try {
    console.log("🔄 Mise à jour...");
    const frais = await chargerDepuisBookmakers();
    if (frais && frais.length) GAMES = frais;
    genererMultis();
    enregistrerSuivi();
    console.log("✅ À jour : " + GAMES.length + " matchs · " + new Date().toLocaleTimeString("fr-CA"));
  } catch(e) { console.log("Erreur mise à jour :", e.message); }
}

function genererMultis() {
  const bons = GAMES.flatMap(g => g.paris.filter(p => p.q === "bon" && p.cote).map(p => ({ ...p, match: g.match })));
  const mauvais = GAMES.flatMap(g => g.paris.filter(p => p.q === "mauv" && p.cote).map(p => ({ ...p, match: g.match })));
  bons.sort((a, b) => a.cote - b.cote);
  const m = [];
  if (bons.length >= 2) m.push({ nom:"Multi sécurisé — les favoris les plus solides", note:"Les favoris les plus clairs du marché aujourd'hui.",
    legs: bons.slice(0, Math.min(3, bons.length)).map(p => ({ label: p.match + " — " + p.label, cote: p.cote })) });
  if (mauvais.length >= 2) m.push({ nom:"Multi risqué — le rêve à grosse cote", note:"Le billet de loterie du jour — mise minimale.",
    legs: mauvais.slice(0, Math.min(3, mauvais.length)).map(p => ({ label: p.match + " — " + p.label, cote: p.cote })) });
  if (PROPS.length >= 2) m.push({ nom:"Multi props — les stats les plus fiables", note:"Les trois meilleures stats de joueurs.",
    legs: PROPS.slice(0, 3).map(p => ({ label: p.joueur + " — " + p.prop, cote: p.cote })) });
  MULTIS = m;
}

// ===== LE SUIVI EN DIRECT =====
const SUIVI = {};        // espnId -> { pick, cote, cote2, dernier, types, vus }
let ALERTES_ENVOYEES = 0;

function enregistrerSuivi() {
  GAMES.forEach(g => {
    if (!g.espnId) return;
    if (SUIVI[g.espnId]) return;
    const c = choixDuMatch(g);
    SUIVI[g.espnId] = { pick: c.label, q: c.q, dernier: 0, types: [], vus: [] };
  });
}

async function alertes(g, s, texte, type) {
  if (s.types.includes(type)) return;
  s.types.push(type);
  s.dernier = Date.now();
  ALERTES_ENVOYEES++;
  const msg = texte + "\n\n💰 CA$HLINE — suivi en direct\n18+ · Misez responsable";
  await sendLong(CANAL_VIP, msg);
  await sendLong(ADMIN_ID, msg);
  console.log("🚨 Alerte " + type + " : " + g.match);
}

async function verifierEnDirect() {
  const h = Number(new Date().toLocaleTimeString("en-GB", { timeZone: "America/Toronto", hour: "2-digit" }));
  if (h < 11 || h > 23) return;
  const enCours = GAMES.filter(g => g.etat === "in" && g.espnId);
  if (!enCours.length) return;

  for (const ligue of [...new Set(enCours.map(g => g.espn))]) {
    let d;
    try {
      const r = await fetch("https://site.api.espn.com/apis/site/v2/sports/" + ligue + "/scoreboard");
      if (!r.ok) continue;
      d = await r.json();
    } catch(e) { continue; }

    for (const g of enCours.filter(x => x.espn === ligue)) {
      const s = SUIVI[g.espnId];
      if (!s) continue;
      const ev = (d.events || []).find(e => e.id === g.espnId);
      if (!ev) continue;
      const comp = ev.competitions[0];
      const etat = comp.status.type.state;
      const periode = comp.status.period || 0;
      const restant = Math.ceil((comp.status.displayClock ? parseInt(String(comp.status.displayClock).split(":")[0], 10) : 0) || 0);
      const dom = comp.competitors.find(c => c.homeAway === "home");
      const ext = comp.competitors.find(c => c.homeAway === "away");
      const notreEstDom = s.pick.startsWith(dom.team.displayName);
      const notre = Number((notreEstDom ? dom : ext).score || 0);
      const leur = Number((notreEstDom ? ext : dom).score || 0);
      const diff = notre - leur;
      const score = (notreEstDom ? dom : ext).team.abbreviation + " " + notre + " — " + leur + " " + (notreEstDom ? ext : dom).team.abbreviation;

      if (etat === "post") {
        await alertes(g, s, (notre > leur ? "✅ GAGNÉ — " : "❌ PERDU — ") + g.match + " (" + score + ")\n\nTon pari : " + s.pick + ".", "fin");
        continue;
      }
      if (Date.now() - s.dernier < 10 * 60 * 1000) continue;

      if (diff <= 0) {
        if (periode >= 4 && restant <= 5 && Math.abs(diff) <= 3)
          await alertes(g, s, "🚨 RETIRE MAINTENANT\n\n" + g.match + " (" + score + ") — serré, il reste " + restant + " min.\nTon pari : " + s.pick + ".", "serre");
        else if (periode >= 3 && diff <= -12)
          await alertes(g, s, "🚨 RETIRE — ça décroche\n\n" + g.match + " (" + score + "). Tu es à -" + Math.abs(diff) + ".\nTon pari : " + s.pick + ".", "ecart12");
        else if (periode >= 2 && diff <= -10)
          await alertes(g, s, "⚠️ L'écart se creuse\n\n" + g.match + " (" + score + "). Tu es à -" + Math.abs(diff) + ".\nTon pari : " + s.pick + ". Surveille, retire si ça empire.", "ecart10");
        else if (periode >= 1 && diff <= -8)
          await alertes(g, s, "⚠️ Mauvais départ\n\n" + g.match + " (" + score + ").\nTon pari : " + s.pick + ". Ce n'est pas encore perdu, mais l'écart est là.", "ecart8");
      } else if (periode >= 3 && diff >= 12) {
        await alertes(g, s, "✅ Avance confortable\n\n" + g.match + " (" + score + "). Tu peux sécuriser en retirant.\nTon pari : " + s.pick + ".", "avance");
      }

      // blessure en cours de match
      const bl = await blessuresDe(g.espnId, g.espn);
      const monEquipe = notreEstDom ? dom.team.displayName : ext.team.displayName;
      (bl[monEquipe] || []).forEach(x => {
        if (s.vus.includes(x)) return;
        s.vus.push(x);
        alertes(g, s, "🚨 BLESSURE DANS TON CAMP\n\n" + x + " — " + g.match + ".\nTon pari : " + s.pick + ". Vérifie la cote de retrait.", "blessure-" + x.split(" ")[0]);
      });
    }
  }
}

// ===== L'ENVOI EN MORCEAUX =====
async function sendLong(chatId, texte) {
  const LIMITE = 3800;
  let reste = texte;
  while (reste.length > 0) {
    let morceau = reste.slice(0, LIMITE);
    if (reste.length > LIMITE) {
      const coupe = morceau.lastIndexOf("\n\n");
      if (coupe > 1000) morceau = morceau.slice(0, coupe);
    }
    try { await bot.sendMessage(chatId, morceau); } catch(e) { console.log("Erreur envoi:", e.message); }
    reste = reste.slice(morceau.length).trim();
  }
}

// ===== LES RÉPONSES DU JOUR =====
function lesReponses() {
  let t = "📋 LES RÉPONSES DU JOUR — " + new Date().toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) + "\n";
  t += "📊 Tous les matchs d'AUJOURD'HUI · toutes les équipes · tous les verdicts\n";
  if (!GAMES.length) { t += "\n⏳ Chargement des matchs — réessaie dans quelques minutes."; return t; }
  GAMES.forEach(g => {
    t += "\n⚽ " + g.match + " (" + g.heure + ")\n";
    g.paris.forEach(p => {
      const tag = p.q === "bon" ? "✅" : p.q === "mauv" ? "❌" : "⚠️";
      t += tag + " " + p.label + " — cote " + fc(p.cote) + "\n" + p.t + "\n";
    });
  });
  t += "\n💼 2% par pari sûr · 1% risqué · jamais 5%+\nAucun pick garanti. 18+";
  return t;
}

function formatPicks() {
  let t = "💰👑 CA$HLINE VIP — LES CHOIX DU BOT 💰👑\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n";
  t += "📊 " + GAMES.length + " matchs AUJOURD'HUI · un choix tranché par match\n\n";
  t += "🎯 LES DÉCISIONS\n━━━━━━━━━━━━━\n";
  GAMES.forEach(g => {
    const c = choixDuMatch(g);
    const tag = c.q === "bon" ? "✅" : "⚠️";
    const force = c.q === "bon" ? "BON PARI" : "PARI RISQUÉ";
    t += tag + " " + g.match + " (" + g.heure + ")\n→ LE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n📖 POURQUOI — " + force + " : " + c.t + "\n💰 Mise : " + (c.q === "bon" ? "2%" : "1%") + " du bankroll\n\n";
  });
  t += "🎯 PLAYER PROPS\n━━━━━━━━━━━━━\n";
  PROPS.forEach(p => t += "• " + p.joueur + " — " + p.prop + " (" + fc(p.cote) + ")\n📖 " + p.t + "\n\n");
  t += "🎲 MULTIS DU CLUB\n━━━━━━━━━━━━━\n";
  MULTIS.forEach(m => {
    if (m.legs.some(l => !l.cote)) return;
    const cote = m.legs.reduce((a, b) => a * b.cote, 1);
    const prob = m.legs.reduce((a, b) => a / b.cote, 1) * 100;
    t += "🎲 " + m.nom + "\n" + m.legs.map(l => "• " + l.label + " (" + fc(l.cote) + ")").join("\n") +
      "\n➡️ Cote : " + fc(cote) + " · " + prob.toFixed(1) + "% que tout passe\n" + m.note + "\n\n";
  });
  t += "📰 ACTUALITÉS\n━━━━━━━━━━━━━\n";
  NEWS.forEach(n => t += n.s + " — " + n.n + "\n→ " + n.i + "\n\n");
  t += "📱 LA VEILLÉ SOCIALE\n━━━━━━━━━━━━━\n";
  SOCIAL.forEach(s => t += s.s + " — " + s.n + "\n→ " + s.i + "\n\n");
  t += "🚨 SUIVI EN DIRECT\n━━━━━━━━━━━━━\nPendant les matchs, tu reçois une alerte si l'écart se creuse, si c'est serré en fin de match, ou si un joueur de ton côté se blesse. Tu reçois aussi le résultat final.\n\n";
  t += "💼 RÈGLES DE BANKROLL\n━━━━━━━━━━━━━\n2% par pari sûr, 1% sur les risqués, JAMAIS plus de 5% au total.\n\nAucun pick n'est garanti — mais chaque choix est expliqué. 18+ · Misez responsable.";
  return t;
}

function formatTeaser() {
  const meilleur = GAMES.map(g => ({ g, c: choixDuMatch(g) })).filter(x => x.c.q === "bon" && x.c.cote)[0];
  let t = "💰 CA$HLINE — LE PICK DU JOUR (APERÇU) 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n";
  if (meilleur) t += "🏆 " + meilleur.g.match + " → le bot choisit : " + meilleur.c.label + " — cote " + fc(meilleur.c.cote) + "\n📖 " + meilleur.c.t + "\n\n";
  t += "👑 Les MEMBRES VIP reçoivent les choix pour CHAQUE match, les absences, les alertes en direct pis le bilan du soir.\n📩 Pour rejoindre le VIP : écris au bot.\n\nAucun pick n'est garanti. 18+ · Misez responsable.";
  return t;
}

function formatBilan() {
  const total = STATS.gagnes + STATS.perdus;
  const taux = total ? Math.round(STATS.gagnes / total * 100) : 0;
  return "🌙 CA$HLINE — C'EST TOUT POUR AUJOURD'HUI\n━━━━━━━━━━━━━\n\n📈 Bilan du club : ✅ " + STATS.gagnes + " · ❌ " + STATS.perdus + " · 🎯 " + taux + "%\n\n💪 Demain 9h : nouvelle analyse automatique.\n💼 2% par pari · jamais 5%+\n\nMerci d'être dans le club 💰\n18+ · Misez responsable";
}

function signalCollecte(avance, retard, tempsEcoule, tempsTotal) {
  const diff = avance - retard, pct = tempsEcoule / tempsTotal;
  if (diff <= 0) return "GARDE — tu perds ou c'est égal; collecter récupère un peu au lieu de rien.";
  if (pct >= 0.75 && diff >= 1) return "RETIRE MAINTENANT ✅ — 75% du match écoulé, avance de " + diff + ". Verrouille le gain.";
  if (pct >= 0.6 && diff >= 2) return "RETIRE MAINTENANT ✅ — avance de " + diff + " à " + Math.round(pct*100) + "%. Attendre expose au retour.";
  if (pct < 0.5) return "GARDE — trop tôt (" + Math.round(pct*100) + "% du match).";
  return "GARDE — avance pas assez confortable. Surveille 15 minutes.";
}

// ===== L'API =====
app.get("/api/games", (req, res) => res.json(GAMES));
app.get("/api/props", (req, res) => res.json(PROPS));
app.get("/api/news", (req, res) => res.json(NEWS));
app.get("/api/social", (req, res) => res.json(SOCIAL));
app.get("/api/multis", (req, res) => res.json(MULTIS));
app.get("/api/stats", (req, res) => res.json(STATS));
app.get("/api/reponses", (req, res) => res.send(lesReponses()));
app.get("/api/ping", (req, res) => res.send("pong"));
app.post("/api/envoyer", async (req, res) => {
  await sendLong(CANAL_VIP, formatPicks());
  marquerSlot();
  res.json({ ok: true });
});

// ===== LES AUTOMATISMES =====
cron.schedule("0 9 * * *", async () => {
  await rafraichirTout();
  await sendLong(CANAL_VIP, formatPicks());
  await sendLong(CANAL, formatTeaser());
  marquerSlot();
}, { timezone: "America/Toronto" });

cron.schedule("0 13-22 * * *", async () => {
  if (dejaEnvoye()) { console.log("⏭️ Envoi bloqué — créneau " + slotActuel()); return; }
  await rafraichirTout();
  await sendLong(CANAL_VIP, lesReponses());
  await sendLong(CANAL, formatTeaser());
  marquerSlot();
  console.log("✅ Diffusion du créneau " + slotActuel());
}, { timezone: "America/Toronto" });

cron.schedule("30 22 * * *", () => {
  sendLong(CANAL_VIP, formatBilan());
  sendLong(CANAL, formatBilan());
  marquerSlot();
}, { timezone: "America/Toronto" });

// Le suivi en direct — toutes les 3 minutes, n'envoie que des alertes
setInterval(() => verifierEnDirect().catch(e => console.log("Direct:", e.message)), 3 * 60 * 1000);

if (SITE_URL) setInterval(() => fetch(SITE_URL + "/api/ping").catch(() => {}), 600000);

// ===== LE MESSAGER =====
bot.on("message", (msg) => {
  try {
    if (msg.chat.type !== "private") return;
    const t = msg.text;

    if (t.toLowerCase() === "/start") {
      bot.sendMessage(msg.chat.id, "💰 Bienvenue au CA$HLINE\n\nChaque jour : les matchs d'AUJOURD'HUI seulement.\n🏆 9h : l'analyse complète avec les absences\n📋 13h à 22h : les réponses à chaque heure\n🚨 Pendant les matchs : alertes en direct\n🌙 22h30 : le bilan\n\n💼 2% par pari · jamais 5%+\nÉcris 'picks' pour les choix. 18+");
      return;
    }

    if (t.toLowerCase().startsWith("#gagne")) {
      STATS.gagnes++; sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "✅ Enregistré ! Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#perdu")) {
      STATS.perdus++; sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "❌ Enregistré. Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#stats")) {
      bot.sendMessage(msg.chat.id, "📊 BILAN DU CLUB\n\n✅ " + STATS.gagnes + " gagnés\n❌ " + STATS.perdus + " perdus\n🎯 " + (STATS.gagnes + STATS.perdus ? Math.round(STATS.gagnes/(STATS.gagnes+STATS.perdus)*100) : 0) + "% de réussite");
    } else if (t.toLowerCase().startsWith("#suivi")) {
      const enc = GAMES.filter(g => g.etat === "in");
      if (!enc.length) { bot.sendMessage(msg.chat.id, "Aucun match en cours."); return; }
      bot.sendMessage(msg.chat.id, "📡 SUIVI\n\n" + enc.map(g => "• " + g.match + " — " + (SUIVI[g.espnId] ? SUIVI[g.espnId].pick : "?")).join("\n"));
    } else if (t.toLowerCase().startsWith("#alerte ")) {
      sendLong(CANAL_VIP, "🚨 ALERTE VIP 🚨\n\n" + t.replace(/^#alerte /i, "").trim() + "\n\n— Ca$hLine");
      bot.sendMessage(msg.chat.id, "✅ Alerte publiée dans le VIP.");
    } else if (t.toLowerCase().startsWith("#social ")) {
      sendLong(CANAL_VIP, "📱 SIGNAL SOCIAL\n\n" + t.replace(/^#social /i, "").trim() + "\n\n— La veillé Ca$hLine");
      bot.sendMessage(msg.chat.id, "✅ Signal social publié dans le VIP.");
    } else if (t.toLowerCase().startsWith("#collecte ")) {
      const n = t.replace(/^#collecte /i, "").trim().split(/[\s-:]+/).map(Number).filter(x => !isNaN(x));
      if (n.length < 4) { bot.sendMessage(msg.chat.id, "Format: #collecte monScore adverse tempsÉcoulé tempsTotal"); return; }
      bot.sendMessage(msg.chat.id, "📡 SIGNAL DE COLLECTE\n\n" + signalCollecte(n[0], n[1], n[2], n[3]) + "\n\n💡 Copie pis envoie à ton monde.");
    } else if (t.toLowerCase().startsWith("#bilan")) {
      sendLong(CANAL_VIP, formatBilan()); sendLong(CANAL, formatBilan());
      marquerSlot();
      bot.sendMessage(msg.chat.id, "✅ Bilans publiés dans les deux canaux.");
    } else if (t.toLowerCase().startsWith("#vip")) {
      sendLong(CANAL_VIP, formatPicks());
      marquerSlot();
      bot.sendMessage(msg.chat.id, "✅ Les choix du bot publiés dans le VIP.");
    } else if (t.toLowerCase().startsWith("#teaser")) {
      sendLong(CANAL, formatTeaser());
      bot.sendMessage(msg.chat.id, "✅ Aperçu publié dans le canal public.");
    } else if (t.toLowerCase().startsWith("#reponses")) {
      sendLong(CANAL_VIP, lesReponses());
      marquerSlot();
      bot.sendMessage(msg.chat.id, "✅ Les réponses du jour publiées dans le VIP.");
    } else if (t.toLowerCase().includes("picks") || t.toLowerCase().includes("catalogue")) {
      sendLong(msg.chat.id, formatPicks());
    } else if (t.toLowerCase().includes("news") || t.toLowerCase().includes("blessure") || t.toLowerCase().includes("social")) {
      sendLong(msg.chat.id, "📰 NEWS\n\n" + NEWS.map(n => n.s + " — " + n.n).join("\n") + "\n\n📱 SOCIAL\n" + SOCIAL.map(s => s.s + " — " + s.n).join("\n"));
    } else {
      const v = verdictPourSimple(t);
      if (v) sendLong(msg.chat.id, v);
      else bot.sendMessage(msg.chat.id, "💰 Ca$hLine\n\n'picks' — les choix du bot\n'#reponses' — les réponses de tous les matchs\n'#suivi' — les matchs en cours\n'#collecte 3 1 48 60' — retire maintenant?\n'#gagne' / '#perdu' / '#stats'\n🔮 Une équipe (ex: Lakers) — le verdict");
    }
  } catch (e) { console.log("Erreur message:", e.message); }
});

function verdictPourSimple(texte) {
  const t = texte.toLowerCase();
  for (const g of GAMES) {
    const mots = g.match.toLowerCase().split(" vs ")[0];
    if (mots.length > 2 && t.includes(mots)) {
      const c = choixDuMatch(g);
      return "🔮 VERDICT — " + g.match + " (" + g.heure + ")\n\nLE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n\n" + (c.q === "bon" ? "✅ BON PARI — " : "⚠️ PARI RISQUÉ — ") + c.t;
    }
  }
  return null;
}

// ===== DÉMARRAGE — AUCUN ENVOI ICI =====
(async () => {
  await rafraichirTout();
  console.log("🤖 Ca$hLine en ligne — suivi en direct actif · aucun envoi au démarrage");
})();
app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

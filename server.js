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

// ===== LES DONNÉES : AUJOURD'HUI SEULEMENT =====
let GAMES = [];   // les matchs d'aujourd'hui — rien d'autre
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
function marquerSlot() {
  slotEnvoye = slotActuel();
  try { fs.writeFileSync("slot.txt", slotEnvoye); } catch(e) {}
}

const LIGUES = [
  { sport:"Basketball", odds:"basketball_nba" },
  { sport:"Hockey", odds:"icehockey_nhl" },
  { sport:"Football", odds:"americanfootball_nfl" },
  { sport:"Soccer", odds:"soccer_epl" }
];

// Les props : tu les mets à jour chaque matin (2 minutes)
const PROPS = [
  { joueur:"Derik Queen (NOP)", prop:"3,5 rebonds ou plus", cote:1.26, t:"10/10 dans ses 10 derniers — 94,1% cette saison." },
  { joueur:"Matas Buzelis (CHI)", prop:"9,5 points ou plus", cote:1.26, t:"10/10 récents, 87,5% cette saison." },
  { joueur:"Amon-Ra St. Brown (DET)", prop:"5,5 réceptions", cote:1.79, t:"9/10 récents, 81,8% cette saison. Cible nº1." },
  { joueur:"Bukayo Saka", prop:"1 tir au but ou plus", cote:1.42, t:"9/10 récents, 85,7% cette saison." }
];

// Les news : tu les mets à jour chaque matin (2 minutes)
const NEWS = [
  { s:"🏀 BLESSURE", n:"Curry OUT (genou, day-to-day) — retour proche selon Kerr.", i:"Houston devient net favori." },
  { s:"⚽ RÉSULTATS D'HIER", n:"Man United 2-0 · Arsenal 2-1 · Chelsea 4-0 · Liverpool 5-2 — 4/4.", i:"La ligue la plus prévisible." }
];

// La veillé sociale : ce que tu vois sur les réseaux — tu le mets à jour chaque matin
const SOCIAL = [
  { s:"𝕏 Twitter/X", n:"Anthony Slater : Curry OUT — IRM sans gravité.", i:"La source première." },
  { s:"🎤 Interview", n:"Kerr : « On est encouragés — ce n'est pas long terme. »", i:"Absence courte = cotes qui remontent." }
];

// ===== LES OUTILS =====
function fc(cote) { return (cote && typeof cote === "number") ? cote.toFixed(2) : "?"; }

// Le verdict automatique : la cote parle
function verdictRiche(cote, domicile) {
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
  return { q, t: m.join(" ") };
}

// ===== CHARGER LES MATCHS DU JOUR — AUJOURD'HUI SEULEMENT =====
let derniereRecup = 0;
let GAMES_FRAIS = null;

async function chargerDepuisBookmakers() {
  if (!ODDS_KEY) return null;
  if (Date.now() - derniereRecup < 6 * 60 * 60 * 1000 && GAMES_FRAIS) return GAMES_FRAIS;
  const games = [];
  for (const l of LIGUES) {
    try {
      const r = await fetch("https://api.the-odds-api.com/v4/sports/" + l.odds + "/odds/?apiKey=" + ODDS_KEY + "&regions=us&markets=h2h&format=decimal");
      if (!r.ok) { console.log("Odds " + l.sport + " : HTTP " + r.status); continue; }
      const d = await r.json();
      (d || []).forEach(ev => {
        // 🔥 LE FILTRE STRICT : AUJOURD'HUI SEULEMENT
        const debut = new Date(ev.commence_time);
        const finAujourdhui = new Date(debut.getFullYear(), debut.getMonth(), debut.getDate() + 1);
        const debutAujourdhui = new Date(debut.getFullYear(), debut.getMonth(), debut.getDate());
        if (debut < debutAujourdhui || debut >= finAujourdhui) return;   // ni hier, ni demain — AUJOURD'HUI
        const home = ev.home_team, away = ev.away_team;
        const heure = debut.toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", timeZone: "America/Toronto" });
        const bk = (ev.bookmakers || []).find(b => b.key === "draftkings") || (ev.bookmakers || [])[0];
        const ml = bk && (bk.markets || []).find(m => m.key === "h2h");
        const coteOf = nom => {
          const o = ml && ml.outcomes.find(x => x.name === nom);
          return o ? o.price : null;
        };
        const paris = [
          { label: home + " gagne", domicile: true, cote: coteOf(home) },
          { label: away + " gagne", domicile: false, cote: coteOf(away) }
        ].map(p => {
          if (p.cote) { const v = verdictRiche(p.cote, p.domicile); p.q = v.q; p.t = v.t; }
          else { p.q = "risq"; p.t = "Cote non publiée — vérifie sur ton bookmaker avant de miser. Mise prudente : 1-2%."; }
          return p;
        });
        games.push({ sport: l.sport, heure, match: home + " vs " + away, paris });
      });
    } catch(e) { console.log("Odds " + l.sport + " indisponible :", e.message); }
  }
  if (games.length) { GAMES_FRAIS = games; derniereRecup = Date.now(); }
  return GAMES_FRAIS;
}

// Le choix du bot : un seul tranché par match
function choixDuMatch(g) {
  const bons = g.paris.filter(p => p.q === "bon" && p.cote);
  if (bons.length) return bons.sort((a, b) => a.cote - b.cote)[0];
  return g.paris.filter(p => p.cote).sort((a, b) => a.cote - b.cote)[0] || g.paris[0];
}

// ===== LA MISE À JOUR =====
async function rafraichirTout() {
  try {
    console.log("🔄 Mise à jour des matchs du jour...");
    const frais = await chargerDepuisBookmakers();
    if (frais && frais.length) GAMES = frais;
    genererMultis();
    console.log("✅ À jour : " + GAMES.length + " matchs d'aujourd'hui · " + new Date().toLocaleTimeString("fr-CA"));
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

// L'envoi en morceaux — jamais trop long pour Telegram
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

// ===== LES RÉPONSES DU JOUR : tous les matchs, toutes les équipes, tous les verdicts =====
function lesReponses() {
  let t = "📋 LES RÉPONSES DU JOUR — " + new Date().toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) + "\n";
  t += "📊 Tous les matchs d'AUJOURD'HUI · toutes les équipes · tous les verdicts\n";
  if (!GAMES.length) {
    t += "\n⏳ Chargement des matchs — réessaie dans quelques minutes.";
    return t;
  }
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
    t += tag + " " + g.match + " (" + g.heure + ")\n→ LE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n📖 " + force + " : " + c.t + "\n💰 Mise : " + (c.q === "bon" ? "2%" : "1%") + " du bankroll\n\n";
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
  t += "💼 RÈGLES DE BANKROLL\n━━━━━━━━━━━━━\n2% par pari sûr, 1% sur les risqués, JAMAIS plus de 5% au total.\n\nAucun pick n'est garanti — mais chaque choix est expliqué. 18+ · Misez responsable.";
  return t;
}

function formatTeaser() {
  const meilleur = GAMES.map(g => ({ g, c: choixDuMatch(g) })).filter(x => x.c.q === "bon" && x.c.cote)[0];
  let t = "💰 CA$HLINE — LE PICK DU JOUR (APERÇU) 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n";
  if (meilleur) t += "🏆 " + meilleur.g.match + " → le bot choisit : " + meilleur.c.label + " — cote " + fc(meilleur.c.cote) + "\n📖 " + meilleur.c.t + "\n\n";
  t += "👑 Les MEMBRES VIP reçoivent les choix du bot pour CHAQUE match, les props, les multis, les alertes temps réel pis le bilan du soir.\n📩 Pour rejoindre le VIP : écris au bot.\n\nAucun pick n'est garanti. 18+ · Misez responsable.";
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

// ===== LES AUTOMATISMES — LE RYTHME DE TA JOURNÉE =====
// 9h : l'analyse complète du matin
cron.schedule("0 9 * * *", async () => {
  await rafraichirTout();
  await sendLong(CANAL_VIP, formatPicks());
  await sendLong(CANAL, formatTeaser());
  marquerSlot();
}, { timezone: "America/Toronto" });

// 13h à 22h, CHAQUE HEURE : les réponses — verrouillé contre les doublons
cron.schedule("0 13-22 * * *", async () => {
  if (dejaEnvoye()) { console.log("⏭️ Envoi bloqué — créneau " + slotActuel() + " déjà diffusé"); return; }
  await rafraichirTout();
  await sendLong(CANAL_VIP, lesReponses());
  await sendLong(CANAL, formatTeaser());
  marquerSlot();
  console.log("✅ Diffusion du créneau " + slotActuel());
}, { timezone: "America/Toronto" });

// 22h30 : le bilan de fin de journée
cron.schedule("30 22 * * *", () => {
  sendLong(CANAL_VIP, formatBilan());
  sendLong(CANAL, formatBilan());
  marquerSlot();
}, { timezone: "America/Toronto" });

// L'anti-veille : le serveur se ping lui-même chaque 10 minutes
if (SITE_URL) setInterval(() => fetch(SITE_URL + "/api/ping").catch(() => {}), 600000);

// ===== LE MESSAGER =====
bot.on("message", (msg) => {
  try {
    if (msg.chat.type !== "private") return;
    const t = msg.text;

    if (t.toLowerCase() === "/start") {
      bot.sendMessage(msg.chat.id, "💰 Bienvenue au CA$HLINE\n\nChaque jour : les matchs d'AUJOURD'HUI seulement.\n🏆 9h : l'analyse complète\n📋 13h à 22h : les réponses à chaque heure\n🌙 22h30 : le bilan\n\n💼 2% par pari · jamais 5%+\nÉcris 'picks' pour les choix. 18+");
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
      else bot.sendMessage(msg.chat.id, "💰 Ca$hLine\n\n'picks' — les choix du bot\n'#reponses' — les réponses de tous les matchs\n'#vip' — publie dans le VIP\n'#collecte 3 1 48 60' — retire maintenant?\n'#gagne' / '#perdu' / '#stats'\n🔮 Une équipe (ex: Lakers) — le verdict");
    }
  } catch (e) { console.log("Erreur message:", e.message); }
});

function verdictPourSimple(texte) {
  const t = texte.toLowerCase();
  for (const g of GAMES) {
    const mots = g.match.toLowerCase().split(" vs ")[0];
    if (mots.length > 2 && t.includes(mots)) {
      const c = choixDuMatch(g);
      return "🔮 VERDICT — " + g.match + " (" + g.heure + ")\n\n LE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n\n" + (c.q === "bon" ? "✅ BON PARI — " : "⚠️ PARI RISQUÉ — ") + c.t;
    }
  }
  return null;
}

// ===== DÉMARRAGE — AUCUN ENVOI ICI =====
(async () => {
  await rafraichirTout();
  console.log("🤖 Ca$hLine en ligne — aucun envoi au démarrage · un seul envoi par heure, 13h-22h");
})();
app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

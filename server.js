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

// ===== LES DONNÉES VIVANTES =====
let GAMES = [];
let MULTIS = [];
let dernierCatalogue = [];
let STATS = { gagnes: 0, perdus: 0, historique: [] };
try { STATS = JSON.parse(fs.readFileSync("stats.json", "utf8")); } catch(e) {}
function sauverStats() { try { fs.writeFileSync("stats.json", JSON.stringify(STATS)); } catch(e) {} }

const LIGUES = [
  { sport:"Basketball", espn:"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard", odds:"basketball_nba" },
  { sport:"Hockey", espn:"https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard", odds:"icehockey_nhl" },
  { sport:"Football", espn:"https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard", odds:"americanfootball_nfl" },
  { sport:"Soccer", espn:"https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard", odds:"soccer_epl" }
];

const PROPS = [
  { joueur:"Derik Queen (NOP)", prop:"3,5 rebonds ou plus", cote:1.26, t:"10/10 dans ses 10 derniers matchs — a dépassé cette ligne CHAQUE fois. 94,1% cette saison." },
  { joueur:"Matas Buzelis (CHI)", prop:"9,5 points ou plus", cote:1.26, t:"10/10 récents, 87,5% cette saison." },
  { joueur:"Derrick White (BOS)", prop:"9,5 points ou plus", cote:1.25, t:"10/10 récents, 77,4% cette saison. Boston en feu." },
  { joueur:"Amon-Ra St. Brown (DET)", prop:"5,5 réceptions", cote:1.79, t:"9/10 récents, 81,8% cette saison. Cible nº1." },
  { joueur:"Bukayo Saka", prop:"1 tir au but ou plus", cote:1.42, t:"9/10 récents, 85,7% cette saison." }
];

const NEWS = [
  { s:"🏀 BLESSURE", n:"Curry OUT (genou, day-to-day) — n'a pas voyagé. Kerr : retour proche.", i:"Houston devient net favori ce soir." },
  { s:"🏀 MOUVEMENT D'ARGENT", n:"Chicago : 11% des billets mais 62% de l'argent réel.", i:"Le genre d'écart qui précède une surprise." },
  { s:"⚽ RÉSULTATS D'HIER", n:"Man United 2-0 · Arsenal 2-1 · Chelsea 4-0 · Liverpool 5-2 — 4/4.", i:"La ligue la plus prévisible." },
  { s:"🏒 RÉSULTATS D'HIER", n:"Oilers 4-1 Bruins · Capitals 4-2 Islanders.", i:"Formes confirmées." }
];

const SOCIAL = [
  { s:"𝕏 Twitter/X", n:"Anthony Slater : Curry officiellement OUT — IRM sans gravité.", i:"La source première, avant les sites officiels." },
  { s:"🎤 Interview", n:"Steve Kerr : « On est encouragés — ce n'est pas long terme. »", i:"Un entraîneur qui minimise = absence courte." },
  { s:"📱 Instagram", n:"Podziemski dévoile le message de Curry au vestiaire — moral au beau fixe.", i:"Une équipe qui croit, pas une qui panique." }
];

// ===== LES OUTILS =====
function fc(cote) { return (cote && typeof cote === "number") ? cote.toFixed(2) : "?"; }

// L'étiquette du jour : Aujourd'hui / Demain / le nom du jour
function etiqueteJour(dateEv) {
  const aujourdhui = new Date();
  const d = new Date(dateEv);
  const diffJours = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate())) / 86400000);
  if (diffJours === 0) return "Aujourd'hui";
  if (diffJours === 1) return "Demain";
  return d.toLocaleDateString("fr-CA", { weekday: "long" });
}

function verdictAuto(cote) {
  const prob = Math.round(100 / cote);
  if (cote <= 1.6) return { q:"bon", t:"Le marché voit un favori clair (cote " + cote.toFixed(2) + " — environ " + prob + "% implicite). Cote courte = risque faible. Mise : 2% du bankroll." };
  if (cote <= 3.0) return { q:"risq", t:"Match équilibré selon le marché (cote " + cote.toFixed(2) + " — environ " + prob + "% implicite). Mise réduite de 1%." };
  return { q:"mauv", t:"Underdog au marché (cote " + cote.toFixed(2) + " — environ " + prob + "% implicite). Réservé aux chasseurs de value." };
}

async function chargerMatchs() {
  const games = [];
  for (const l of LIGUES) {
    try {
      const r = await fetch(l.espn);
      const d = await r.json();
      (d.events || []).slice(0, 12).forEach(ev => {
        const comp = ev.competitions[0];
        const home = comp.competitors.find(c => c.homeAway === "home");
        const away = comp.competitors.find(c => c.homeAway === "away");
        if (!home || !away) return;
        const heure = new Date(ev.date).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", timeZone: "America/Toronto" });
        const jour = etiqueteJour(ev.date);
        const odds = (comp.odds || [])[0];
        const ligne = odds ? (odds.details || "") : "";
        const total = odds && odds.overUnder ? odds.overUnder : "";
        const bilanOf = c => (c.records && c.records[0] && c.records[0].summary) ? c.records[0].summary : "";
        games.push({
          sport: l.sport, heure, jour, ligne, total,
          match: home.team.displayName + " vs " + away.team.displayName,
          paris: [
            { label: home.team.displayName + " gagne", equipe: home.team.displayName, domicile: true, cote: null, q: null, t: "" },
            (l.sport === "Soccer" ? { label: "Match nul", equipe: "nul", domicile: false, cote: null, q: null, t: "" } : null),
            { label: away.team.displayName + " gagne", equipe: away.team.displayName, domicile: false, cote: null, q: null, t: "" }
          ].filter(Boolean).map(p => {
            p.bilanEq = bilanOf(p.domicile ? home : away);
            p.bilanAdv = bilanOf(p.domicile ? away : home);
            return p;
          })
        });
      });
    } catch(e) { console.log("ESPN " + l.sport + " indisponible :", e.message); }
  }
  return games;
}

async function chargerCotes() {
  if (!ODDS_KEY) return {};
  const cotes = {};
  for (const l of LIGUES) {
    try {
      const r = await fetch("https://api.the-odds-api.com/v4/sports/" + l.odds + "/odds/?apiKey=" + ODDS_KEY + "&regions=us&markets=h2h&format=decimal");
      if (!r.ok) continue;
      const d = await r.json();
      (d || []).forEach(ev => {
        const bk = (ev.bookmakers || []).find(b => b.key === "draftkings") || (ev.bookmakers || [])[0];
        const mk = bk && (bk.markets || []).find(m => m.key === "h2h");
        if (mk) mk.outcomes.forEach(o => { cotes[o.name.toLowerCase()] = o.price; });
      });
    } catch(e) { console.log("Odds " + l.sport + " indisponible :", e.message); }
  }
  return cotes;
}

async function rafraichirTout() {
  try {
    const premiere = !empreintePrecedente;
    const avant = GAMES.map(g => ({ match: g.match, cotes: g.paris.map(p => p.cote || null) }));
    console.log("🔄 Mise à jour des données...");
    const nouveaux = await chargerMatchs();
    if (nouveaux.length) GAMES = nouveaux;
    const cotes = await chargerCotes();
    GAMES.forEach(g => g.paris.forEach(p => {
      if (p.label === "Match nul") { p.q = "risq"; p.t = "Le nul : toujours imprévisible. Mise réduite si tu la joues."; return; }
      const nom = p.equipe.toLowerCase();
      const c = cotes[nom];
      if (c) { p.cote = c; const v = verdictAuto(c); p.q = v.q; p.t = v.t; }
      else { p.q = p.q || "risq"; p.t = p.t || ((p.domicile ? p.equipe + " reçoit à domicile" : p.equipe + " joue à l'extérieur") + (p.bilanEq ? " — bilan : " + p.bilanEq : "") + ". Cote pas encore publiée : vérifie chez ton bookmaker. Mise prudente : 1-2%."); }
    }));
    genererMultis();
    console.log("✅ Données à jour : " + GAMES.length + " matchs · " + new Date().toLocaleTimeString("fr-CA"));

    if (!premiere) {
      const changements = [];
      const avantMap = new Map(avant.map(x => [x.match, x.cotes]));
      GAMES.forEach(g => {
        if (!avantMap.has(g.match)) changements.push("🆕 Nouveau match : " + g.match + " (" + g.jour + " " + g.heure + ")");
        else {
          const anciennesCotes = avantMap.get(g.match);
          g.paris.forEach((p, i) => {
            const ancienne = anciennesCotes[i];
            if (ancienne && p.cote && Math.abs(p.cote - ancienne) / ancienne > 0.05) {
              changements.push("📈 Cote bougée : " + g.match + " — " + p.label + " : " + fc(ancienne) + " → " + fc(p.cote));
            }
          });
        }
      });
      avant.forEach(x => { if (!GAMES.some(g => g.match === x.match)) changements.push("🗑️ Match terminé : " + x.match); });

      const heure = new Date().getHours();
      if (changements.length && heure >= 10 && heure <= 22) {
        sendLong(CANAL_VIP, "⚡ MISE À JOUR EN DIRECT — " + new Date().toLocaleTimeString("fr-CA") + "\n\n" +
          changements.slice(0, 10).join("\n") + "\n\nÉcris 'picks' au bot pour l'analyse complète.");
      }
    }
    empreintePrecedente = Date.now().toString();
  } catch(e) { console.log("Erreur mise à jour :", e.message); }
}
let empreintePrecedente = "";

function genererMultis() {
  const bons = GAMES.flatMap(g => g.paris.filter(p => p.q === "bon" && p.cote).map(p => ({ ...p, match: g.match, jour: g.jour })));
  const mauvais = GAMES.flatMap(g => g.paris.filter(p => p.q === "mauv" && p.cote).map(p => ({ ...p, match: g.match })));
  bons.sort((a, b) => a.cote - b.cote);
  const m = [];
  if (bons.length >= 2) m.push({ nom:"Multi sécurisé — les favoris les plus solides", note:"Les favoris les plus clairs du marché.",
    legs: bons.slice(0, Math.min(3, bons.length)).map(p => ({ label: p.match + " — " + p.label, cote: p.cote })) });
  if (mauvais.length >= 2) m.push({ nom:"Multi risqué — le rêve à grosse cote", note:"Le billet de loterie du jour — mise minimale.",
    legs: mauvais.slice(0, Math.min(3, mauvais.length)).map(p => ({ label: p.match + " — " + p.label, cote: p.cote })) });
  if (PROPS.length >= 2) m.push({ nom:"Multi props — les stats les plus fiables", note:"Les trois meilleures stats de joueurs du jour.",
    legs: PROPS.slice(0, 3).map(p => ({ label: p.joueur + " — " + p.prop, cote: p.cote })) });
  MULTIS = m;
}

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

function choixDuMatch(g) {
  const nonNul = g.paris.filter(p => p.label !== "Match nul");
  const bons = nonNul.filter(p => p.q === "bon");
  return bons.sort((a, b) => (a.cote||9) - (b.cote||9))[0] || nonNul.filter(p => p.cote).sort((a, b) => a.cote - b.cote)[0] || nonNul[0];
}

function catalogueComplet() {
  let t = "📋 CATALOGUE — LES CHOIX DU BOT (" + GAMES.length + " matchs)\n";
  dernierCatalogue = [];
  let jourAffiche = "";
  GAMES.forEach(g => {
    if (g.jour !== jourAffiche) { jourAffiche = g.jour; t += "\n— " + jourAffiche.toUpperCase() + " —\n"; }
    const c = choixDuMatch(g);
    dernierCatalogue.push({ label: g.match + " → " + c.label, cote: c.cote, jour: g.jour });
    t += g.match + " (" + g.heure + ") → " + c.label + " (" + fc(c.cote) + ")\n";
  });
  t += "\nÉcris cl: 1 3 5 pour publier ces matchs dans le canal.";
  return t;
}

function formatNews() {
  return "📰 ACTUALITÉS CA$HLINE — " + new Date().toLocaleDateString("fr-CA") + "\n\n" +
    NEWS.map(n => n.s + "\n" + n.n + "\n→ " + n.i + "\n").join("\n") +
    "\n📱 LA VEILLÉ SOCIALE\n━━━━━━━━━━━━━\n" +
    SOCIAL.map(s => s.s + "\n" + s.n + "\n→ " + s.i + "\n").join("\n");
}

function formatSelection(legs) {
  return "💰 CA$HLINE — PICKS DU JOUR 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n" +
    legs.map((l, i) => (i + 1) + ". " + l.label + " — cote " + fc(l.cote)).join("\n") +
    "\n\n💼 2% du bankroll par pari, max 5%.\nAucun pick garanti. 18+";
}

// ===== LE MESSAGE : AUJOURD'HUI D'ABORD, PIS LA SEMAINE APRÈS =====
function formatPicks() {
  const aujourdhui = GAMES.filter(g => g.jour === "Aujourd'hui");
  const aVenir = GAMES.filter(g => g.jour !== "Aujourd'hui");

  let t = "💰👑 CA$HLINE VIP — LES CHOIX DU BOT 💰👑\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n";
  t += "📊 Données en direct · mise à jour chaque heure\n\n";

  t += "🎯 LES MATCHS D'AUJOURD'HUI — PARIABLES MAINTENANT\n━━━━━━━━━━━━━\n";
  if (aujourdhui.length) {
    aujourdhui.forEach(g => {
      const c = choixDuMatch(g);
      const tag = c.q === "bon" ? "✅" : "⚠️";
      t += tag + " " + g.match + " (" + g.heure + ")\n→ LE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n📖 " + c.t + "\n💰 Mise : " + (c.q === "bon" ? "2%" : "1%") + " du bankroll\n\n";
    });
  } else {
    t += "Aucun match aujourd'hui dans les ligues couvertes — les gros slates arrivent en fin de semaine.\n\n";
  }

  t += "📅 CETTE SEMAINE — POUR TON PLANNING\n━━━━━━━━━━━━━\n";
  if (aVenir.length) {
    let jourAffiche = "";
    aVenir.forEach(g => {
      if (g.jour !== jourAffiche) { jourAffiche = g.jour; t += "\n📌 " + jourAffiche.toUpperCase() + " :\n"; }
      const c = choixDuMatch(g);
      t += "• " + g.match + " (" + g.heure + ") → le bot penche : " + c.label + " (" + fc(c.cote) + ")\n";
    });
    t += "\n⚠️ Les picks des matchs à venir seront confirmés le matin même — la forme pis les blessures peuvent changer d'ici là.\n\n";
  } else {
    t += "Rien de planifié pour les prochains jours dans les données actuelles.\n\n";
  }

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
  const aujourdhui = GAMES.filter(g => g.jour === "Aujourd'hui");
  const meilleur = aujourdhui.map(g => ({ g, c: choixDuMatch(g) })).filter(x => x.c.q === "bon")[0]
    || GAMES.map(g => ({ g, c: choixDuMatch(g) })).filter(x => x.c.q === "bon")[0];
  let t = "💰 CA$HLINE — LE PICK DU JOUR (APERÇU) 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n";
  if (meilleur) t += "🏆 " + meilleur.g.match + " (" + meilleur.g.jour + ") → le bot choisit : " + meilleur.c.label + " — cote " + fc(meilleur.c.cote) + "\n\n";
  t += "👑 Les MEMBRES VIP reçoivent TOUS les choix du bot :\n• Un choix tranché pour CHAQUE match\n• Les player props\n• Les multis du club calculés\n• Les alertes blessures en temps réel\n• Le bilan du soir 22h30\n\n📩 Pour rejoindre le VIP : écris au bot.\n\nAucun pick n'est garanti. 18+ · Misez responsable.";
  return t;
}

function formatBilanAuto() {
  const total = STATS.gagnes + STATS.perdus;
  const taux = total ? Math.round(STATS.gagnes / total * 100) : 0;
  return "🌙 CA$HLINE — C'EST TOUT POUR AUJOURD'HUI\n━━━━━━━━━━━━━\n\n📈 Bilan du club : ✅ " + STATS.gagnes + " · ❌ " + STATS.perdus + " · 🎯 " + taux + "%\n\n💪 Demain 9h : nouvelle analyse automatique.\n💼 2% par pari · jamais 5%+\n\nMerci d'être dans le club 💰\n18+ · Misez responsable";
}

function verdictPour(texte) {
  const t = texte.toLowerCase();
  for (const g of GAMES) {
    const mots = g.match.toLowerCase().split(" vs ")[0];
    if (mots.length > 2 && t.includes(mots)) {
      const c = choixDuMatch(g);
      return "🔮 VERDICT — " + g.match + " (" + g.jour + " " + g.heure + ")\n\n LE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n\n" + (c.q === "bon" ? "✅ BON PARI — " : "⚠️ PARI RISQUÉ — ") + c.t;
    }
  }
  return null;
}

// ===== L'API =====
app.get("/api/games", (req, res) => res.json(GAMES));
app.get("/api/props", (req, res) => res.json(PROPS));
app.get("/api/news", (req, res) => res.json(NEWS));
app.get("/api/social", (req, res) => res.json(SOCIAL));
app.get("/api/multis", (req, res) => res.json(MULTIS));
app.get("/api/stats", (req, res) => res.json(STATS));
app.get("/api/catalogue", (req, res) => res.json(dernierCatalogue));
app.get("/api/verdict", (req, res) => { const v = verdictPour(req.query.q || ""); res.json({ verdict: v || "Aucun verdict" }); });
app.post("/api/envoyer", async (req, res) => {
  await sendLong(CANAL_VIP, formatPicks());
  await sendLong(CANAL, formatTeaser());
  res.json({ ok: true });
});

// ===== LES AUTOMATISMES =====
cron.schedule("0 9 * * *", async () => {
  await rafraichirTout();
  await sendLong(CANAL_VIP, formatPicks());
  await sendLong(CANAL, formatTeaser());
}, { timezone: "America/Toronto" });

cron.schedule("0 * * * *", async () => { await rafraichirTout(); }, { timezone: "America/Toronto" });

cron.schedule("30 22 * * *", () => {
  sendLong(CANAL_VIP, formatBilanAuto());
  sendLong(CANAL, formatBilanAuto());
}, { timezone: "America/Toronto" });

if (SITE_URL) setInterval(() => fetch(SITE_URL).catch(() => {}), 600000);

// ===== LE MESSAGER =====
bot.on("message", (msg) => {
  try {
    if (msg.chat.type !== "private") return;
    const t = msg.text;

    if (t.toLowerCase() === "/start") {
      bot.sendMessage(msg.chat.id, "💰 Bienvenue au CA$HLINE\n\nChaque jour 9h : les matchs du jour PIS la planche de la semaine.\n\n💼 2% par pari · jamais 5%+\nÉcris 'picks' pour les choix. 18+");
      return;
    }

    if (t.toLowerCase().startsWith("#gagne")) {
      STATS.gagnes++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), r: "gagné" }); sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "✅ Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#perdu")) {
      STATS.perdus++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), r: "perdu" }); sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "❌ Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#stats")) {
      sendLong(msg.chat.id, "📊 BILAN DU CLUB\n\n✅ " + STATS.gagnes + " · ❌ " + STATS.perdus + " · 🎯 " + (STATS.gagnes + STATS.perdus ? Math.round(STATS.gagnes/(STATS.gagnes+STATS.perdus)*100) : 0) + "%");
    } else if (t.toLowerCase().startsWith("#alerte ")) {
      sendLong(CANAL_VIP, "🚨 ALERTE VIP 🚨\n\n" + t.replace(/^#alerte /i, "").trim());
      bot.sendMessage(msg.chat.id, "✅ Alerte publiée dans le VIP.");
    } else if (t.toLowerCase().startsWith("#social ")) {
      sendLong(CANAL_VIP, "📱 SIGNAL SOCIAL\n\n" + t.replace(/^#social /i, "").trim());
      bot.sendMessage(msg.chat.id, "✅ Signal social publié dans le VIP.");
    } else if (t.toLowerCase().startsWith("#collecte ")) {
      const n = t.replace(/^#collecte /i, "").trim().split(/[\s-:]+/).map(Number).filter(x => !isNaN(x));
      if (n.length < 4) { bot.sendMessage(msg.chat.id, "Format: #collecte monScore adverse tempsÉcoulé tempsTotal"); return; }
      const diff = n[0] - n[1], pct = n[2] / n[3];
      let sig;
      if (diff <= 0) sig = "GARDE — collecter maintenant récupère un peu au lieu de rien.";
      else if (pct >= 0.75 && diff >= 1) sig = "RETIRE MAINTENANT ✅ — 75% du match, avance de " + diff + ". Verrouille le gain.";
      else if (pct >= 0.6 && diff >= 2) sig = "RETIRE MAINTENANT ✅ — avance de " + diff + " à " + Math.round(pct*100) + "%. Attendre expose au retour.";
      else if (pct < 0.5) sig = "GARDE — trop tôt (" + Math.round(pct*100) + "% du match).";
      else sig = "GARDE — avance pas assez confortable. Surveille 15 minutes.";
      bot.sendMessage(msg.chat.id, "📡 SIGNAL DE COLLECTE\n\n" + sig);
    } else if (t.toLowerCase().startsWith("#bilan")) {
      sendLong(CANAL_VIP, formatBilanAuto()); sendLong(CANAL, formatBilanAuto());
      bot.sendMessage(msg.chat.id, "✅ Bilans publiés.");
    } else if (t.toLowerCase().startsWith("#vip")) {
      sendLong(CANAL_VIP, formatPicks());
      bot.sendMessage(msg.chat.id, "✅ Les choix du bot publiés dans le VIP.");
    } else if (t.toLowerCase().startsWith("#teaser")) {
      sendLong(CANAL, formatTeaser());
      bot.sendMessage(msg.chat.id, "✅ Aperçu publié dans le canal public.");
    } else if (t.toLowerCase().startsWith("#news")) {
      sendLong(CANAL_VIP, formatNews());
      bot.sendMessage(msg.chat.id, "✅ News publiées dans le VIP.");
    } else if (t.toLowerCase().startsWith("#tout")) {
      sendLong(CANAL_VIP, catalogueComplet());
      bot.sendMessage(msg.chat.id, "✅ Catalogue complet publié dans le VIP.");
    } else if (t.toLowerCase().startsWith("cl:")) {
      const nums = t.toLowerCase().replace("cl:", "").trim().split(/[\s,]+/).map(Number).filter(n => n >= 1 && n <= dernierCatalogue.length);
      if (!nums.length) { bot.sendMessage(msg.chat.id, "Écris par exemple: cl: 1 3 5"); return; }
      const legs = nums.map(n => dernierCatalogue[n - 1]).filter(Boolean);
      sendLong(CANAL_VIP, formatSelection(legs));
      bot.sendMessage(msg.chat.id, "✅ Publié dans le VIP :\n" + legs.map(l => "• " + l.label + " (" + fc(l.cote) + ")").join("\n"));
    } else if (t.toLowerCase().includes("catalogue")) {
      sendLong(msg.chat.id, catalogueComplet());
    } else if (t.toLowerCase().includes("news") || t.toLowerCase().includes("blessure") || t.toLowerCase().includes("social")) {
      sendLong(msg.chat.id, formatNews());
    } else {
      const v = verdictPour(t);
      if (v) sendLong(msg.chat.id, v);
      else bot.sendMessage(msg.chat.id, "💰 Ca$hLine\n\n'picks' — les choix du bot\n'#vip' — publie dans le VIP\n'#teaser' — publie l'aperçu\n'#collecte 3 1 48 60' — retire maintenant?\n'#gagne' / '#perdu' / '#stats'\n🔮 Une équipe (ex: Cavaliers) — le verdict");
    }
  } catch (e) { console.log("Erreur message:", e.message); }
});

// ===== DÉMARRAGE =====
(async () => {
  await rafraichirTout();
  await sendLong(CANAL_VIP, formatPicks());
  await sendLong(CANAL, formatTeaser());
  console.log("🤖 Ca$hLine en ligne — données en direct, matchs étiquetés par jour");
})();
app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

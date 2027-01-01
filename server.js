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

// ===== LES LIGUES SUR THE ODDS API =====
const LIGUES = [
  { sport:"Basketball", odds:"basketball_nba" },
  { sport:"Hockey", odds:"icehockey_nhl" },
  { sport:"Football", odds:"americanfootball_nfl" },
  { sport:"Soccer", odds:"soccer_epl" }
];

const PROPS = [
  { joueur:"Derik Queen (NOP)", prop:"3,5 rebonds ou plus", cote:1.26, t:"10/10 dans ses 10 derniers matchs — a dépassé cette ligne CHAQUE fois. 94,1% cette saison." },
  { joueur:"Matas Buzelis (CHI)", prop:"9,5 points ou plus", cote:1.26, t:"10/10 récents, 87,5% cette saison." },
  { joueur:"Derrick White (BOS)", prop:"9,5 points ou plus", cote:1.25, t:"10/10 récents, 77,4% cette saison. Boston en feu." },
  { joueur:"Amon-Ra St. Brown (DET)", prop:"5,5 réceptions", cote:1.79, t:"9/10 récents, 81,8% cette saison. Cible nº1." },
  { joueur:"Bukayo Saka", prop:"1 tir au but ou plus", cote:1.42, t:"9/10 récents, 85,7% cette saison. Arsenal domine la possession." }
];

const NEWS = [
  { s:"🏀 BLESSURE", n:"Curry OUT (genou, day-to-day) — retour proche selon Kerr.", i:"Houston devient net favori." },
  { s:"⚽ RÉSULTATS D'HIER", n:"Man United 2-0 · Arsenal 2-1 · Chelsea 4-0 · Liverpool 5-2 — 4/4.", i:"La ligue la plus prévisible." },
  { s:"🏒 RÉSULTATS D'HIER", n:"Oilers 4-1 Bruins · Capitals 4-2 Islanders.", i:"Formes confirmées." }
];

const SOCIAL = [
  { s:"𝕏 Twitter/X", n:"Anthony Slater : Curry OUT — IRM sans gravité, day-to-day.", i:"La source première." },
  { s:"🎤 Interview", n:"Kerr : « On est encouragés — ce n'est pas long terme. »", i:"Absence courte = cotes qui remontent." },
  { s:"📱 Instagram", n:"Podziemski : le message de Curry au vestiaire — moral au beau fixe.", i:"Une équipe qui croit." }
];

// ===== LES OUTILS =====
function fc(cote) { return (cote && typeof cote === "number") ? cote.toFixed(2) : "?"; }

function etiqueteJour(dateStr) {
  const d = new Date(dateStr), a = new Date();
  const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return "Demain";
  return d.toLocaleDateString("fr-CA", { weekday: "long" });
}

function verdictRiche(cote, domicile, ligne) {
  const prob = Math.round(100 / cote);
  const m = [];
  if (cote <= 1.6) m.push("Le marché voit un favori clair : cote " + cote.toFixed(2) + " = environ " + prob + "% implicite.");
  else if (cote <= 3.0) m.push("Cote " + cote.toFixed(2) + " = environ " + prob + "% implicite : le marché voit un match serré.");
  else m.push("Underdog : cote " + cote.toFixed(2) + " = environ " + prob + "% implicite.");
  m.push(domicile ? "Avantage du terrain." : "Il joue à l'extérieur — le déplacement pèse.");
  if (ligne) m.push("Ligne du marché : " + ligne + ".");
  let q;
  if (cote <= 1.6) { q = "bon"; m.push("✅ BON PARI — cote courte, risque faible. Mise : 2% du bankroll."); }
  else if (cote <= 3.0) { q = "risq"; m.push("⚠️ PARI RISQUÉ — les deux côtés ont de la valeur. Mise : 1%."); }
  else { q = "mauv"; m.push("❌ DÉCONSEILLÉ — perdant long terme, sauf value cachée."); }
  return { q, t: m.join(" ") };
}

// ===== CHARGER LES MATCHS + COTES DIRECTEMENT DES BOOKMAKERS (The Odds API) =====
let derniereRecup = 0;
let GAMES_FRAIS = null;

async function chargerDepuisBookmakers() {
  if (!ODDS_KEY) return null;
  if (Date.now() - derniereRecup < 3 * 60 * 60 * 1000 && GAMES_FRAIS) return GAMES_FRAIS; // cache 3h — crédits protégés
  const games = [];
  for (const l of LIGUES) {
    try {
      const r = await fetch("https://api.the-odds-api.com/v4/sports/" + l.odds + "/odds/?apiKey=" + ODDS_KEY + "&regions=us&markets=h2h,spreads,totals&format=decimal");
      if (!r.ok) { console.log("Odds " + l.sport + " : HTTP " + r.status); continue; }
      const d = await r.json();
      (d || []).forEach(ev => {
        const home = ev.home_team, away = ev.away_team;
        const heure = new Date(ev.commence_time).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", timeZone: "America/Toronto" });
        const jour = etiqueteJour(ev.commence_time);
        const bk = (ev.bookmakers || []).find(b => b.key === "draftkings") || (ev.bookmakers || [])[0];
        if (!bk) return;
        const ml = (bk.markets || []).find(m => m.key === "h2h");
        const sp = (bk.markets || []).find(m => m.key === "spreads");
        const tot = (bk.markets || []).find(m => m.key === "totals");
        const ligne = sp ? (sp.outcomes.find(o => o.name === home) ? home + " " + sp.outcomes.find(o => o.name === home).point : "") : "";
        const totalM = tot && tot.outcomes[0] ? tot.outcomes[0].point : "";
        const coteOf = nom => {
          const o = ml && ml.outcomes.find(x => x.name === nom);
          return o ? o.price : null;
        };
        const paris = [
          { label: home + " gagne", equipe: home, domicile: true, cote: coteOf(home) },
          (l.sport === "Soccer" ? { label: "Match nul", equipe: "nul", domicile: false, cote: coteOf("Draw") } : null),
          { label: away + " gagne", equipe: away, domicile: false, cote: coteOf(away) }
        ].filter(Boolean).map(p => {
          if (p.cote) { const v = verdictRiche(p.cote, p.domicile, ligne ? ligne : (totalM ? "total " + totalM : "")); p.q = v.q; p.t = v.t; }
          else { p.q = "risq"; p.t = "Cote non publiée chez ce bookmaker — vérifie sur ton bookmaker avant de miser. Mise prudente : 1-2%."; }
          return p;
        });
        games.push({ sport: l.sport, heure, jour, ligne, total: totalM, match: home + " vs " + away, paris });
      });
    } catch(e) { console.log("Odds " + l.sport + " indisponible :", e.message); }
  }
  if (games.length) { GAMES_FRAIS = games; derniereRecup = Date.now(); }
  return GAMES_FRAIS;
}

// ===== LE CHOIX DU BOT — un seul tranché par match =====
function choixDuMatch(g) {
  const nonNul = g.paris.filter(p => p.label !== "Match nul");
  const bons = nonNul.filter(p => p.q === "bon" && p.cote);
  if (bons.length) return bons.sort((a, b) => a.cote - b.cote)[0];
  return nonNul.sort((a, b) => (b.cote ? 0 : 1) - (a.cote ? 0 : 1) || (a.cote || 9) - (b.cote || 9))[0] || nonNul[0];
}

// ===== LA MISE À JOUR AUTOMATIQUE INTELLIGENTE =====
let empreintePrecedente = "";

async function rafraichirTout() {
  try {
    const premiere = !empreintePrecedente;
    const avant = GAMES.map(g => ({ match: g.match, cotes: g.paris.map(p => p.cote || null) }));
    console.log("🔄 Mise à jour des données...");
    const frais = await chargerDepuisBookmakers();
    if (frais && frais.length) GAMES = frais;
    GAMES.sort((a, b) => (a.jour === "Aujourd'hui" ? 0 : 1) - (b.jour === "Aujourd'hui" ? 0 : 1));
    genererMultis();
    console.log("✅ Données à jour : " + GAMES.length + " matchs · " + new Date().toLocaleTimeString("fr-CA"));

    if (!premiere) {
      const changements = [];
      const avantMap = new Map(avant.map(x => [x.match, x.cotes]));
      GAMES.forEach(g => {
        if (!avantMap.has(g.match)) changements.push("🆕 Nouveau match : " + g.match + " (" + g.jour + " " + g.heure + ")");
        else {
          const anciennes = avantMap.get(g.match);
          g.paris.forEach((p, i) => {
            const anc = anciennes[i];
            if (anc && p.cote && Math.abs(p.cote - anc) / anc > 0.05) {
              changements.push("📈 Cote bougée : " + g.match + " — " + p.label + " : " + fc(anc) + " → " + fc(p.cote));
            }
          });
        }
      });
      avant.forEach(x => { if (!GAMES.some(g => g.match === x.match)) changements.push("🗑️ Match terminé : " + x.match); });

      const h = new Date().getHours();
      if (changements.length && h >= 10 && h <= 22) {
        sendLong(CANAL_VIP, "⚡ MISE À JOUR EN DIRECT — " + new Date().toLocaleTimeString("fr-CA") + "\n\n" +
          changements.slice(0, 10).join("\n") + "\n\nÉcris 'picks' au bot pour l'analyse complète.");
      }
    }
    empreintePrecedente = Date.now().toString();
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

function formatPicks() {
  const aujourdhui = GAMES.filter(g => g.jour === "Aujourd'hui");
  const aVenir = GAMES.filter(g => g.jour !== "Aujourd'hui");

  let t = "💰👑 CA$HLINE VIP — LES CHOIX DU BOT 💰👑\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n";
  t += "📊 Cotes des bookmakers en direct · " + GAMES.length + " matchs · mise à jour automatique\n\n";

  t += "🎯 LES MATCHS D'AUJOURD'HUI — PARIABLES MAINTENANT\n━━━━━━━━━━━━━\n";
  if (aujourdhui.length) {
    aujourdhui.forEach(g => {
      const c = choixDuMatch(g);
      const tag = c.q === "bon" ? "✅" : "⚠️";
      t += tag + " " + g.match + " (" + g.heure + ")\n→ LE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n📖 " + c.t + "\n💰 Mise : " + (c.q === "bon" ? "2%" : "1%") + " du bankroll\n\n";
    });
  } else {
    t += "Aucun match aujourd'hui dans les ligues couvertes — les planches arrivent en fin de semaine.\n\n";
  }

  t += "📅 CETTE SEMAINE — POUR TON PLANNING\n━━━━━━━━━━━━━\n";
  if (aVenir.length) {
    let j = "";
    aVenir.forEach(g => {
      if (g.jour !== j) { j = g.jour; t += "\n📌 " + j.toUpperCase() + " :\n"; }
      const c = choixDuMatch(g);
      t += "• " + g.match + " (" + g.heure + ") → le bot penche : " + c.label + " (" + fc(c.cote) + ")\n";
    });
    t += "\n⚠️ Ces picks seront confirmés le matin même.\n\n";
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
  const meilleur = (aujourdhui.length ? aujourdhui : GAMES)
    .map(g => ({ g, c: choixDuMatch(g) })).filter(x => x.c.q === "bon")[0];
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

function signalCollecte(avance, retard, tempsEcoule, tempsTotal) {
  const diff = avance - retard, pct = tempsEcoule / tempsTotal;
  if (diff <= 0) return "GARDE — tu perds ou c'est égal; collecter récupère un peu au lieu de rien.";
  if (pct >= 0.75 && diff >= 1) return "RETIRE MAINTENANT ✅ — 75% du match écoulé, avance de " + diff + ". Verrouille le gain.";
  if (pct >= 0.6 && diff >= 2) return "RETIRE MAINTENANT ✅ — avance de " + diff + " à " + Math.round(pct*100) + "%. Attendre expose au retour (leçon Capitals : 4 buts en 3e période).";
  if (pct < 0.5) return "GARDE — trop tôt (" + Math.round(pct*100) + "% du match). Mener tôt ne veut rien dire.";
  return "GARDE — avance de " + diff + " à " + Math.round(pct*100) + "% pas assez confortable. Surveille les 15 prochaines minutes.";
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
      bot.sendMessage(msg.chat.id, "💰 Bienvenue au CA$HLINE — L'avantage en direct\n\n🏆 Les matchs du jour pis de la semaine à 9h\n✅ Un choix tranché par match, expliqué\n🎯 Player props\n🚨 Alertes temps réel\n🌙 Bilan du soir 22h30\n\n💼 2% par pari · jamais 5%+\nÉcris 'picks'. 18+");
      return;
    }

    if (t.toLowerCase().startsWith("#gagne")) {
      STATS.gagnes++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), r: "gagné" }); sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "✅ Enregistré ! Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#perdu")) {
      STATS.perdus++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), r: "perdu" }); sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "❌ Enregistré. Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#stats")) {
      sendLong(msg.chat.id, "📊 BILAN DU CLUB\n\n✅ " + STATS.gagnes + " gagnés\n❌ " + STATS.perdus + " perdus\n🎯 " + (STATS.gagnes + STATS.perdus ? Math.round(STATS.gagnes/(STATS.gagnes+STATS.perdus)*100) : 0) + "%\n\n" + STATS.historique.slice(0, 10).map(h => h.date + " : " + h.r).join("\n"));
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
      sendLong(CANAL_VIP, formatBilanAuto()); sendLong(CANAL, formatBilanAuto());
      bot.sendMessage(msg.chat.id, "✅ Bilans publiés dans les deux canaux.");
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
      else bot.sendMessage(msg.chat.id, "💰 Ca$hLine\n\n'picks' — les choix du bot\n'#vip' — publie dans le VIP\n'#teaser' — publie l'aperçu\n'#collecte 3 1 48 60' — retire maintenant?\n'#gagne' / '#perdu' / '#stats'\n🔮 Une équipe (ex: Spurs) — le verdict");
    }
  } catch (e) { console.log("Erreur message:", e.message); }
});

// ===== DÉMARRAGE =====
(async () => {
  await rafraichirTout();
  await sendLong(CANAL_VIP, formatPicks());
  await sendLong(CANAL, formatTeaser());
  console.log("🤖 Ca$hLine en ligne — cotes des bookmakers en direct");
})();
app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

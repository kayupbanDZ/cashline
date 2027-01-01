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
  { joueur:"Amon-Ra St. Brown (DET)", prop:"5,5 réceptions", cote:1.79, t:"9/10 récents, 81,8% cette saison. Cible nº1, Chicago défend mal les receveurs intérieurs." },
  { joueur:"Bukayo Saka", prop:"1 tir au but ou plus", cote:1.42, t:"9/10 récents, 85,7% cette saison. Arsenal domine la possession — Saka va tirer." }
];

const NEWS = [
  { s:"🏀 BLESSURE", n:"Curry OUT (genou, day-to-day) — n'a pas voyagé. Kerr : retour proche, pas des semaines.", i:"Houston devient net favori ce soir." },
  { s:"🏀 MOUVEMENT D'ARGENT", n:"Chicago : 11% des billets mais 62% de l'argent réel — les sharp contre le public.", i:"Le genre d'écart qui précède une surprise." },
  { s:"⚽ RÉSULTATS D'HIER", n:"Man United 2-0 · Arsenal 2-1 · Chelsea 4-0 · Liverpool 5-2 — 4/4 pour nos favoris.", i:"La ligue la plus prévisible." },
  { s:"🏒 RÉSULTATS D'HIER", n:"Oilers 4-1 Bruins · Capitals 4-2 Islanders (retour de 4 buts).", i:"Formes confirmées." }
];

const SOCIAL = [
  { s:"𝕏 Twitter/X", n:"Anthony Slater (insider) : Curry officiellement OUT — IRM sans gravité.", i:"La source première, avant les sites officiels." },
  { s:"🎤 Interview", n:"Steve Kerr : « On est encouragés — ce n'est pas long terme. »", i:"Un entraîneur qui minimise = absence courte = cotes qui remontent." },
  { s:"📱 Instagram", n:"Podziemski dévoile le message de Curry au vestiaire — moral au beau fixe.", i:"Une équipe qui croit, pas une qui panique." },
  { s:"📺 YouTube", n:"Conférences de presse : les alignements de départ confirmés.", i:"Les compositions validées." }
];

// ===== LES OUTILS =====
function fc(cote) { return (cote && typeof cote === "number") ? cote.toFixed(2) : "?"; }

function etiqueteJour(dateEv) {
  const aujourdhui = new Date();
  const d = new Date(dateEv);
  const diffJours = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate())) / 86400000);
  if (diffJours === 0) return "Aujourd'hui";
  if (diffJours === 1) return "Demain";
  return d.toLocaleDateString("fr-CA", { weekday: "long" });
}

// LE VERDICT RICHE — avec les vraies données du marché
function verdictRiche(cote, equipe, domicile, ligne, total, bilanEq, bilanAdv) {
  const prob = Math.round(100 / cote);
  const m = [];
  if (cote <= 1.6) m.push("Le marché voit un favori clair : cote " + cote.toFixed(2) + " = environ " + prob + "% de probabilité implicite.");
  else if (cote <= 3.0) m.push("Cote de " + cote.toFixed(2) + " = environ " + prob + "% implicite : le marché voit un match serré.");
  else m.push("Underdog au marché : cote " + cote.toFixed(2) + " = environ " + prob + "% implicite.");

  if (domicile) m.push("Avantage du terrain" + (bilanEq ? " (bilan : " + bilanEq + ")" : "") + ".");
  else m.push("Il joue à l'extérieur" + (bilanAdv ? " contre un adverse " + bilanAdv : "") + " — il doit surmonter le déplacement.");

  if (ligne) m.push("Ligne du marché : " + ligne + (total ? " · total : " + total + " points" : "") + ".");

  let q;
  if (cote <= 1.6) { q = "bon"; m.push("✅ BON PARI — cote courte, risque faible. Mise : 2% du bankroll."); }
  else if (cote <= 3.0) { q = "risq"; m.push("⚠️ PARI RISQUÉ — les deux côtés ont de la valeur. Mise : 1%, surveille les news d'avant-match."); }
  else { q = "mauv"; m.push("❌ DÉCONSEILLÉ — perdant à long terme, sauf si tu vois une value que le marché ne voit pas."); }
  return { q, t: m.join(" ") };
}

// Le verdict de secours sans cote — avec les bilans réels pis le choix intelligent
function verdictSansCote(equipe, domicile, bilanEq, bilanAdv) {
  const tauxOf = b => {
    if (!b) return null;
    const r = b.match(/(\d+)-(\d+)/);
    return r ? (+r[1] / (+r[1] + +r[2])) : null;
  };
  const tEq = tauxOf(bilanEq), tAdv = tauxOf(bilanAdv);
  const m = [];
  if (domicile) m.push(equipe + " reçoit à domicile");
  else m.push(equipe + " joue à l'extérieur");
  if (tEq !== null && tAdv !== null) {
    if (tEq > tAdv) m.push("— son bilan (" + bilanEq + ") domine celui de l'adversaire (" + bilanAdv + ") : le bot penche pour cette équipe sur les données de saison.");
    else m.push("— attention : son bilan (" + bilanEq + ") est plus faible que celui de l'adversaire (" + bilanAdv + "). Le bot préfère l'adversaire sur ce match.");
  } else if (bilanEq) m.push("(bilan de saison : " + bilanEq + ")");
  m.push("La cote n'est pas encore publiée chez les bookmakers : vérifie sur ton bookmaker avant de miser. Mise prudente : 1-2%.");
  return { q: "risq", t: m.join(" ") };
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

// Le cache de cotes : les crédits gratuits durent l'année
let derniereRecupCotes = 0;
let cotesEnCache = {};

async function chargerCotes() {
  if (!ODDS_KEY) return {};
  if (Date.now() - derniereRecupCotes < 6 * 60 * 60 * 1000) return cotesEnCache;
  const cotes = {};
  for (const l of LIGUES) {
    try {
      const r = await fetch("https://api.the-odds-api.com/v4/sports/" + l.odds + "/odds/?apiKey=" + ODDS_KEY + "&regions=us&markets=h2h&format=decimal");
      if (!r.ok) continue;
      const d = await r.json();
      (d || []).forEach(ev => {
        (ev.bookmakers || []).forEach(bk => {
          const mk = (bk.markets || []).find(x => x.key === "h2h");
          if (mk) mk.outcomes.forEach(o => {
            cotes[o.name.toLowerCase()] = o.price;
            const mots = o.name.toLowerCase().split(" ");
            cotes[mots[mots.length - 1]] = o.price;   // clé par le mot distinctif : "clippers", "raptors"...
          });
        });
      });
    } catch(e) { console.log("Odds " + l.sport + " indisponible :", e.message); }
  }
  derniereRecupCotes = Date.now();
  cotesEnCache = cotes;
  return cotes;
}

// LE CHOIX DU BOT : tranché, un seul par match
function choixDuMatch(g) {
  const nonNul = g.paris.filter(p => p.label !== "Match nul");
  const bons = nonNul.filter(p => p.q === "bon" && p.cote);
  if (bons.length) return bons.sort((a, b) => a.cote - b.cote)[0];
  const tauxOf = p => {
    if (!p.bilanEq) return -1;
    const m = p.bilanEq.match(/(\d+)-(\d+)/);
    return m ? (+m[1] / (+m[1] + +m[2])) : -1;
  };
  const tries = nonNul.slice().sort((a, b) => tauxOf(b) - tauxOf(a));
  return tries[0] || nonNul[0];
}

// ===== LA MISE À JOUR AUTOMATIQUE INTELLIGENTE =====
let empreintePrecedente = "";

async function rafraichirTout() {
  try {
    const premiere = !empreintePrecedente;
    const avant = GAMES.map(g => ({ match: g.match, cotes: g.paris.map(p => p.cote || null) }));
    console.log("🔄 Mise à jour des données...");
    const nouveaux = await chargerMatchs();
    if (nouveaux.length) GAMES = nouveaux;
    const cotes = await chargerCotes();
    GAMES.forEach(g => g.paris.forEach(p => {
      if (p.label === "Match nul") { p.q = "risq"; p.t = "Le nul : toujours imprévisible au soccer. Mise réduite si tu la joues."; return; }
      const dernierMot = p.equipe.toLowerCase().split(" ").pop();
      const c = cotes[dernierMot] || cotes[p.equipe.toLowerCase()];
      if (c) { p.cote = c; const v = verdictRiche(c, p.equipe, p.domicile, g.ligne, g.total, p.bilanEq, p.bilanAdv); p.q = v.q; p.t = v.t; }
      else { p.cote = p.cote || null; const v = verdictSansCote(p.equipe, p.domicile, p.bilanEq, p.bilanAdv); p.q = p.q || v.q; p.t = v.t; }
    }));
    genererMultis();
    console.log("✅ Données à jour : " + GAMES.length + " matchs · " + new Date().toLocaleTimeString("fr-CA"));

    // 🧠 L'ANNONCE INTELLIGENTE : seulement les vrais changements, jamais la nuit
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

// ===== LE MESSAGE VIP : AUJOURD'HUI PIS LA SEMAINE, UN CHOIX PAR MATCH =====
function formatPicks() {
  const aujourdhui = GAMES.filter(g => g.jour === "Aujourd'hui");
  const aVenir = GAMES.filter(g => g.jour !== "Aujourd'hui");

  let t = "💰👑 CA$HLINE VIP — LES CHOIX DU BOT 💰👑\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n";
  t += "📊 Données en direct · mise à jour automatique chaque heure\n\n";

  t += "🎯 LES MATCHS D'AUJOURD'HUI — PARIABLES MAINTENANT\n━━━━━━━━━━━━━\n";
  if (aujourdhui.length) {
    aujourdhui.forEach(g => {
      const c = choixDuMatch(g);
      const tag = c.q === "bon" ? "✅" : "⚠️";
      t += tag + " " + g.match + " (" + g.heure + ")\n→ LE BOT CHOISIT : " + c.label + " — cote " + fc(c.cote) + "\n📖 " + c.t + "\n💰 Mise : " + (c.q === "bon" ? "2%" : "1%") + " du bankroll\n\n";
    });
  } else {
    t += "Aucun match aujourd'hui dans les ligues couvertes — les grosses planches arrivent en fin de semaine.\n\n";
  }

  t += "📅 CETTE SEMAINE — POUR TON PLANNING\n━━━━━━━━━━━━━\n";
  if (aVenir.length) {
    let j = "";
    aVenir.forEach(g => {
      if (g.jour !== j) { j = g.jour; t += "\n📌 " + j.toUpperCase() + " :\n"; }
      const c = choixDuMatch(g);
      t += "• " + g.match + " (" + g.heure + ") → le bot penche : " + c.label + " (" + fc(c.cote) + ")\n";
    });
    t += "\n⚠️ Ces picks seront confirmés le matin même — la forme pis les blessures changent d'ici là.\n\n";
  }

  t += "🎯 PLAYER PROPS — LES STATS DE JOUEURS\n━━━━━━━━━━━━━\n";
  PROPS.forEach((p, i) => t += (i + 1) + ". " + p.joueur + " — " + p.prop + " — cote " + fc(p.cote) + "\n📖 " + p.t + "\n💰 Mise : 1-2% du bankroll\n\n");

  t += "🎲 MULTIS DU CLUB\n━━━━━━━━━━━━━\n";
  MULTIS.forEach(m => {
    if (m.legs.some(l => !l.cote)) return;
    const cote = m.legs.reduce((a, b) => a * b.cote, 1);
    const prob = m.legs.reduce((a, b) => a / b.cote, 1) * 100;
    t += "🎲 " + m.nom + "\n" + m.legs.map(l => "• " + l.label + " (" + fc(l.cote) + ")").join("\n") +
      "\n➡️ Cote : " + fc(cote) + " · " + prob.toFixed(1) + "% que tout passe\n" + m.note + "\n\n";
  });

  t += "📰 ACTUALITÉS QUI COMPTENT\n━━━━━━━━━━━━━\n";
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
  if (meilleur) t += "🏆 " + meilleur.g.match + " (" + meilleur.g.jour + ") → le bot choisit : " + meilleur.c.label + " — cote " + fc(meilleur.c.cote) + "\n📖 " + meilleur.c.t + "\n\n";
  t += "👑 Les MEMBRES VIP reçoivent TOUS les choix du bot :\n• Un choix tranché pour CHAQUE match\n• Les player props (rebonds, réceptions, tirs)\n• Les multis du club calculés\n• Les alertes blessures en temps réel\n• Le bilan du soir 22h30\n\n📩 Pour rejoindre le VIP : écris au bot.\n\nAucun pick n'est garanti. 18+ · Misez responsable.";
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
  console.log("⏰ Routine du matin");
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
      bot.sendMessage(msg.chat.id, "💰 Bienvenue au CA$HLINE — L'avantage en direct\n\n🏆 Les matchs du jour PIS la planche de la semaine, à 9h\n✅ Un choix tranché par match, expliqué\n🎯 Player props\n🚨 Alertes blessures temps réel\n🌙 Bilan du soir 22h30\n\n💼 2% par pari · jamais 5%+\nÉcris 'picks' pour les choix. 18+");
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
      else bot.sendMessage(msg.chat.id, "💰 Ca$hLine\n\n'picks' — les choix du bot (aujourd'hui pis la semaine)\n'#vip' — publie dans le VIP\n'#teaser' — publie l'aperçu\n'#collecte 3 1 48 60' — retire maintenant?\n'#gagne' / '#perdu' / '#stats'\n🔮 Une équipe (ex: Spurs) — le verdict");
    }
  } catch (e) { console.log("Erreur message:", e.message); }
});

// ===== DÉMARRAGE =====
(async () => {
  await rafraichirTout();
  await sendLong(CANAL_VIP, formatPicks());
  await sendLong(CANAL, formatTeaser());
  console.log("🤖 Ca$hLine en ligne — données en direct, matchs étiquetés, mode intelligent");
})();
app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

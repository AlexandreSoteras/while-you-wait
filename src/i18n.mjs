// UI language for everything Node-side renders: host frames, TUI chrome,
// state reasons, the default welcome config. Frames are rendered once by the
// host and mirrored to every client, so the language is a daemon-level
// setting — clients toggle it via POST /api/lang (or the TUI's L key) and
// the choice persists in ~/.wyw/lang.
//
// Resolution order at boot: WYW_LANG env > ~/.wyw/lang > OS locale.
// The web client translates its own chrome with the same keys (see
// web/index.html) and follows the daemon's language served in /api/state.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FILE = process.env.WYW_LANG_FILE || path.join(os.homedir(), ".wyw", "lang");
const SUPPORTED = ["en", "fr"];

const STRINGS = {
  en: {
    // host frames
    no_activities: "No activities configured — run `wyw init` in the project.",
    trust_header: "Custom activity from this project's config:",
    trust_warning: "This command comes from a file committed to the repo. Only run it if you trust the project. Your approval is remembered until the script's content changes.",
    trust_keys: "[y] trust & run   [s] skip",
    running: "Running {cmd}…",
    custom_failed: "Custom activity failed: {err}",
    restart_key: "[r] restart",
    card_progress: "card {n}/{total} · ✓ {known} · ✗ {again}",
    mc_correct: "✓ correct   [space] next card",
    mc_wrong: "✗ wrong   [space] next card",
    mc_answer: "[1-{n}] answer",
    knew_again: "[1] I knew it   [2] again",
    show_answer: "[space] show answer",
    page_nav: "page {n}/{total} · [space] next · [p] previous",
    paused_banner: "⏸ Paused — go answer Claude, or press [enter] to keep playing.",
    session_not_found: "Session not found.",
    // default config
    welcome_title: "Welcome to while-you-wait",
    welcome_body: "This project has no .claude/wyw.json yet, so you get the defaults. Run `wyw init` at the repo root to generate a starter config and an example flashcard deck — commit both to share them with your team.",
    // state reasons
    permission_requested: "Permission requested: {tool}",
    permission_requested_generic: "Permission requested",
    notification_fallback: "Claude sent a notification",
    // TUI chrome
    tagline: "· your agent is working — make the wait worth it",
    no_sessions: "No Claude Code session detected. Waiting…",
    working_banner: "CLAUDE IS WORKING",
    needs_banner: "⚠ CLAUDE NEEDS YOU",
    needs_fallback: "Switch back to your Claude session",
    idle_banner: "Claude is idle — back to you.",
    connecting: "Connecting to the activity host…",
    thinking: "thinking",
    tool_calls: "tool calls",
    switch_session: "[tab] switch",
    auto: "auto",
    manual: "manual",
    switch_activity: "· ‹+› ‹-› switch activity",
    footer: "[R] reload activities · [L] {lang} · [q] quit",
    footer_typing: "[ctrl+c] quit",
  },
  fr: {
    no_activities: "Aucune activité configurée — lance `wyw init` dans le projet.",
    trust_header: "Activité personnalisée issue de la config du projet :",
    trust_warning: "Cette commande vient d'un fichier committé dans le repo. Ne l'exécute que si tu fais confiance au projet. Ton approbation reste valable tant que le contenu du script ne change pas.",
    trust_keys: "[y] approuver & lancer   [s] passer",
    running: "Exécution de {cmd}…",
    custom_failed: "Échec de l'activité : {err}",
    restart_key: "[r] relancer",
    card_progress: "carte {n}/{total} · ✓ {known} · ✗ {again}",
    mc_correct: "✓ correct   [espace] carte suivante",
    mc_wrong: "✗ faux   [espace] carte suivante",
    mc_answer: "[1-{n}] répondre",
    knew_again: "[1] je savais   [2] à revoir",
    show_answer: "[espace] voir la réponse",
    page_nav: "page {n}/{total} · [espace] suivante · [p] précédente",
    paused_banner: "⏸ En pause — va répondre à Claude, ou appuie sur [entrée] pour continuer.",
    session_not_found: "Session introuvable.",
    welcome_title: "Bienvenue dans while-you-wait",
    welcome_body: "Ce projet n'a pas encore de .claude/wyw.json : tu as les activités par défaut. Lance `wyw init` à la racine du repo pour générer une config de départ et un deck d'exemple — committe les deux pour les partager avec ton équipe.",
    permission_requested: "Permission demandée : {tool}",
    permission_requested_generic: "Permission demandée",
    notification_fallback: "Claude a envoyé une notification",
    tagline: "· ton agent travaille — rentabilise l'attente",
    no_sessions: "Aucune session Claude Code détectée. En attente…",
    working_banner: "CLAUDE TRAVAILLE",
    needs_banner: "⚠ CLAUDE T'ATTEND",
    needs_fallback: "Retourne sur ta session Claude",
    idle_banner: "Claude a fini — à toi de jouer.",
    connecting: "Connexion au host d'activités…",
    thinking: "réfléchit",
    tool_calls: "appels d'outils",
    switch_session: "[tab] changer",
    auto: "auto",
    manual: "manuel",
    switch_activity: "· ‹+› ‹-› changer d'activité",
    footer: "[R] recharger les activités · [L] {lang} · [q] quitter",
    footer_typing: "[ctrl+c] quitter",
  },
};

function normalize(value) {
  const v = String(value ?? "").toLowerCase();
  return v.startsWith("fr") ? "fr" : "en";
}

function detect() {
  if (process.env.WYW_LANG) return normalize(process.env.WYW_LANG);
  try {
    const saved = fs.readFileSync(FILE, "utf8").trim();
    if (SUPPORTED.includes(saved)) return saved;
  } catch { /* first run */ }
  const env = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG;
  if (env) return normalize(env);
  try { return normalize(new Intl.DateTimeFormat().resolvedOptions().locale); } catch { return "en"; }
}

let current = detect();

export function lang() {
  return current;
}

// Runtime switch, persisted so every future daemon/TUI boots in the same
// language. (WYW_LANG still wins over the file at boot — it's the override.)
export function setLang(value) {
  current = normalize(value);
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, current);
  } catch { /* read-only home: the switch still applies for this run */ }
  return current;
}

export function t(key, params) {
  let s = STRINGS[current][key] ?? STRINGS.en[key] ?? key;
  for (const [k, v] of Object.entries(params ?? {})) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export const dictionaries = STRINGS; // for the key-parity test

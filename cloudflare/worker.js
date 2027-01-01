// Worker Cloudflare : reçoit les formulaires du site et les envoie par e-mail.
// Tout le reste du site est servi en statique. Réglages dans wrangler.jsonc (« vars »).
//
// FORMULAIRES : { "/chemin": { noms: ["devis"], piege: "champ" } }
//   chemin : adresse à laquelle le formulaire est envoyé (POST)
//   noms   : valeurs acceptées du champ « form-name »
//   piege  : champ invisible ; s'il est rempli, c'est un robot
// REECRITURES : { "/chemin": "/page" } sert une autre page sans changer l'adresse.
// SANS_EXTENSION : true pour que /page réponde aussi quand le fichier est page.html.

const TAILLE_MAX = 50_000;
const LIBELLES = {
  numero: "Numéro", metier: "Métier", typeBesoin: "Besoin", type_besoin: "Besoin", description: "Description",
  typeLogement: "Logement", profil: "Profil", disponibilites: "Disponibilités", nom: "Nom", telephone: "Téléphone",
  email: "E-mail", adresse: "Adresse", codePostal: "Code postal", commune: "Commune", consentement: "Consentement",
  modele: "Modèle", prestation: "Prestation", message: "Message", creneau: "Créneau", name: "Nom", subject: "Sujet",
};

const uneLigne = (texte, max) => String(texte).replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
const emailValide = (texte) => /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(texte);

export function composer(champs, piege) {
  const lignes = [];
  for (const [cle, valeur] of champs) {
    if (cle === "form-name" || cle === piege || !valeur.trim()) continue;
    lignes.push(`${LIBELLES[cle] ?? uneLigne(cle, 60)} : ${valeur.trim()}`);
  }
  return lignes.join("\n");
}

async function recevoir(request, env, url, formulaire) {
  // Un formulaire envoyé depuis un autre site est refusé.
  const origine = request.headers.get("origin");
  if (origine && origine !== url.origin) return new Response("Origine refusée", { status: 403 });

  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded")) return new Response("Format refusé", { status: 415 });
  const corps = await request.text();
  if (corps.length > TAILLE_MAX) return new Response("Demande trop longue", { status: 413 });

  const champs = new URLSearchParams(corps);
  if (!formulaire.noms.includes(champs.get("form-name"))) return new Response("Formulaire inconnu", { status: 400 });

  const adresse = new URL(env.REECRITURES?.[url.pathname] ?? url.pathname, url);
  const page = () => env.ASSETS.fetch(new Request(adresse, { headers: { accept: "text/html" } }));
  if (champs.get(formulaire.piege)) return page();

  const texte = composer(champs, formulaire.piege);
  if (!texte) return new Response("Demande vide", { status: 400 });

  const nom = uneLigne(champs.get("nom") ?? champs.get("name") ?? "", 80);
  const email = (champs.get("email") ?? "").trim();
  try {
    await env.EMAIL.send({
      from: { email: env.EXPEDITEUR, name: env.NOM_SITE },
      to: env.DESTINATAIRE,
      ...(emailValide(email) && { replyTo: email }),
      subject: `Nouvelle demande ${env.NOM_SITE}${nom ? ` : ${nom}` : ""}`,
      text: `${texte}\n\nReçu depuis ${url.host}${url.pathname}`,
    });
  } catch (erreur) {
    // Aucune donnée personnelle dans les journaux : seulement le code d'erreur.
    console.error("Envoi impossible", erreur?.code ?? erreur?.name);
    return new Response("L'envoi n'a pas abouti. Merci de nous appeler ou de réessayer plus tard.", {
      status: 502, headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return page();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const formulaire = env.FORMULAIRES?.[url.pathname];
    if (request.method === "POST" && formulaire) return recevoir(request, env, url, formulaire);

    const page = env.REECRITURES?.[url.pathname];
    if (page) return env.ASSETS.fetch(new Request(new URL(page, url), request));
    const reponse = await env.ASSETS.fetch(request);
    if (reponse.status === 404 && env.SANS_EXTENSION && !/\.\w+$|\/$/.test(url.pathname)) {
      const html = await env.ASSETS.fetch(new Request(new URL(`${url.pathname}.html`, url), request));
      if (html.ok) return html;
    }
    return reponse;
  },
};

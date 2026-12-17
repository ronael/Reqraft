import { describe, expect, it } from "vitest";
import {
  assessFidelity,
  detectUnsupportedAdditions,
  isDisproportionateExpansion,
} from "@/core/fidelity.js";
import { detectMissingTechnicalTerms } from "@/core/technical-terms.js";

describe("fidelity checks", () => {
  it("detects common unsupported additions absent from the input", () => {
    const additions = detectUnsupportedAdditions(
      "je voudrais que me crée une landing page style apple en respectant les convention",
      "Crée une landing page avec un header, des témoignages, une FAQ, un footer et une palette détaillée.",
    );

    expect(additions).toEqual(
      expect.arrayContaining(["header", "testimonials", "faq", "footer", "color_palette"]),
    );
  });

  it("does not flag additions that were requested", () => {
    const additions = detectUnsupportedAdditions(
      "mets le formulaire en responsive",
      "Mets le formulaire en responsive en respectant les styles existants.",
    );

    expect(additions).not.toContain("responsive");
  });

  it("matches CTA only as an explicit lexical expression", () => {
    const additions = detectUnsupportedAdditions(
      "améliore le titre",
      "Améliore le titre pour le rendre plus clair et impactant, sans modifier son sens.",
    );

    expect(additions).not.toContain("CTA");
  });

  it("detects explicit CTA expressions", () => {
    const additions = detectUnsupportedAdditions(
      "améliore le titre",
      "Ajoute un bouton d'action et un appel à l'action visible.",
    );

    expect(additions).toContain("cta");
  });

  it("detects disproportionate expansion for very short inputs", () => {
    expect(
      isDisproportionateExpansion(
        "fais une landing page style apple",
        "Crée une landing page inspirée du style Apple. Ajoute un header, une section fonctionnalités, une section témoignages, une FAQ, un footer, une palette détaillée, des animations, une stratégie SEO et des critères de performance.",
        "minimal",
      ),
    ).toBe(true);
  });

  it("does not treat a concise clarification of a tiny input as disproportionate", () => {
    expect(
      isDisproportionateExpansion(
        "corrige la page login",
        "Corrige le problème présent sur la page login, en respectant les conventions et l'implémentation existantes.",
      ),
    ).toBe(false);
  });

  it("allows more development in complete mode than in minimal mode", () => {
    const input = "réalise un plan d’architecture";
    const output = Array.from({ length: 60 }, () => "détail").join(" ");

    expect(isDisproportionateExpansion(input, output, "minimal")).toBe(true);
    expect(isDisproportionateExpansion(input, output, "complete")).toBe(false);
  });
});

describe("a faithful rewrite", () => {
  // One pair for each way a good rewrite used to be sent to review.
  it.each([
    // Words joined by slashes are a list, not a folder.
    ["une page en html css et js", "Crée une page en HTML/CSS/JS."],
    ["les champs nom/prenom/email", "Les champs nom, prénom et e-mail."],
    [
      "nom et email dans `body`, voir https://a.fr",
      "Voir `https://a.fr` : nom/email/etc dans `body`.",
    ],
    ["une appli react et next", "Crée une application React/Next.js."],
    ["une api en dotnet et node", "Crée une API en .NET/Node.js."],
    ["bonjour monsieur ou madame Dupont", "Bonjour M./Mme Dupont,"],
    ["les images jpg et png", "Les images .jpg/.png."],
    ["la date au format français", "La date au format `JJ/MM/AAAA`."],
    ["lis la clé dans une variable d'environnement", "Lis la clé dans `process.env`."],
    // The path is in the request, written another way.
    ["corrige src\\auth\\session.ts", "Corrige `src/auth/session.ts`."],
    ["dans src/auth, le fichier session.ts plante", "Corrige `src/auth/session.ts`."],
    ["le build du package json plante", "Le build de `package.json` plante."],
    ["add a section to the readme", "Add a section to README.md."],
    ["add a section to `README.md`", "Add a section to the README."],
    ["ouvre src/my-file.ts", "Ouvre src/my\u2011file.ts."],
    // So is the command, or it is the name of a product.
    ["lance les tests avec pnpm", "Lance `pnpm test`."],
    ["write a python test", "Write a test in Python."],
    ["our CI is slow", "Speed up the Docker build in our CI."],
    ["un serveur en go", "Écris un serveur avec Go version 1.23."],
    // The same number.
    ["ça m'a pris 3.5 jours", "Cela m'a pris 3,5 jours."],
    ["compte 1.5-2 jours à 12.5€", "Compte 1,5 à 2 jours, à 12,50\u00a0€."],
    ["un budget de 10.000 euros", "Un budget de 10\u202f000 euros."],
    ["rdv le 12.05.2026 à 18.30", "Rendez-vous le 12 mai 2026 à 18 h 30."],
    ["a 13.3-inch screen on v2.0", "A screen of 13.3 inches on version 2.0."],
    ["une pompe de 20kW", "Une pompe de 20 kW."],
    // The same name.
    ["WiFi, NodeJS, ReactJS, Front-End", "Wi-Fi, Node.js, React, frontend."],
    ["appelle user.getName() ici", "Appelle ici la méthode `getName` de `user`."],
    ["run `parseDate()` in ./src/date.ts", "Run `parseDate` in `src/date.ts`."],
    ["c'est fini.Merci pour tout", "C'est terminé. Merci pour tout."],
    ["delete /tmp/cache first", "Remove `/tmp/cache` first."],
    ["GET /réservations échoue", "`GET /réservations` échoue."],
    ["voir «https://exemple.fr/docs/»", "Voir https://exemple.fr/docs."],
    // Typing habits that look like code.
    ["I called--but it was late", "I called, but it was late."],
    ["l`appli plante quand j`ouvre l`écran", "L'application plante quand j'ouvre l'écran."],
    ["train with --learning_rate 0.1", "Train with `--learning_rate 0.1`."],
  ])("raises no alarm: %s → %s", (input, output) => {
    expect(assessFidelity(input, output, "balanced", "standard").signals).toEqual([]);
  });

  it("does not take the text between two pieces of code for code", () => {
    const code = `\`${"x".repeat(121)}\``;

    expect(
      detectMissingTechnicalTerms(`${code} va avec \`y\``, `Utilise \`y\` et ${code}.`),
    ).toEqual([]);
  });

  it.each([
    ["passe à python 3.11", "Passe à Python 3.12.", "missing_technical_terms"],
    ["passe à python 3.10", "Passe à Python 3.1.", "missing_technical_terms"],
    ["l'image python:3.11-alpine", "L'image python:3.11-slim.", "missing_technical_terms"],
    ["lance avec --dry-run", "Lance avec --dryrun.", "missing_technical_terms"],
    ["lance `npm run build`", "Lance `npm run deploy`.", "missing_technical_terms"],
    ["appelle path.isAbsolute()", "Appelle `url.isAbsolute()`.", "missing_technical_terms"],
    ["corrige CartItem.tsx", "Corrige le composant tsx.", "missing_technical_terms"],
    ["corrige userService.save", "Corrige la méthode save.", "missing_technical_terms"],
    ["lis process.env.API_KEY", "Lis la variable.", "missing_technical_terms"],
    ["range le module", "Range-le après un `cd features/auth/hooks`.", "invented_paths"],
    ["ajoute un test", "Ajoute un test avec @acme/ui/testing.", "invented_paths"],
    ["ajoute une route", "Ajoute /api/users/login.", "invented_paths"],
    // Chart.js and Three.js are libraries, but not in a folder.
    ["ajoute un graphique", "Ajoute un graphique dans src/lib/chart.js.", "invented_paths"],
    ["ajoute un graphique", "Ajoute un graphique dans ./chart.js.", "invented_paths"],
    ["ajoute une scène", "Ajoute une scène dans `public/js/three.js`.", "invented_paths"],
    ["mets à jour la doc", "Mets à jour README.md.", "invented_paths"],
    ["corrige src/auth/session.ts", "Corrige src/auth/token.ts.", "invented_paths"],
    ["installe avec npm", "Lance `npm publish`.", "invented_commands"],
  ])("is not this: %s → %s", (input, output, code) => {
    const { signals } = assessFidelity(input, output, "balanced", "standard");

    expect(signals.map((signal) => signal.code)).toContain(code);
  });
});

describe("checks on a long text", () => {
  const lines = (count: number, line: string): string =>
    Array.from({ length: count }, (_, n) => line.replaceAll("#", String(n))).join("\n");

  // The checks run in the process that draws every window: each of these froze
  // it for more than eight seconds, and the first one then made them throw.
  it.each([
    { shape: "one endless token", text: "aB3".repeat(15_000) },
    {
      shape: "a stack trace",
      text: lines(1_000, "\tat com.acme.Order#Job.saveOrder(Order#Job.java:#)"),
    },
    {
      shape: "prose full of paths and versions",
      text: lines(2_000, "Corrige src/orders/order-#/save-#.ts depuis la 2.#.1."),
    },
  ])("reads $shape without freezing", ({ text }) => {
    const start = performance.now();
    const { signals } = assessFidelity(text, text, "balanced", "standard");
    const elapsed = performance.now() - start;

    expect(signals).toEqual([]);
    expect(elapsed).toBeLessThan(2_000);
  });
});

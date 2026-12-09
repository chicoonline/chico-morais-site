#!/usr/bin/env node
// gen-mirrors.mjs — static SEO/social mirror pages for hash-routed case studies.
//
// Reads titles, descriptions and covers from the repo-root index.html data
// constants (PROJECTS + SHOTS) plus tools/seo-overrides.json. Nothing
// user-facing is hardcoded in this script: edit the copy (or the overrides
// table) and re-run.
//
// Usage (repo root):
//   node src/tools/gen-mirrors.mjs --base https://portfolio.chicomorais.com/
//
// Outputs:
//   work/<slug>/index.html      — share previews: real <title>/meta/og tags, then a
//                                 redirect to the app. KEEP THEM: links to these were sent out.
//   projects/<slug>/index.html  — readable summaries for search engines and AI search,
//                                 English and Portuguese, no redirect (added Dec 2026).
//   index.html                  — refreshes only the block between the static-summary
//                                 markers, which visitors never see (JavaScript replaces it).
//   sitemap.xml, robots.txt, CNAME (custom-domain hosts only; never changed by accident)
// After running it, run the link check (src/tools/check-links.html) before pushing.
import fs from "node:fs";
import vm from "node:vm";

function fail(msg) {
  console.error("gen-mirrors: " + msg);
  process.exit(1);
}
function getArg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

const BASE = getArg("--base") || fail("missing required --base (e.g. --base https://portfolio.chicomorais.com/)");
if (!/^https?:\/\/.+\/$/.test(BASE)) fail("--base must be an absolute http(s) URL ending in / (got '" + BASE + "')");
const ROOT = (getArg("--root") || ".").replace(/\/+$/, "");
const OVERRIDES_FILE = getArg("--overrides") || "src/tools/seo-overrides.json";

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

let page;
try {
  page = fs.readFileSync(ROOT + "/index.html", "utf8");
} catch (e) {
  fail("cannot read " + ROOT + "/index.html: " + e.message);
}

// Slice a JS literal (array/object) out of page source by string-aware
// bracket matching. No regex field scraping: the whole literal is evaluated.
function sliceLiteral(decl, openCh, closeCh) {
  const di = page.indexOf(decl);
  if (di < 0) fail("mirror-data: declaration '" + decl + "' not found in index.html");
  const open = page.indexOf(openCh, di);
  if (open < 0) fail("mirror-data: opening bracket for '" + decl + "' not found");
  let depth = 0;
  let str = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let j = open; j < page.length; j++) {
    const c = page[j];
    const n = page[j + 1];
    if (lineComment) {
      if (c === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (c === "*" && n === "/") {
        blockComment = false;
        j++;
      }
      continue;
    }
    if (str) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === str) str = null;
      continue;
    }
    if (c === "/" && n === "/") {
      lineComment = true;
      j++;
      continue;
    }
    if (c === "/" && n === "*") {
      blockComment = true;
      j++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      str = c;
      continue;
    }
    if (c === openCh) depth++;
    else if (c === closeCh) {
      depth--;
      if (depth === 0) return page.slice(open, j + 1);
    }
  }
  fail("mirror-data: closing bracket for '" + decl + "' not found");
}

// Evaluate a data literal in an EMPTY vm sandbox: no page code runs,
// the result is plain data (or we abort with the label).
function evalData(src, label) {
  try {
    return vm.runInNewContext("(" + src + ")", {});
  } catch (e) {
    fail("mirror-data: cannot evaluate " + label + ": " + e.message);
  }
}

const PROJECTS = evalData(sliceLiteral("const PROJECTS =", "[", "]"), "PROJECTS");
const SHOTS = evalData(sliceLiteral("const SHOTS =", "{", "}"), "SHOTS");
if (!Array.isArray(PROJECTS) || !PROJECTS.every((p) => p && typeof p.slug === "string")) {
  fail("mirror-data: PROJECTS has unexpected shape (want [{slug, ...}])");
}
if (!SHOTS || typeof SHOTS !== "object" || Array.isArray(SHOTS)) {
  fail("mirror-data: SHOTS has unexpected shape (want {slug: {cover: {u}}})");
}

let overrides = {};
const overridesPath = ROOT + "/" + OVERRIDES_FILE;
if (fs.existsSync(overridesPath)) {
  try {
    overrides = JSON.parse(fs.readFileSync(overridesPath, "utf8"));
  } catch (e) {
    fail("mirror-data: bad JSON in " + OVERRIDES_FILE + ": " + e.message);
  }
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    fail("mirror-data: " + OVERRIDES_FILE + " must be an object keyed by slug");
  }
}

// Validate everything BEFORE writing anything. Any failure names slug+field.
const routes = PROJECTS.map((p) => {
  const slug = p.slug;
  const need = (ok, field) => {
    if (!ok) fail("mirror-data: slug '" + slug + "' missing/invalid '" + field + "'");
  };
  need(typeof p.title === "string" && p.title.length > 0, "title");
  need(p.oneliner && typeof p.oneliner.en === "string" && p.oneliner.en.length > 0, "oneliner.en");
  need(typeof p.year === "string", "year"); // may be empty (graphic-work spans several years)
  const shot = SHOTS[slug] && SHOTS[slug].cover && SHOTS[slug].cover.u;
  const cover0 = shot && typeof shot === "object" ? shot.en : shot;
  need(typeof cover0 === "string" && cover0.indexOf("src/") === 0, "SHOTS['" + slug + "'].cover.u");
  const ov = overrides[slug] || {};
  if (ov && typeof ov !== "object") fail("mirror-data: slug '" + slug + "' override must be an object");
  const title = ov.title !== undefined ? ov.title : p.title;
  const desc = ov.description !== undefined ? ov.description : p.oneliner.en;
  const cover = ov.ogImage !== undefined ? ov.ogImage : cover0;
  need(typeof title === "string" && title.length > 0, "override 'title'");
  need(typeof desc === "string" && desc.length > 0, "override 'description'");
  need(typeof cover === "string" && cover.indexOf("src/") === 0, "override 'ogImage'");
  if (!fs.existsSync(ROOT + "/" + cover)) {
    fail("mirror-data: slug '" + slug + "' cover file not found: " + cover);
  }
  return { slug, title, desc, year: p.year, cover };
});

function mirror(r) {
  const url = BASE + "work/" + r.slug + "/";
  const app = BASE + "#/work/" + r.slug;
  const imgAbs = BASE + r.cover;
  const imgRel = "../../" + r.cover;
  const headTitle = r.title + " — Chico Morais";
  return (
    "<!DOCTYPE html>\n" +
    '<html lang="en">\n' +
    "<head>\n" +
    '<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    "<title>" +
    esc(headTitle) +
    "</title>\n" +
    '<meta name="description" content="' +
    esc(r.desc) +
    '">\n' +
    '<link rel="canonical" href="' +
    esc(url) +
    '">\n' +
    '<link rel="icon" href="/favicon.ico" sizes="any">\n' +
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">\n' +
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">\n' +
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n' +
    '<meta property="og:type" content="article">\n' +
    '<meta property="og:title" content="' +
    esc(headTitle) +
    '">\n' +
    '<meta property="og:description" content="' +
    esc(r.desc) +
    '">\n' +
    '<meta property="og:url" content="' +
    esc(url) +
    '">\n' +
    '<meta property="og:image" content="' +
    esc(imgAbs) +
    '">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    '<meta name="twitter:title" content="' +
    esc(headTitle) +
    '">\n' +
    '<meta name="twitter:description" content="' +
    esc(r.desc) +
    '">\n' +
    '<meta name="twitter:image" content="' +
    esc(imgAbs) +
    '">\n' +
    "<style>body{font-family:Georgia,serif;max-width:44rem;margin:3rem auto;padding:0 1.25rem;line-height:1.6;color:#1d1a16;background:#faf8f3}a{color:#9c3d1e}img{max-width:100%;height:auto}.eyebrow{font:12px monospace;letter-spacing:.08em;text-transform:uppercase;opacity:.7}</style>\n" +
    "</head>\n" +
    "<body>\n" +
    "<main>\n" +
    '<p class="eyebrow"><a href="' +
    esc(BASE) +
    '">Chico Morais</a> — Selected work</p>\n' +
    "<h1>" +
    esc(r.title) +
    "</h1>\n" +
    "<p>" +
    esc(r.desc) +
    "</p>\n" +
    '<figure><img src="' +
    esc(imgRel) +
    '" alt="' +
    esc(r.title) +
    '"></figure>\n' +
    "<p>" +
    esc(r.year) +
    "</p>\n" +
    '<p><a href="' +
    esc(app) +
    '">Open the case study →</a></p>\n' +
    "<noscript><p>This is a share preview. <a href=\"" +
    esc(app) +
    '">Open the full case study →</a></p>\n</noscript>\n' +
    "</main>\n" +
    "<script>location.replace(" +
    JSON.stringify(app) +
    ");</script>\n" +
    "</body>\n" +
    "</html>\n"
  );
}

const written = [];
const write = (rel, content) => {
  // Create the folder only for nested files (a top-level file like sitemap.xml needs none).
  const slash = rel.lastIndexOf("/");
  if (slash > 0) fs.mkdirSync(ROOT + "/" + rel.slice(0, slash), { recursive: true });
  fs.writeFileSync(ROOT + "/" + rel, content);
  written.push(rel);
};

// Safety: never change the custom domain (CNAME) by accident. Checked before anything is written.
{
  const host0 = BASE.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const cnamePath = ROOT + "/CNAME";
  if (fs.existsSync(cnamePath) && !/(\.|^)(github\.io|localhost)$/.test(host0)) {
    const current = fs.readFileSync(cnamePath, "utf8").trim();
    if (current !== host0) fail("CNAME is '" + current + "' but --base points to '" + host0 + "'. Nothing written.");
  }
}

for (const r of routes) {
  write("work/" + r.slug + "/index.html", mirror(r));
}

// ---------------------------------------------------------------------------
// Summary pages: projects/<slug>/index.html (added Dec 2026)
// Readable without JavaScript, English and Portuguese on one page, no redirect.
// Each one says plainly that the full case study holds more, with real counts,
// so search engines and AI tools can tell people there is more to see.
// ---------------------------------------------------------------------------
const SITE = evalData(sliceLiteral("const SITE =", "{", "}"), "SITE");
const T = (v, lang) => (v == null ? "" : typeof v === "string" ? v : v[lang] || "");
const countWords = (x) => String(x || "").split(/\s+/).filter(Boolean).length;
const roundAbout = (n) => (n < 200 ? Math.round(n / 10) * 10 : Math.round(n / 50) * 50);
const byProjectSlug = Object.fromEntries(PROJECTS.map((p) => [p.slug, p]));

// What each case study holds beyond text. Wording per project in
// seo-overrides.json ("more": {"en": ..., "pt": ...}) wins over these.
const EXTRA = {
  model: { en: "a 3D model", pt: "um modelo 3D" },
  embed: { en: "an interactive piece in the page", pt: "uma peça interativa na própria página" },
  widget: { en: "a live demo", pt: "uma demonstração ao vivo" },
  youtube: { en: "a video", pt: "um vídeo" },
  gallery: { en: "a photo gallery", pt: "uma galeria de fotos" }
};
function extrasFor(p, ov, lang) {
  if (ov.more && ov.more[lang]) return ov.more[lang];
  const keys = new Set();
  for (const s of p.sections || []) {
    if (s.model) keys.add("model");
    if (s.embed) keys.add("embed");
    if (s.widget) keys.add("widget");
    if (s.youtube) keys.add("youtube");
    if (s.gallery || s.galleryAfter || s.grid || s.gridFull) keys.add("gallery");
  }
  const list = [...keys].map((k) => EXTRA[k][lang]);
  if (!list.length) return "";
  const and = lang === "pt" ? " e " : " and ";
  return list.length === 1 ? list[0] : list.slice(0, -1).join(", ") + and + list[list.length - 1];
}
function statsFor(p) {
  const secs = p.sections || [];
  const headings = secs.filter((s) => s.h).map((s) => ({ en: T(s.h, "en"), pt: T(s.h, "pt") || T(s.h, "en") }));
  const words = { en: 0, pt: 0 };
  for (const s of secs) {
    for (const x of s.p || []) { words.en += countWords(x.en); words.pt += countWords(x.pt); }
    for (const c of s.cards || []) { words.en += countWords(c.en); words.pt += countWords(c.pt); }
  }
  // Images: every distinct picture the case study shows ("u" = the picture used on the page).
  const json = JSON.stringify(secs) + JSON.stringify(SHOTS[p.slug] || {});
  const images = new Set([...json.matchAll(/"u":"(src\/work\/[^"]+?\.(?:jpe?g|png|gif|webp))"/gi)].map((m) => m[1]));
  return { headings, words, images: images.size };
}
// 1250 -> "1,250" (English) or "1.250" (Portuguese)
const fmt = (n, lang) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "pt" ? "." : ",");
// Portuguese: "além de" + article contracts (de + o = do, de + a = da, ...)
const alemDe = (x) => {
  const m = x.match(/^(o|a|os|as) (.*)$/);
  return m ? "além d" + m[1] + " " + m[2] : "além de " + x;
};
function moreLine(p, ov, st, lang) {
  const x = extrasFor(p, ov, lang);
  const n = st.headings.length;
  const w = fmt(roundAbout(st.words[lang] || st.words.en), lang);
  const both = st.words.pt > 0;
  if (lang === "pt") {
    return "Este é um resumo. O estudo de caso completo em portfolio.chicomorais.com tem " + n +
      " seções, cerca de " + w + " palavras e " + st.images + " imagens" +
      (both ? ", em português e inglês" : "") + (x ? ", " + alemDe(x) : "") + ".";
  }
  return "This is a summary. The full case study on portfolio.chicomorais.com has " + n +
    " sections, about " + w + " words and " + st.images + " images" +
    (both ? ", in English and Portuguese" : "") + (x ? ", plus " + x : "") + ".";
}

// "From the case study": paragraphs quoted word for word from the full case study.
// Chosen per project in seo-overrides.json, by section heading (English) and
// paragraph number (0 = first), e.g. "highlights": [{"section": "Checking the machines", "p": 0}].
// If a heading changes, the script stops and says which one, instead of quoting the wrong text.
function highlightsFor(p, ov, lang) {
  const refs = Array.isArray(ov.highlights) ? ov.highlights : [];
  return refs.map((ref) => {
    const sec = (p.sections || []).find((x) => x.h && T(x.h, "en") === ref.section);
    if (!sec) fail("seo-overrides.json: '" + p.slug + "' highlight section not found: '" + ref.section + "'");
    const para = (sec.p || [])[ref.p];
    if (!para) fail("seo-overrides.json: '" + p.slug + "' has no paragraph " + ref.p + " in '" + ref.section + "'");
    return T(para, lang) || T(para, "en");
  });
}

function summaryPage(r) {
  const p = byProjectSlug[r.slug];
  const ov = overrides[r.slug] || {};
  const st = statsFor(p);
  const url = BASE + "projects/" + r.slug + "/";
  const app = BASE + "#/work/" + r.slug;
  const titleEn = r.title;
  const titlePt = p.titlePt || p.title;
  const cover = SHOTS[r.slug] && SHOTS[r.slug].cover;
  const capEn = cover && cover.c ? T(cover.c, "en") : "";
  const imgAbs = BASE + r.cover;
  const imgRel = "../../" + r.cover;
  const accent = (Array.isArray(p.palette) && p.palette[1]) || "#9c3d1e";
  const headTitle = titleEn + " — Chico Morais";
  const row = (label, value) => (value ? "<dt>" + esc(label) + "</dt><dd>" + esc(value) + "</dd>\n" : "");
  const list = (lang) => "<ol>\n" + st.headings.map((h) => "<li>" + esc(h[lang]) + "</li>").join("\n") + "\n</ol>\n";
  // "Process and skills": search terms for what the case study actually shows.
  // Edited per project in seo-overrides.json ("keywords": {"en": [...], "pt": [...]}).
  const kwList = (lang) => (ov.keywords && Array.isArray(ov.keywords[lang]) ? ov.keywords[lang] : []);
  const kwLine = (lang, label) =>
    kwList(lang).length ? '<p class="kw"><strong>' + esc(label) + ":</strong> " + kwList(lang).map(esc).join(" · ") + "</p>\n" : "";
  const quoted = (lang, label, tag) => {
    const paras = highlightsFor(p, ov, lang);
    return paras.length ? "<" + tag + ">" + esc(label) + "</" + tag + ">\n" + paras.map((x) => "<p>" + esc(x) + "</p>").join("\n") + "\n" : "";
  };
  const ld = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": url,
    url,
    name: titleEn + " — summary",
    description: r.desc,
    inLanguage: ["en", "pt-BR"],
    isPartOf: { "@type": "WebSite", name: "Chico Morais", url: BASE },
    significantLink: app,
    about: {
      "@type": "CreativeWork",
      name: titleEn,
      ...(titlePt !== titleEn ? { alternateName: titlePt } : {}),
      url: app,
      image: imgAbs,
      ...(kwList("en").length ? { keywords: kwList("en").join(", ") } : {}),
      creator: { "@type": "Person", name: "Chico Morais", alternateName: "Francisco Morais Tavares", url: BASE }
    }
  };
  return (
    "<!DOCTYPE html>\n" +
    '<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    "<title>" + esc(headTitle) + "</title>\n" +
    '<meta name="description" content="' + esc(r.desc) + '">\n' +
    '<link rel="canonical" href="' + esc(url) + '">\n' +
    '<link rel="icon" href="/favicon.ico" sizes="any">\n' +
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">\n' +
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">\n' +
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n' +
    '<meta property="og:type" content="article">\n' +
    '<meta property="og:title" content="' + esc(headTitle) + '">\n' +
    '<meta property="og:description" content="' + esc(r.desc) + '">\n' +
    '<meta property="og:url" content="' + esc(url) + '">\n' +
    '<meta property="og:image" content="' + esc(imgAbs) + '">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    "<style>body{font-family:Georgia,serif;max-width:44rem;margin:3rem auto;padding:0 1.25rem;line-height:1.6;color:#1d1a16;background:#faf8f3}" +
    "a{color:#9c3d1e}img{max-width:100%;height:auto}figure{margin:1.5rem 0}figcaption{font-size:.9rem;opacity:.75}" +
    ".eyebrow{font:12px monospace;letter-spacing:.08em;text-transform:uppercase;opacity:.7}" +
    ".more{margin:1.5rem 0;padding:.9rem 1.1rem;border-left:4px solid " + esc(accent) + ";background:#f1ece2}.more p{margin:0 0 .5rem}" +
    ".kw{font-size:.95rem}.open{font-weight:bold}dl{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem}dt{font-weight:bold}dd{margin:0}" +
    "hr{border:0;border-top:1px solid #e4ddd0;margin:3rem 0}footer{margin:3rem 0 2rem;font-size:.9rem;opacity:.8}</style>\n" +
    '<script type="application/ld+json">' + JSON.stringify(ld).replace(/</g, "\\u003c") + "</script>\n" +
    "</head>\n<body>\n<main>\n" +
    '<article lang="en">\n' +
    '<p class="eyebrow"><a href="' + esc(BASE) + '">Chico Morais</a> — Selected work · Summary</p>\n' +
    "<h1>" + esc(titleEn) + "</h1>\n" +
    (T(p.subtitle, "en") ? "<p><em>" + esc(T(p.subtitle, "en")) + "</em></p>\n" : "") +
    "<p>" + esc(r.desc) + "</p>\n" +
    kwLine("en", "Process and skills") +
    '<div class="more"><p>' + esc(moreLine(p, ov, st, "en")) + '</p><p><a class="open" href="' + esc(app) + '">Open the full case study →</a></p></div>\n' +
    quoted("en", "From the case study", "h2") +
    '<figure><img src="' + esc(imgRel) + '" alt="' + esc(capEn || titleEn) + '">' + (capEn ? "<figcaption>" + esc(capEn) + "</figcaption>" : "") + "</figure>\n" +
    "<dl>\n" + row("Year", p.year) + row("Context", T(p.context, "en")) + row("Role", T(p.roles, "en")) + "</dl>\n" +
    "<h2>What's inside the full case study</h2>\n" + list("en") +
    (T(p.credits, "en") ? "<h2>Credits</h2>\n<p>" + esc(T(p.credits, "en")) + "</p>\n" : "") +
    "</article>\n<hr>\n" +
    '<article lang="pt-BR">\n' +
    '<p class="eyebrow">Em português</p>\n' +
    "<h2>" + esc(titlePt) + "</h2>\n" +
    (T(p.oneliner, "pt") ? "<p>" + esc(T(p.oneliner, "pt")) + "</p>\n" : "") +
    kwLine("pt", "Processo e competências") +
    '<div class="more"><p>' + esc(moreLine(p, ov, st, "pt")) + '</p><p><a class="open" href="' + esc(app) + '">Abrir o estudo de caso →</a></p></div>\n' +
    quoted("pt", "Do estudo de caso", "h3") +
    "<dl>\n" + row("Ano", p.year) + row("Contexto", T(p.context, "pt")) + row("Função", T(p.roles, "pt")) + "</dl>\n" +
    "<h3>O que tem no estudo de caso completo</h3>\n" + list("pt") +
    (T(p.credits, "pt") ? "<h3>Créditos</h3>\n<p>" + esc(T(p.credits, "pt")) + "</p>\n" : "") +
    "</article>\n</main>\n" +
    '<footer><p><a href="' + esc(BASE + "#/work") + '">All work · Todos os trabalhos</a></p>' +
    "<p>© 2026 Francisco Morais Tavares (Chico Morais). All rights reserved.</p></footer>\n" +
    "</body>\n</html>\n"
  );
}

for (const r of routes) {
  write("projects/" + r.slug + "/index.html", summaryPage(r));
}

// Homepage block for readers without JavaScript (most AI fetchers). Visitors never
// see it: the inline script hides it at once and the app then replaces it.
const HOME_START = "<!-- static-summary:start";
const HOME_END = "<!-- static-summary:end -->";
function homeBlock() {
  const items = (lang) =>
    routes.map((r) => {
      const p = byProjectSlug[r.slug];
      const t = lang === "pt" ? p.titlePt || p.title : r.title;
      const one = lang === "pt" ? T(p.oneliner, "pt") : r.desc;
      return '<li><a href="projects/' + esc(r.slug) + '/">' + esc(t) + "</a>" + (p.year ? " (" + esc(p.year) + ")" : "") + (one ? ": " + esc(one) : "") + "</li>";
    }).join("\n");
  return (
    HOME_START + " (made by src/tools/gen-mirrors.mjs; edit the script, not this block) -->\n" +
    '<div id="staticSummary" class="container">\n' +
    "<h1>Chico Morais</h1>\n" +
    "<p>" + esc(T(SITE.heroLine, "en")) + "</p>\n<p>" + esc(T(SITE.intro, "en")) + "</p>\n" +
    "<h2>Selected work</h2>\n<ul>\n" + items("en") + "\n</ul>\n" +
    "<p>Each project has a full case study on this site, in English and Portuguese.</p>\n" +
    '<div lang="pt-BR">\n<h2>Em português</h2>\n' +
    "<p>" + esc(T(SITE.heroLine, "pt")) + "</p>\n<p>" + esc(T(SITE.intro, "pt")) + "</p>\n" +
    "<ul>\n" + items("pt") + "\n</ul>\n" +
    "<p>Cada projeto tem um estudo de caso completo neste site, em português e inglês.</p>\n</div>\n" +
    '<p><a href="#/contact">Contact · Contato</a></p>\n' +
    "</div>\n" +
    '<script>document.getElementById("staticSummary").hidden = true;</script>\n' +
    HOME_END
  );
}
{
  let home = page;
  const a = home.indexOf(HOME_START);
  if (a >= 0) {
    const b = home.indexOf(HOME_END, a);
    if (b < 0) fail("index.html: static-summary end marker missing. Nothing more written.");
    home = home.slice(0, a) + homeBlock() + home.slice(b + HOME_END.length);
  } else {
    const anchor = '<div id="view"></div>';
    if (home.split(anchor).length !== 2) fail("index.html: expected exactly one " + anchor);
    home = home.replace(anchor, '<div id="view">\n' + homeBlock() + "\n</div>");
  }
  write("index.html", home);
}

// Sitemap: the homepage and the readable summary pages. The /work/ pages are
// left out because they forward straight to the app; they still work as links.
const today = new Date().toISOString().slice(0, 10);
let sitemap =
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
sitemap += "  <url><loc>" + esc(BASE) + "</loc><lastmod>" + today + "</lastmod></url>\n";
for (const r of routes) {
  sitemap += "  <url><loc>" + esc(BASE + "projects/" + r.slug + "/") + "</loc><lastmod>" + today + "</lastmod></url>\n";
}
sitemap += "</urlset>\n";
write("sitemap.xml", sitemap);
// AI training opt-out (Chico, Dec 2026). Search engines and AI search tools stay allowed.
const AI_TRAINING_BOTS = ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "CCBot", "meta-externalagent"];
write(
  "robots.txt",
  "# Search engines and AI search tools may read this site.\n" +
    "# AI training: not allowed (Chico Morais, December 2026).\n\n" +
    AI_TRAINING_BOTS.map((b) => "User-agent: " + b + "\nDisallow: /\n").join("\n") +
    "\nUser-agent: *\nAllow: /\n\nSitemap: " + BASE + "sitemap.xml\n"
);

const host = BASE.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
if (!/(\.|^)(github\.io|localhost)$/.test(host)) {
  write("CNAME", host + "\n");
}

for (const f of written) console.log("gen-mirrors: wrote " + f);
console.log("gen-mirrors: " + routes.length + " routes, base " + BASE);

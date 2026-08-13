import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const contentRoot = path.join(root, "content", "docs");
const errors = [];
const pages = new Map();
const documents = [];
const metaFiles = [];

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(absolute);
    else if (entry.name === "meta.json") metaFiles.push(absolute);
    else if (entry.name.endsWith(".mdx")) {
      const relative = path.relative(contentRoot, absolute);
      const value = await readFile(absolute, "utf8");
      const frontmatter = value.match(/^---\n([\s\S]*?)\n---/);
      if (!frontmatter) errors.push(`${relative}: missing frontmatter`);
      else {
        if (!/^title:\s*.+$/m.test(frontmatter[1])) errors.push(`${relative}: missing title`);
        if (!/^description:\s*.+$/m.test(frontmatter[1])) errors.push(`${relative}: missing description`);
      }
      const slug = relative.replace(/(?:^|\/)index\.mdx$/, "").replace(/\.mdx$/, "").replaceAll(path.sep, "/");
      if (pages.has(slug)) errors.push(`${relative}: duplicate route /docs/${slug}`);
      pages.set(slug, relative);
      documents.push({ relative, value });
    }
  }
}

await walk(contentRoot);
for (const required of ["", "tour", "concepts", "architecture", "pipeline", "extending", "operations", "reference"]) {
  if (!pages.has(required)) errors.push(`missing required route /docs/${required}`);
}

for (const absolute of metaFiles) {
  const relative = path.relative(contentRoot, absolute);
  let meta;
  try {
    meta = JSON.parse(await readFile(absolute, "utf8"));
  } catch (error) {
    errors.push(`${relative}: invalid JSON (${error.message})`);
    continue;
  }
  if (!Array.isArray(meta.pages)) {
    errors.push(`${relative}: pages must be an array`);
    continue;
  }
  const directory = path.dirname(absolute);
  for (const item of meta.pages) {
    if (typeof item !== "string" || item.startsWith("---")) continue;
    const pageFile = path.join(directory, `${item}.mdx`);
    const folderPage = path.join(directory, item, "index.mdx");
    const target = [pageFile, folderPage].map((value) => path.relative(contentRoot, value).replaceAll(path.sep, "/"));
    if (![...pages.values()].some((value) => target.includes(value))) errors.push(`${relative}: navigation target ${item} has no page`);
  }
}

for (const document of documents) {
  if (/^(concepts|architecture|pipeline|extending|operations|reference)\//.test(document.relative) && !document.relative.endsWith("index.mdx") && !document.value.includes("## Source trail")) {
    errors.push(`${document.relative}: deep technical page is missing a source trail`);
  }
  for (const match of document.value.matchAll(/href=["'](\/docs(?:\/[^"'#?]*)?)["']/g)) {
    const slug = match[1].replace(/^\/docs\/?/, "").replace(/\/$/, "");
    if (!pages.has(slug)) errors.push(`${document.relative}: broken internal link ${match[1]}`);
  }
}

if (errors.length) {
  process.stderr.write(`${errors.join("\n")}\n`);
  process.exit(1);
}

process.stdout.write(`Docs content contract passed (${pages.size} pages)\n`);

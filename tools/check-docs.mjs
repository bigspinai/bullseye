// Checks README.md, examples/*/README.md and docs/**/*.md: every relative link and #anchor resolves, links to this
// repository on GitHub point at files on main (or an allowlisted, not-yet-merged example), and
// the quickstart page still contains docs/recipes/quickstart.ts line for line.
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const repoUrl = /^https:\/\/github\.com\/bigspinai\/bullseye\/(?:tree|blob)\/main\/([^#?]*)(?:#(.*))?$/;
// Examples on open PRs. Remove an entry once its PR merges.
const pending = new Map([
  ['examples/find-the-turkey', 'in progress'],
]);

const files = ['README.md', 'examples/README.md'];
for (const entry of await readdir(join(root, 'examples'), { withFileTypes: true })) {
  const readme = join('examples', entry.name, 'README.md');
  if (entry.isDirectory() && await stat(join(root, readme)).catch(() => null)) files.push(readme);
}
for (const name of await readdir(join(root, 'docs'), { recursive: true })) {
  if (name.endsWith('.md')) files.push(join('docs', name));
}

const exists = path => stat(join(root, path)).then(() => true, () => false);
const stripCode = text => text.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '').replace(/`[^`\n]*`/g, '');
const slugCache = new Map();

// GitHub's heading IDs: lowercase, drop punctuation, spaces to hyphens, number repeats.
async function anchors(path) {
  if (!slugCache.has(path)) {
    const text = (await readFile(join(root, path), 'utf8')).replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '');
    const seen = new Map(), slugs = new Set();
    for (const [, heading] of text.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
      const base = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      slugs.add(count ? `${base}-${count}` : base);
    }
    slugCache.set(path, slugs);
  }
  return slugCache.get(path);
}

const problems = [], waiting = new Set();
let checked = 0;
for (const file of files) {
  const text = stripCode(await readFile(join(root, file), 'utf8'));
  const targets = [...text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g), ...text.matchAll(/<(https?:\/\/[^>\s]+)>/g)].map(m => m[1]);
  for (const link of targets) {
    let path, anchor;
    const repo = link.match(repoUrl);
    if (repo) {
      path = repo[1].replace(/\/$/, '');
      anchor = repo[2];
      const pr = [...pending].find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
      if (pr && !(await exists(path))) { waiting.add(`${pr[0]} (${pr[1]})`); checked++; continue; }
    } else if (/^[a-z][a-z+.-]*:/i.test(link)) {
      continue; // other external links are not fetched
    } else {
      const [file_, hash] = link.split('#');
      let decoded = file_;
      try { decoded = decodeURI(file_); } catch { problems.push(`${file}: ${link} has a malformed % escape`); continue; }
      path = file_ ? relative(root, resolve(root, dirname(file), decoded)) : file;
      anchor = hash;
      if (path.startsWith('..')) { problems.push(`${file}: ${link} leaves the repository`); continue; }
    }
    checked++;
    if (!(await exists(path))) { problems.push(`${file}: ${link} -> missing ${path}`); continue; }
    if (anchor && path.endsWith('.md') && !(await anchors(path)).has(anchor)) problems.push(`${file}: ${link} -> no heading #${anchor} in ${path}`);
  }
}

// The quickstart's main.js block must start with the recipe's import and contain its
// function body as one unbroken run of lines.
const recipe = (await readFile(join(root, 'docs/recipes/quickstart.ts'), 'utf8')).split('\n');
const page = await readFile(join(root, 'docs/quickstart.md'), 'utf8');
const block = page.match(/Then create `public\/main\.js`:\n\n```js\n([\s\S]*?)\n```/)?.[1].split('\n');
const first = recipe.findIndex(line => line.startsWith('export async function'));
const last = first < 0 ? -1 : recipe.indexOf('}', first);
if (!block || first < 0 || last < 0) {
  problems.push('docs/quickstart.md or docs/recipes/quickstart.ts: cannot find the main.js block or the recipe function');
} else {
  const body = recipe.slice(first + 1, last + 1);
  const start = block.findIndex(line => line.startsWith('async function'));
  const same = start >= 0 && body.every((line, i) => block[start + 1 + i] === line);
  if (block[0] !== recipe[0] || !same) problems.push('docs/quickstart.md: main.js no longer matches docs/recipes/quickstart.ts line for line');
}

for (const entry of waiting) console.log(`Allowed while pending: ${entry}`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Checked ${checked} links in ${files.length} files, and the quickstart against its recipe.`);

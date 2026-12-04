// Fetch a grammar file from a GitHub link, for the Import dialog.
//
// Links to a file on github.com (…/blob/<branch>/<path>) are turned into their
// raw.githubusercontent.com address, which allows cross-origin reads. ANTLR
// grammars are often split into a parser and a lexer, so when an ANTLR file
// names other grammars (options { tokenVocab = X; } or import X;) those are
// fetched from the same folder and appended, as long as they exist.

export interface GithubFile {
  /** raw.githubusercontent.com address of the file */
  raw: string;
  /** github.com address of the file, for messages */
  page: string;
  fileName: string;
}

export interface FetchedGrammar {
  text: string;
  fileName: string;
  /** every file that went into text, main file first */
  files: string[];
  /** files the main one names that couldn't be fetched */
  missing: string[];
}

export type Fetcher = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const MAX_BYTES = 2_000_000;
const MAX_FILES = 8;
/** How long to wait for each file before giving up */
export const FETCH_TIMEOUT_MS = 20_000;

/** Work out the raw address of a GitHub file link, or say why the link can't be used. */
export function parseGithubUrl(input: string): GithubFile | { error: string } {
  const s = input.trim();
  if (!s) return { error: 'Paste a link to a grammar file on GitHub first.' };
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return { error: "That isn't a web address. Paste a link such as https://github.com/owner/repo/blob/main/grammar.g4." };
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (!host.includes('.') || /\s|%20/.test(u.hostname)) return { error: "That isn't a web address. Paste a link such as https://github.com/owner/repo/blob/main/grammar.g4." };
  const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const make = (owner: string, repo: string, rest: string[]): GithubFile => {
    const path = rest.map(encodeURIComponent).join('/');
    return {
      raw: `https://raw.githubusercontent.com/${owner}/${repo}/${path}`,
      page: `https://github.com/${owner}/${repo}/blob/${path}`,
      fileName: rest[rest.length - 1],
    };
  };
  if (host === 'raw.githubusercontent.com') {
    if (parts.length < 4) return { error: 'That raw.githubusercontent.com link is missing the branch or the file path.' };
    return make(parts[0], parts[1], parts.slice(2));
  }
  if (host !== 'github.com') return { error: `Only links to files on GitHub can be fetched, and this one is on ${u.hostname}. Open the page, copy the grammar and paste it below instead.` };
  if (parts.length < 2) return { error: 'That link is missing the repository. Open the grammar file on GitHub and copy the link from the address bar.' };
  const [owner, repo, kind, ...rest] = parts;
  if (!kind) return { error: "That's a link to a whole repository. Open the grammar file itself on GitHub and copy that link." };
  if (kind === 'tree') return { error: "That's a link to a folder. Open the grammar file inside it and copy that link." };
  if (kind !== 'blob' && kind !== 'raw') return { error: "That GitHub link doesn't point at a file. Open the grammar file on GitHub and copy the link from the address bar." };
  if (rest.length < 2) return { error: 'That link is missing the branch or the file path.' };
  return make(owner, repo, rest);
}

/** Names of other grammars an ANTLR file depends on: its tokenVocab and any import statements. */
export function antlrDependencies(text: string): string[] {
  const out = new Set<string>();
  // tokenVocab may sit inside an options block that spans several lines
  for (const m of text.matchAll(/\btokenVocab\s*=\s*['"]?([A-Za-z_]\w*)/g)) out.add(m[1]);
  for (const m of text.matchAll(/^\s*import\s+([A-Za-z_]\w*(?:\s*=\s*[A-Za-z_]\w*)?(?:\s*,\s*[A-Za-z_]\w*(?:\s*=\s*[A-Za-z_]\w*)?)*)\s*;/gm)) {
    for (const item of m[1].split(',')) out.add(item.split('=').pop()!.trim());
  }
  return [...out];
}

async function fetchText(raw: string, page: string, fetcher: Fetcher, timeoutMs: number): Promise<string | { error: string; status?: number }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const timedOut = { error: `GitHub didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Check your connection and try again.` };
  let res, text: string;
  try {
    // abort() stops a real fetch, and the race also covers a fetcher that ignores the signal
    const stop = new Promise<never>((_, reject) => ctl.signal.addEventListener('abort', () => reject(new Error('timeout'))));
    res = await Promise.race([fetcher(raw, { signal: ctl.signal }), stop]);
    if (res.status === 404) return { error: `GitHub has no file at ${page}. Check the link, or whether the repository is private.`, status: 404 };
    if (!res.ok) return { error: `GitHub answered with an error (status ${res.status}). Try again in a moment.`, status: res.status };
    text = await Promise.race([res.text(), stop]);
  } catch {
    return ctl.signal.aborted ? timedOut : { error: "Couldn't reach GitHub. Check your connection and try again." };
  } finally {
    clearTimeout(timer);
  }
  if (text.length > MAX_BYTES) return { error: 'That file is too large to import (over 2 MB).' };
  if (text.includes('\0')) return { error: "That file isn't text, so it can't be a grammar." };
  if (/^\s*<!doctype html|^\s*<html[\s>]/i.test(text)) return { error: "That link returned a web page, not a grammar file." };
  if (!text.trim()) return { error: 'That file is empty.' };
  return text;
}

/** Fetch a grammar from a GitHub file link. ANTLR grammars bring along the lexer and imports they name. */
export async function fetchGithubGrammar(
  input: string,
  fetcher: Fetcher = (u, init) => fetch(u, init),
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<FetchedGrammar | { error: string }> {
  const file = parseGithubUrl(input);
  if ('error' in file) return file;
  const main = await fetchText(file.raw, file.page, fetcher, timeoutMs);
  if (typeof main !== 'string') return { error: main.error };
  const result: FetchedGrammar = { text: main, fileName: file.fileName, files: [file.fileName], missing: [] };
  if (!/\.g4$/i.test(file.fileName)) return result;

  const dir = file.raw.slice(0, file.raw.lastIndexOf('/') + 1);
  const pageDir = file.page.slice(0, file.page.lastIndexOf('/') + 1);
  const seen = new Set([file.fileName.replace(/\.g4$/i, '')]);
  const queue = antlrDependencies(main);
  const parts = [main];
  while (queue.length && result.files.length < MAX_FILES) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const text = await fetchText(dir + encodeURIComponent(name) + '.g4', pageDir + name + '.g4', fetcher, timeoutMs);
    if (typeof text !== 'string') {
      result.missing.push(name + '.g4');
      continue;
    }
    result.files.push(name + '.g4');
    parts.push(`// ---- ${name}.g4 (fetched from the same folder) ----\n\n${text}`);
    queue.push(...antlrDependencies(text));
  }
  // the imports are now part of the text, so drop the statements that name them
  const fetched = new Set(result.files.map((f) => f.replace(/\.g4$/i, '')));
  result.text = parts
    .map((p) =>
      p.replace(/^\s*import\s+([^;]*);[ \t]*$/gm, (stmt, list: string) =>
        list.split(',').every((i) => fetched.has(i.split('=').pop()!.trim())) ? '' : stmt,
      ),
    )
    .join('\n\n');
  return result;
}

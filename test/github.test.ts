import { describe, expect, test } from 'vitest';
import { antlrDependencies, fetchGithubGrammar, Fetcher, parseGithubUrl } from '../src/grammar/github';

const files: Record<string, string> = {
  'https://raw.githubusercontent.com/o/r/main/g/P.g4': 'parser grammar P;\noptions { tokenVocab = L; }\nimport Common;\ns : A ;',
  'https://raw.githubusercontent.com/o/r/main/g/L.g4': "lexer grammar L;\nimport Chars;\nA : 'a' ;",
  'https://raw.githubusercontent.com/o/r/main/g/Chars.g4': "lexer grammar Chars;\nfragment D : [0-9] ;",
  'https://raw.githubusercontent.com/o/r/main/x.abnf': 'a = "x"\n',
  'https://raw.githubusercontent.com/o/r/main/page.g4': '<!DOCTYPE html><html></html>',
  'https://raw.githubusercontent.com/o/r/main/bin.g4': 'a\0b',
};
const fake: Fetcher = async (url) => {
  if (url.includes('offline')) throw new TypeError('Failed to fetch');
  if (url.includes('busy')) return { ok: false, status: 503, text: async () => '' };
  const body = files[url];
  return body === undefined ? { ok: false, status: 404, text: async () => '404: Not Found' } : { ok: true, status: 200, text: async () => body };
};

describe('parseGithubUrl', () => {
  test('turns a file link into its raw address', () => {
    expect(parseGithubUrl('https://github.com/antlr/grammars-v4/blob/master/json/JSON.g4#L3')).toEqual({
      raw: 'https://raw.githubusercontent.com/antlr/grammars-v4/master/json/JSON.g4',
      page: 'https://github.com/antlr/grammars-v4/blob/master/json/JSON.g4',
      fileName: 'JSON.g4',
    });
    expect(parseGithubUrl('github.com/o/r/raw/main/a b.abnf?x=1')).toMatchObject({ raw: 'https://raw.githubusercontent.com/o/r/main/a%20b.abnf', fileName: 'a b.abnf' });
    expect(parseGithubUrl(' https://raw.githubusercontent.com/o/r/main/x.peggy ')).toMatchObject({ raw: 'https://raw.githubusercontent.com/o/r/main/x.peggy' });
  });
  test.each([
    ['', /Paste a link/],
    ['http://', /isn't a web address/],
    ['not a url', /isn't a web address/],
    ['https://example.com/x.g4', /only links to files on GitHub|on example\.com/i],
    ['https://github.com/antlr', /missing the repository/],
    ['https://github.com/antlr/grammars-v4', /whole repository/],
    ['https://github.com/antlr/grammars-v4/tree/master/json', /folder/],
    ['https://github.com/antlr/grammars-v4/issues/12', /doesn't point at a file/],
    ['https://github.com/o/r/blob/main', /missing the branch or the file path/],
    ['https://raw.githubusercontent.com/o/r/main', /missing the branch or the file path/],
  ])('explains why %j cannot be used', (url, msg) => {
    const r = parseGithubUrl(url);
    expect('error' in r && r.error).toMatch(msg);
  });
});

test('antlrDependencies finds tokenVocab and imports', () => {
  expect(antlrDependencies("parser grammar P;\noptions {\n  superClass = Base;\n  tokenVocab = 'PLexer';\n}\nimport A, B = C;\nr : IMPORT ;")).toEqual(['PLexer', 'A', 'C']);
  expect(antlrDependencies("grammar G;\nIMPORT : 'import' ;")).toEqual([]);
});

describe('fetchGithubGrammar', () => {
  test('fetches a file', async () => {
    expect(await fetchGithubGrammar('https://github.com/o/r/blob/main/x.abnf', fake)).toEqual({ text: 'a = "x"\n', fileName: 'x.abnf', files: ['x.abnf'], missing: [] });
  });
  test('brings along the lexer and imports an ANTLR grammar names', async () => {
    const r = await fetchGithubGrammar('https://github.com/o/r/blob/main/g/P.g4', fake);
    if ('error' in r) throw new Error(r.error);
    expect(r.files).toEqual(['P.g4', 'L.g4', 'Chars.g4']);
    expect(r.missing).toEqual(['Common.g4']);
    expect(r.text).toMatch(/^parser grammar P;/);
    expect(r.text).toContain('import Common;'); // not found, so left in place
    expect(r.text).not.toContain('import Chars;');
    expect(r.text).toContain("A : 'a' ;");
    expect(r.text).toContain('fragment D');
  });
  test.each([
    ['https://github.com/o/r/blob/main/nope.g4', /no file at https:\/\/github\.com\/o\/r\/blob\/main\/nope\.g4/],
    ['https://github.com/o/r/blob/busy/x.g4', /status 503/],
    ['https://github.com/o/r/blob/offline/x.g4', /Couldn't reach GitHub/],
    ['https://github.com/o/r/blob/main/page.g4', /web page/],
    ['https://github.com/o/r/blob/main/bin.g4', /isn't text/],
    ['https://github.com/o/r/tree/main/g', /folder/],
  ])('reports a problem with %s', async (url, msg) => {
    const r = await fetchGithubGrammar(url, fake);
    expect('error' in r && r.error).toMatch(msg);
  });
  test('gives up on a file that never arrives', async () => {
    const never: Fetcher = () => new Promise(() => {});
    const r = await fetchGithubGrammar('https://github.com/o/r/blob/main/x.g4', never, 50);
    expect('error' in r && r.error).toMatch(/didn't answer within/);
  });
  test('gives up on a body that never finishes', async () => {
    const stalls: Fetcher = async () => ({ ok: true, status: 200, text: () => new Promise(() => {}) });
    const r = await fetchGithubGrammar('https://github.com/o/r/blob/main/x.g4', stalls, 50);
    expect('error' in r && r.error).toMatch(/didn't answer within/);
  });
});

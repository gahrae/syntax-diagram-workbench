// Grammar matching engine.
//
// This file is plain JavaScript on purpose: the web app imports it, and the
// "Generate JavaScript validator" feature copies it verbatim into the script
// it produces. Everything above the EXPORTS marker must stay self-contained.
//
// How it works
// ------------
// For every expression and start position the engine computes the *set* of
// positions where a match could end. Because it keeps every possibility
// instead of committing to the first choice that works (as a PEG or a simple
// recursive-descent parser would), it accepts exactly the language the EBNF
// describes, ambiguous grammars included. Results for (rule, position) are
// memoised, and left-recursive rules such as
//     expression ::= expression "+" expression | number
// are handled by re-evaluating the rule until its result set stops growing.
//
// Syntactic and lexical rules: when the grammar names a @skip rule (usually
// whitespace and comments), it is skipped before every terminal and before
// every lexical (@lexical) rule used from a syntactic rule. Inside lexical
// rules nothing is skipped. A lexical rule used from a syntactic rule is a
// token and takes the longest match it can, the way a lexer would. For the
// same reason, inside lexical rules "a - b" first takes the longest match of
// a and then rejects it if b matches exactly the same text.
//
// Two directives adjust this: @noskip rules are lexical rules used without
// skipping first, so they can see the whitespace before the next token (for
// example to notice a line break). @syntactic rules go back to skipping
// between tokens even when used inside a lexical rule (for example the
// \${ ... } parts of a template string).
//
// &x and !x look ahead: they succeed when x would (or would not) match here,
// and consume nothing. Keyword-like terminals ("if", "var") used in
// syntactic rules must not be followed by a letter, digit, "_" or "$", so
// "variable" is never read as "var" followed by "iable".

function createValidator(grammar, options) {
  options = options || {};
  var maxSteps = options.maxSteps || 50000000;
  var rules = grammar.rules;
  var index = new Map();
  rules.forEach(function (r, i) {
    if (!index.has(r.name)) index.set(r.name, i);
  });
  var lexicalSet = new Set(grammar.lexical || []);
  var noskipSet = new Set(grammar.noskip || []);
  var syntacticSet = new Set(grammar.syntactic || []);
  var skipIdx = grammar.skip != null && index.has(grammar.skip) ? index.get(grammar.skip) : -1;
  var isSyn = rules.map(function (r) {
    return syntacticSet.has(r.name);
  });
  var isNoSkip = rules.map(function (r) {
    return noskipSet.has(r.name) && !syntacticSet.has(r.name);
  });
  var isLex = rules.map(function (r, i) {
    return !isSyn[i] && (lexicalSet.has(r.name) || isNoSkip[i] || index.get(r.name) === skipIdx);
  });
  var nextId = 0;
  var WORD_LIT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

  function describeChar(cp) {
    if (cp === 10) return '\\n';
    if (cp === 9) return '\\t';
    if (cp === 13) return '\\r';
    if (cp < 32 || cp === 127) return '\\u{' + cp.toString(16) + '}';
    var c = String.fromCodePoint(cp);
    return c === ']' || c === '\\' || c === '-' || c === '^' ? '\\' + c : c;
  }

  // Each compiled node remembers its path in the rule ("0.2.1"), the same
  // path the diagrams use, so traces and failures can point at a box.
  function compile(e, path) {
    var node = { k: e.k, id: nextId++, path: path };
    var sub = function (x, i) {
      return compile(x, path === '' ? String(i) : path + '.' + i);
    };
    switch (e.k) {
      case 'lit':
        node.v = e.v;
        node.word = WORD_LIT.test(e.v);
        node.desc = JSON.stringify(e.v);
        break;
      case 'ref':
        if (!index.has(e.name)) throw new Error('Undefined rule "' + e.name + '"');
        node.idx = index.get(e.name);
        break;
      case 'class':
        node.ranges = e.ranges.slice().sort(function (a, b) {
          return a[0] - b[0];
        });
        node.neg = !!e.neg;
        node.desc =
          '[' +
          (e.neg ? '^' : '') +
          node.ranges
            .map(function (r) {
              return r[0] === r[1] ? describeChar(r[0]) : describeChar(r[0]) + '-' + describeChar(r[1]);
            })
            .join('') +
          ']';
        break;
      case 'any':
        node.desc = 'any character';
        break;
      case 'seq':
      case 'alt':
        node.items = e.items.map(sub);
        break;
      case 'opt':
      case 'star':
        node.e = sub(e.e, 0);
        break;
      case 'plus':
        node.e = sub(e.e, 0);
        node.rest = { k: 'star', id: nextId++, e: node.e, path: path };
        break;
      case 'except':
        node.e = sub(e.e, 0);
        node.not = sub(e.not, 1);
        break;
      case 'look':
        node.e = sub(e.e, 0);
        node.neg = !!e.neg;
        break;
      case 'empty':
        break;
      default:
        throw new Error('Unknown expression kind "' + e.k + '"');
    }
    return node;
  }

  var compiled = rules.map(function (r) {
    return compile(r.expr, '');
  });

  function inClass(node, cp) {
    var rs = node.ranges;
    var lo = 0;
    var hi = rs.length - 1;
    var found = false;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (cp < rs[mid][0]) hi = mid - 1;
      else if (cp > rs[mid][1]) lo = mid + 1;
      else {
        found = true;
        break;
      }
    }
    return node.neg ? !found : found;
  }

  function isWordChar(c) {
    return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
  }

  // opts.trace: tree nodes list the diagram paths they used (node.used).
  // opts.ambiguity: report the smallest part of the input that the grammar
  // can match in more than one way (result.ambiguity).
  function validate(text, startName, opts) {
    opts = opts || {};
    var n = text.length;
    var startIdx = startName != null ? index.get(startName) : grammar.start != null && index.has(grammar.start) ? index.get(grammar.start) : 0;
    if (startIdx === undefined || !rules.length) {
      return { ok: false, error: { message: 'Unknown start rule "' + startName + '"', pos: 0, line: 1, column: 1, expected: [] } };
    }
    var NONE = [];
    var steps = 0;
    var memo = new Map();
    var finalKeys = new Set();
    var depthOf = new Map();
    var stackLen = 0;
    var lowLink = Infinity;
    var farPos = -1;
    var farExp = new Map(); // what was expected -> { group, rule, path }
    var curRule = null; // syntactic rule being evaluated (used to group expected items)
    var siteRule = null; // innermost rule being evaluated
    var curPath = '';
    var quiet = 0;
    var tokenStart = -1;
    var skipCache = new Map();

    function fail(pos, what, path) {
      if (quiet || pos <= tokenStart) return;
      var site = { group: curRule, rule: siteRule, path: path === undefined ? curPath : path };
      if (pos > farPos) {
        farPos = pos;
        farExp = new Map([[what, site]]);
      } else if (pos === farPos && !farExp.has(what)) farExp.set(what, site);
    }

    function skip(pos) {
      if (skipIdx < 0) return pos;
      var cached = skipCache.get(pos);
      if (cached !== undefined) return cached;
      var p = pos;
      quiet++;
      for (;;) {
        var r = evalRule(skipIdx, p, true);
        var max = -1;
        for (var i = 0; i < r.length; i++) if (r[i] > max) max = r[i];
        if (max <= p) break;
        p = max;
      }
      quiet--;
      skipCache.set(pos, p);
      return p;
    }

    function closure(node, starts, lex) {
      var result = new Set(starts);
      var frontier = starts.slice();
      while (frontier.length) {
        var p = frontier.pop();
        var ends = m(node.e, p, lex);
        for (var i = 0; i < ends.length; i++) {
          var e = ends[i];
          if (e > p && !result.has(e)) {
            result.add(e);
            frontier.push(e);
          }
        }
      }
      return Array.from(result);
    }

    function m(node, pos, lex) {
      if (++steps > maxSteps) throw new BudgetError();
      var p, cp, i, j, out, r;
      switch (node.k) {
        case 'lit':
          p = lex ? pos : skip(pos);
          if (text.startsWith(node.v, p)) {
            var e = p + node.v.length;
            if (!lex && node.word && e < n && isWordChar(text.charCodeAt(e))) {
              fail(p, node.desc, node.path);
              return NONE;
            }
            return [e];
          }
          fail(p, node.desc, node.path);
          return NONE;
        case 'class':
        case 'any':
          p = lex ? pos : skip(pos);
          if (p < n) {
            cp = text.codePointAt(p);
            if (node.k === 'any' || inClass(node, cp)) return [p + (cp > 0xffff ? 2 : 1)];
          }
          fail(p, node.desc, node.path);
          return NONE;
        case 'empty':
          return [pos];
        case 'seq':
          out = [pos];
          for (i = 0; i < node.items.length; i++) {
            if (out.length === 1) {
              out = m(node.items[i], out[0], lex);
            } else {
              var next = new Set();
              for (j = 0; j < out.length; j++) {
                r = m(node.items[i], out[j], lex);
                for (var k = 0; k < r.length; k++) next.add(r[k]);
              }
              out = Array.from(next);
            }
            if (!out.length) return NONE;
          }
          return out;
        case 'alt':
          var set = new Set();
          for (i = 0; i < node.items.length; i++) {
            r = m(node.items[i], pos, lex);
            for (j = 0; j < r.length; j++) set.add(r[j]);
          }
          return Array.from(set);
        case 'opt':
          r = m(node.e, pos, lex);
          return r.indexOf(pos) >= 0 ? r : [pos].concat(r);
        case 'star':
          return closure(node, [pos], lex);
        case 'plus':
          r = m(node.e, pos, lex);
          return r.length ? closure(node, r, lex) : NONE;
        case 'except':
          var exFar = farPos;
          var exExp = new Map(farExp);
          r = m(node.e, pos, lex);
          if (!r.length) return r;
          // In lexical rules "a - b" takes the longest match of a first, so
          // name - reserved-word rejects "class" instead of accepting "clas".
          if (lex && r.length > 1) r = [Math.max.apply(null, r)];
          quiet++;
          var not = new Set(m(node.not, pos, lex));
          quiet--;
          if (!not.size) return r;
          out = r.filter(function (x) {
            return !not.has(x);
          });
          if (!out.length) {
            // everything matched was excluded: what the base tried is not interesting
            farPos = exFar;
            farExp = exExp;
          }
          return out;
        case 'look':
          // &x / !x: check what comes next without consuming it
          if (node.neg) {
            quiet++;
            r = m(node.e, pos, lex);
            quiet--;
            if (!r.length) return [pos];
            if (node.e.k === 'any') fail(lex ? pos : skip(pos), 'end of input', node.path);
            return NONE;
          }
          return m(node.e, pos, lex).length ? [pos] : NONE;
        case 'ref':
          return callRule(node.idx, pos, lex, node.path);
      }
      throw new Error('bad node');
    }

    function callRule(idx, pos, lex, refPath) {
      // @syntactic rules always skip between tokens, even inside a lexical rule
      if (isSyn[idx] || (!lex && !isLex[idx])) return evalRule(idx, pos, false);
      // A lexical rule. Failures inside it at its own start position are
      // reported as the rule's name ("expected name") rather than as the
      // characters it was looking for.
      var p = lex || isNoSkip[idx] ? pos : skip(pos);
      var savedToken = tokenStart;
      var savedFar = farPos;
      var savedExp = lex ? null : new Map(farExp);
      tokenStart = p;
      // a @noskip rule is reported by its name only
      if (isNoSkip[idx]) quiet++;
      var r = evalRule(idx, p, true);
      if (isNoSkip[idx]) quiet--;
      tokenStart = savedToken;
      if (!r.length) fail(isNoSkip[idx] && !lex ? skip(p) : p, rules[idx].name, refPath);
      else if (!lex) {
        // a token used from a syntactic rule: forget what it tried internally,
        // and take the longest match, the way a lexer would
        farPos = savedFar;
        farExp = savedExp;
        if (r.length > 1) r = [Math.max.apply(null, r)];
      }
      return r;
    }

    function evalRule(idx, pos, lex) {
      var key = (idx * 2 + (lex ? 1 : 0)) * (n + 1) + pos;
      if (finalKeys.has(key)) return memo.get(key);
      var d0 = depthOf.get(key);
      if (d0 !== undefined) {
        // left recursion: use the current approximation and remember the dependency
        if (d0 < lowLink) lowLink = d0;
        return memo.get(key) || NONE;
      }
      var depth = stackLen++;
      depthOf.set(key, depth);
      var savedRule = curRule;
      var savedSite = siteRule;
      curRule = lex ? null : rules[idx].name; // only syntactic rules group their alternatives
      siteRule = rules[idx].name;
      var savedLow = lowLink;
      var merged;
      for (;;) {
        lowLink = Infinity;
        var r = m(compiled[idx], pos, lex);
        var old = memo.get(key) || NONE;
        if (!old.length) merged = r;
        else {
          var ms = new Set(old);
          for (var i = 0; i < r.length; i++) ms.add(r[i]);
          merged = ms.size === old.length ? old : Array.from(ms);
        }
        memo.set(key, merged);
        if (merged.length > old.length && lowLink <= depth) continue;
        break;
      }
      stackLen--;
      depthOf.delete(key);
      curRule = savedRule;
      siteRule = savedSite;
      if (lowLink >= depth) finalKeys.add(key);
      var low = lowLink >= depth ? Infinity : lowLink;
      lowLink = Math.min(savedLow, low);
      return merged;
    }

    // ---- parse tree reconstruction --------------------------------------
    var deriveMemo = new Map();
    var deriving = new Set();

    var trace = !!opts.trace;

    function derive(node, pos, end, lex) {
      var key = node.id + ':' + pos + ':' + end + ':' + (lex ? 1 : 0);
      if (deriveMemo.has(key)) return deriveMemo.get(key);
      if (deriving.has(key)) return null;
      deriving.add(key);
      var res = deriveUncached(node, pos, end, lex);
      // with tracing on, every node that took part leaves a { mark: path } entry
      if (res && trace) res = [{ mark: node.path, s: pos, e: end }].concat(res);
      deriving.delete(key);
      deriveMemo.set(key, res);
      return res;
    }

    function deriveSeq(items, i, pos, end, lex) {
      if (i === items.length) return pos === end ? [] : null;
      var ends = m(items[i], pos, lex);
      for (var j = 0; j < ends.length; j++) {
        var e = ends[j];
        if (e > end || (i === items.length - 1 && e !== end)) continue;
        var a = derive(items[i], pos, e, lex);
        if (!a) continue;
        var b = deriveSeq(items, i + 1, e, end, lex);
        if (b) return a.concat(b);
      }
      return null;
    }

    function deriveUncached(node, pos, end, lex) {
      var i, a, b, ends, e, p;
      switch (node.k) {
        case 'lit':
        case 'class':
        case 'any':
          if (m(node, pos, lex).indexOf(end) < 0) return null;
          if (lex) return [];
          p = skip(pos);
          var tok = { token: text.slice(p, end), start: p, end: end };
          if (trace) tok.at = node.path;
          return [tok];
        case 'empty':
          return pos === end ? [] : null;
        case 'seq':
          return deriveSeq(node.items, 0, pos, end, lex);
        case 'alt':
          for (i = 0; i < node.items.length; i++) {
            if (m(node.items[i], pos, lex).indexOf(end) < 0) continue;
            a = derive(node.items[i], pos, end, lex);
            if (a) return a;
          }
          return null;
        case 'opt':
          if (pos === end) return [];
          return derive(node.e, pos, end, lex);
        case 'star':
          if (pos === end) return [];
          ends = m(node.e, pos, lex);
          for (i = 0; i < ends.length; i++) {
            e = ends[i];
            if (e <= pos || e > end) continue;
            a = derive(node.e, pos, e, lex);
            if (!a) continue;
            b = derive(node, e, end, lex);
            if (b) return a.concat(b);
          }
          return null;
        case 'plus':
          ends = m(node.e, pos, lex);
          for (i = 0; i < ends.length; i++) {
            e = ends[i];
            if (e > end) continue;
            a = derive(node.e, pos, e, lex);
            if (!a) continue;
            b = e === end ? [] : derive(node.rest, e, end, lex);
            if (b) return a.concat(b);
          }
          return null;
        case 'except':
          if (m(node.not, pos, lex).indexOf(end) >= 0) return null;
          return derive(node.e, pos, end, lex);
        case 'look':
          return pos === end && m(node, pos, lex).length ? [] : null;
        case 'ref':
          var lexical = !isSyn[node.idx] && (lex || isLex[node.idx]);
          p = !lex && lexical && !isNoSkip[node.idx] ? skip(pos) : pos;
          if (evalRule(node.idx, p, lexical).indexOf(end) < 0) return null;
          var kids = derive(compiled[node.idx], p, end, lexical);
          if (!kids) return null;
          var start = lexical ? p : Math.min(skip(pos), end);
          var made = makeNode(node.idx, start, end, lexical, kids);
          if (trace) made.at = node.path;
          return [made];
      }
      return null;
    }

    function makeNode(idx, start, end, lexical, kids) {
      var t = { rule: rules[idx].name, start: start, end: end, lexical: lexical, children: kids };
      if (trace) {
        t.used = [];
        t.spans = {};
        t.children = [];
        for (var i = 0; i < kids.length; i++) {
          var k = kids[i];
          if (k.mark !== undefined) {
            if (!t.spans[k.mark]) {
              t.used.push(k.mark);
              t.spans[k.mark] = [];
            }
            t.spans[k.mark].push([k.s, k.e]);
          } else t.children.push(k);
        }
      }
      return t;
    }

    // ---- ambiguity --------------------------------------------------------
    // Counts the ways (0, 1 or "2 or more") a node can match text[pos..end],
    // following the same choices as derive(). Tokens used from syntactic rules
    // count once, as a lexer would see them, so harmless ambiguity inside a
    // token or in whitespace is not reported.
    var countMemo = new Map();
    var mMemo = new Map();
    var counting = new Set();
    var ambiguous = null;
    var cut = false; // set when a result depended on cutting a cycle, so it must not be memoised

    function mc(node, pos, lex) {
      if (node.k === 'ref') return m(node, pos, lex);
      var key = node.id + ':' + pos + ':' + (lex ? 1 : 0);
      var r = mMemo.get(key);
      if (!r) {
        r = m(node, pos, lex);
        mMemo.set(key, r);
      }
      return r;
    }

    function count(node, pos, end, lex) {
      if (++steps > maxSteps) throw new BudgetError();
      var key = node.id + ':' + pos + ':' + end + ':' + (lex ? 1 : 0);
      var c = countMemo.get(key);
      if (c !== undefined) return c;
      if (counting.has(key)) {
        cut = true;
        return 0;
      }
      counting.add(key);
      var savedCut = cut;
      cut = false;
      c = Math.min(2, countUncached(node, pos, end, lex));
      counting.delete(key);
      if (!cut) countMemo.set(key, c);
      cut = cut || savedCut;
      return c;
    }

    function countSeq(node, i, pos, end, lex) {
      var items = node.items;
      if (i === items.length) return pos === end ? 1 : 0;
      var key = node.id + '/' + i + ':' + pos + ':' + end + ':' + (lex ? 1 : 0);
      var c = countMemo.get(key);
      if (c !== undefined) return c;
      c = 0;
      var savedCut = cut;
      cut = false;
      var ends = mc(items[i], pos, lex);
      for (var j = 0; j < ends.length && c < 2; j++) {
        var e = ends[j];
        if (e > end || (i === items.length - 1 && e !== end)) continue;
        var b = countSeq(node, i + 1, e, end, lex);
        if (b) c += count(items[i], pos, e, lex) * b;
      }
      c = Math.min(2, c);
      if (!cut) countMemo.set(key, c);
      cut = cut || savedCut;
      return c;
    }

    function countRepeat(node, pos, end, lex, first) {
      // ways to split text[pos..end] into one or more non-empty matches of node.e
      var c = 0;
      var ends = mc(node.e, pos, lex);
      for (var i = 0; i < ends.length && c < 2; i++) {
        var e = ends[i];
        if (e > end || (e <= pos && !first)) continue;
        var a = count(node.e, pos, e, lex);
        if (!a) continue;
        c += a * (e === end ? 1 : e > pos ? count(node.k === 'plus' ? node.rest : node, e, end, lex) : 0);
      }
      return c;
    }

    function countUncached(node, pos, end, lex) {
      var i, c;
      switch (node.k) {
        case 'lit':
        case 'class':
        case 'any':
          return mc(node, pos, lex).indexOf(end) >= 0 ? 1 : 0;
        case 'empty':
          return pos === end ? 1 : 0;
        case 'seq':
          return countSeq(node, 0, pos, end, lex);
        case 'alt':
          c = 0;
          for (i = 0; i < node.items.length && c < 2; i++) {
            if (mc(node.items[i], pos, lex).indexOf(end) >= 0) c += count(node.items[i], pos, end, lex);
          }
          return c;
        case 'opt':
          return (pos === end ? 1 : 0) + (mc(node.e, pos, lex).indexOf(end) >= 0 ? count(node.e, pos, end, lex) : 0);
        case 'star':
          return pos === end ? 1 : countRepeat(node, pos, end, lex, false);
        case 'plus':
          return countRepeat(node, pos, end, lex, true);
        case 'except':
          if (m(node.not, pos, lex).indexOf(end) >= 0) return 0;
          return count(node.e, pos, end, lex);
        case 'look':
          return pos === end && m(node, pos, lex).length ? 1 : 0;
        case 'ref':
          var lexical = !isSyn[node.idx] && (lex || isLex[node.idx]);
          var p = !lex && lexical && !isNoSkip[node.idx] ? skip(pos) : pos;
          if (evalRule(node.idx, p, lexical).indexOf(end) < 0) return 0;
          // a token: the lexer sees one token, whatever its insides
          if (lexical && !lex && skipIdx >= 0) return 1;
          c = count(compiled[node.idx], p, end, lexical);
          var s0 = lexical ? p : Math.min(skip(p), end);
          if (c > 1 && (!ambiguous || end - s0 < ambiguous.end - ambiguous.start)) {
            ambiguous = { rule: rules[node.idx].name, start: s0, end: end, text: text.slice(s0, end) };
          }
          return c;
      }
      return 0;
    }

    function lineCol(pos) {
      var line = 1;
      var col = 1;
      for (var i = 0; i < pos && i < n; i++) {
        if (text.charCodeAt(i) === 10) {
          line++;
          col = 1;
        } else col++;
      }
      return { line: line, column: col };
    }

    var lexStart = skipIdx < 0 || isLex[startIdx];
    try {
      var ends = evalRule(startIdx, 0, lexStart);
      var best = -1;
      var full = -1;
      for (var i = 0; i < ends.length; i++) {
        var e = lexStart ? ends[i] : skip(ends[i]);
        if (e === n) full = ends[i];
        if (e > best) best = e;
      }
      if (full >= 0) {
        var tree = null;
        if (options.tree !== false) {
          quiet++;
          var kids = derive(compiled[startIdx], 0, full, lexStart);
          quiet--;
          tree = makeNode(startIdx, lexStart ? 0 : Math.min(skip(0), full), full, lexStart, kids || []);
        }
        var result = { ok: true, tree: tree, steps: steps };
        if (opts.ambiguity) {
          quiet++;
          var limit = steps + (opts.ambiguitySteps || 3000000);
          var savedMax = maxSteps;
          maxSteps = limit;
          try {
            var total = count(compiled[startIdx], 0, full, lexStart);
            if (total > 1 && !ambiguous) ambiguous = { rule: rules[startIdx].name, start: 0, end: full, text: text.slice(0, full) };
            result.ambiguity = ambiguous;
          } catch (err) {
            if (!(err instanceof BudgetError)) throw err;
            result.ambiguity = undefined; // too costly to tell
          }
          maxSteps = savedMax;
          quiet--;
        }
        return result;
      }
      var pos = farPos;
      // Four or more alternatives from one rule (say, every infix operator)
      // are reported as that rule's name.
      var perRule = new Map();
      var sites = [];
      farExp.forEach(function (site) {
        if (site.group != null) perRule.set(site.group, (perRule.get(site.group) || 0) + 1);
        if (site.rule != null) sites.push({ rule: site.rule, path: site.path });
      });
      var expSet = new Set();
      farExp.forEach(function (site, what) {
        expSet.add(site.group != null && perRule.get(site.group) >= 4 ? site.group : what);
      });
      var expected = Array.from(expSet);
      if (best > pos) {
        pos = best;
        expected = ['end of input'];
        sites = [];
      } else if (best === pos && best >= 0) expected.push('end of input');
      if (pos < 0) pos = 0;
      var lc = lineCol(pos);
      var found = pos >= n ? 'end of input' : JSON.stringify(String.fromCodePoint(text.codePointAt(pos)));
      var exp = expected.length > 1 ? expected.slice(0, -1).join(', ') + ' or ' + expected[expected.length - 1] : expected[0] || 'nothing';
      return {
        ok: false,
        steps: steps,
        error: {
          pos: pos,
          line: lc.line,
          column: lc.column,
          expected: expected,
          sites: sites,
          found: found,
          message: 'Line ' + lc.line + ', column ' + lc.column + ': expected ' + exp + ' but found ' + found,
        },
      };
    } catch (err) {
      if (err instanceof BudgetError) {
        return {
          ok: false,
          steps: steps,
          error: { pos: 0, line: 1, column: 1, expected: [], found: '', message: 'Gave up after ' + maxSteps + ' steps. The input may be too large for this grammar.' },
        };
      }
      throw err;
    }
  }

  return { validate: validate, ruleNames: rules.map(function (r) { return r.name; }) };
}

function BudgetError() {}

// EXPORTS (everything below this line is dropped from generated scripts)
export { createValidator };

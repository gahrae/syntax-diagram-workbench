export const HELP_HTML = `
<h2>Syntax Diagram Workbench</h2>
<p>Design a grammar, see it as railroad diagrams, view it in other notations, test input against it,
and generate a standalone validator. The examples are modern JavaScript, JSON, and the
arithmetic grammar from the Wikipedia article on syntax diagrams.</p>
<p>New to this? The guide <a href="guides/calculator/index.html" target="_blank" rel="noopener">Building a calculator
language</a> goes step by step from an empty grammar to a working calculator, using the notes, the syntax tree and the
Peggy export along the way.</p>

<h3>Reading a diagram</h3>
<p>Start at the left and follow the track to the right. Any path you can take spells out something valid.</p>
<ul>
  <li><span class="lg terminal">rounded box</span> text that must appear exactly as written (a terminal)</li>
  <li><span class="lg nonterminal">square box</span> another rule. Double-click it to go to that rule's diagram.</li>
  <li><span class="lg class">small box</span> one character from a set, such as <code>[0-9]</code></li>
  <li>A branch you can take or skip is optional. A track that loops back lets you repeat.</li>
</ul>

<h3>Writing a grammar</h3>
<p>The editor uses W3C-style EBNF, the notation found in the XML and other W3C specifications.</p>
<table>
  <tr><td><code>name ::= ...</code></td><td>defines a rule</td></tr>
  <tr><td><code>"if"</code> or <code>'if'</code></td><td>a terminal</td></tr>
  <tr><td><code>#x9</code></td><td>a character by its hexadecimal Unicode code point (here, tab). Used for characters that are invisible or hard to type, such as <code>#x2028</code> (line separator). Hover over a box in a diagram to see what its characters are.</td></tr>
  <tr><td><code>[a-z_]</code> <code>[^"\\\\]</code></td><td>one character in (or not in) a set. Escapes: <code>\\n \\t \\r \\\\ \\]</code></td></tr>
  <tr><td><code>.</code></td><td>any character</td></tr>
  <tr><td><code>a b</code></td><td>a then b</td></tr>
  <tr><td><code>a | b</code></td><td>a or b</td></tr>
  <tr><td><code>a?</code> <code>a*</code> <code>a+</code></td><td>optional, zero or more, one or more</td></tr>
  <tr><td><code>(a b)</code></td><td>grouping. <code>()</code> on its own means nothing (empty).</td></tr>
  <tr><td><code>a - b</code></td><td>something matching a, unless b matches the same text</td></tr>
  <tr><td><code>&amp;a</code> <code>!a</code></td><td>lookahead: only if a comes next (or does not). Matches nothing itself, so <code>!.</code> means "at the end".</td></tr>
  <tr><td><code>/* ... */</code> <code>// ...</code></td><td>comments. A comment right above a rule is shown with its diagram.</td></tr>
</table>

<h3>Directives</h3>
<table>
  <tr><td><code>@start program</code></td><td>the rule a whole input must match. Defaults to the first rule.</td></tr>
  <tr><td><code>@skip whitespace</code></td><td>a rule (usually spaces and comments) allowed between tokens</td></tr>
  <tr><td><code>@lexical name number</code></td><td>token rules. Nothing is skipped inside them.</td></tr>
  <tr><td><code>@noskip line-break</code></td><td>token rules used without skipping first, so they can see whitespace, such as a line break before the next token</td></tr>
  <tr><td><code>@syntactic substitution</code></td><td>rules that skip between tokens again, even when used inside a lexical rule (the <code>\${ }</code> parts of a template string)</td></tr>
</table>
<p>Without <code>@skip</code>, every character counts, spaces included. With it, rules are split into two kinds,
much like a lexer and a parser:</p>
<ul>
  <li>In ordinary (syntactic) rules, the skip rule is allowed before every terminal and every token.</li>
  <li>A lexical rule used from a syntactic rule is a token. It takes the longest match it can, so
  <code>counter</code> is one name, not <code>count</code> followed by <code>er</code>.</li>
  <li>Word-like terminals such as <code>"var"</code> in syntactic rules cannot run into a following letter or digit,
  so <code>variable</code> is never read as <code>var iable</code>.</li>
  <li>Inside lexical rules, <code>a - b</code> takes the longest match of a before checking b. That is how
  <code>name ::= identifier - reserved-word</code> rejects <code>class</code> but accepts <code>classy</code>.</li>
</ul>

<h3>Editing diagrams</h3>
<p>Click any part of a diagram to select it. Click the empty space around a group to select the whole group.
The panel above the diagrams then lets you replace the selection with any EBNF, insert something before or after it,
add an alternative, make it optional or repeated, move it, or delete it.</p>
<p>Keyboard: press <kbd>Tab</kbd> to reach a rule's card and <kbd>Enter</kbd> to select its diagram. Then:</p>
<table>
  <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td>the previous or next part in the same group</td></tr>
  <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>out to the enclosing group, or into the selected group</td></tr>
  <tr><td><kbd>Page Up</kbd> <kbd>Page Down</kbd></td><td>the previous or next rule</td></tr>
  <tr><td><kbd>Enter</kbd></td><td>edit the selection as text</td></tr>
  <tr><td><kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd></td><td>move the selection earlier or later</td></tr>
  <tr><td><kbd>Delete</kbd>, <kbd>Esc</kbd></td><td>delete the selection, or clear it</td></tr>
  <tr><td><kbd>O</kbd></td><td>open the rule the selected box refers to (double-clicking the box does the same)</td></tr>
  <tr><td><kbd>B</kbd></td><td>go back to the box you opened it from</td></tr>
  <tr><td><kbd>M</kbd></td><td>open the rule map</td></tr>
</table>

<h3>Reorganising rules</h3>
<ul>
  <li><strong>Rename</strong> changes the rule everywhere: references, directives, and saved tests that start from it.</li>
  <li><strong>Inline</strong> replaces every use of a rule with its definition and removes it. It refuses when that
  would change what the grammar accepts, for example a lexical rule used from ordinary rules.</li>
  <li><strong>Extract</strong> (in the panel above the diagrams) moves the selected part into a new rule and uses the
  new rule in its place.</li>
  <li>Each card lists the rules that use it. <strong>Rule map</strong> shows one rule with the rules that use it on the
  left and the rules it uses on the right. Click a rule to move around.</li>
</ul>
<p>Diagram edits rewrite the text in a standard layout. Comments directly above a rule, and at the top of the file, are kept.
Other comments are dropped. Undo puts the text back exactly as it was.</p>

<h3>Other notations</h3>
<p>Under Grammar, pick the notation to look at. EBNF is the one you edit; ISO EBNF, BNF and ABNF are generated from it
and are read-only. <strong>Compare</strong> shows one of them next to the editor, and follows the rule your cursor is in.
Plain BNF has no optional or repeated parts, so those become extra helper rules.
Some things, such as <code>a - b</code>, cannot be written in every notation. When that happens a note explains it.</p>

<h3>Testing</h3>
<p>Type input in the Test panel. It is checked as you type. When it is valid you get a parse tree (hover a node to see the
text it matched), and a syntax tree shaped by the language notes. When it is not, you get the line, column and what was expected there. To keep an input as a test, give it a name
under the input (or leave it blank) and press <strong>Save as test</strong>. It is marked "should pass" or "should fail"
from the current result, and saved tests are re-run whenever you change the grammar.</p>
<p>Drag the top edge of the Test panel to make it taller or shorter, and the lines between its columns to widen or
narrow them. The line between the grammar text and the diagrams works the same way. A focused handle also moves
with the arrow keys, and double-clicking one puts it back to its starting size.</p>
<p>Tick <strong>Show on diagrams</strong> to see the path the input took: the parts it used are outlined in orange, and
hovering over a node in the parse tree picks out that match. When the input is not valid, the parts the checker
expected at that point are outlined in red.</p>
<p>If part of a valid input can be matched in more than one way, the result says which rule and which text. This usually
means the grammar leaves something open, such as which <code>if</code> an <code>else</code> belongs to, or which operator
goes first. Saved tests with ambiguous input are marked with ⚠.</p>
<p><strong>Coverage</strong> (above the diagrams) runs the saved "should pass" tests and outlines in red every part of
the diagrams that none of them uses, so you can see what still needs a test.</p>
<p>The checker accepts exactly what the grammar describes, including ambiguous and left-recursive rules such as
<code>expression ::= expression "+" expression | number</code>. Very ambiguous grammars can be slow on long input.</p>

<h3 id="help-notes">Language notes and syntax trees</h3>
<p>Some things a real parser needs can't be said in EBNF without inventing new notation. So they are kept as
<strong>language notes</strong> beside the grammar instead. The EBNF text stays plain, and the notes are saved, exported
and shared along with it. Open them with <strong>Notes</strong> on a rule's card (the button is highlighted when the rule
has some).</p>
<ul>
<li><strong>Operator precedence.</strong> For a rule with operator alternatives such as <code>expression "+" expression</code>,
a table lists the operators from tightest-binding to loosest, says whether each is infix, prefix, postfix or the
<code>? :</code> kind, and which way it groups. <em>Start a table from the grammar</em> fills one in to edit. Calls and
member access (<code>expression arguments</code>) always bind tighter than the table.</li>
<li><strong>Syntax-tree names.</strong> For each alternative of a rule, name the node it builds (say <code>IfStatement</code>)
and the parts worth keeping (<code>test</code>, <code>consequent</code>). Unnamed parts are left out.</li>
</ul>
<p>The Test panel's <strong>Syntax tree</strong> tab shows the tree these notes describe. Without notes, these defaults apply:
a token rule gives its text, an alternative with no rule references gives its text, an alternative with one part that
refers to rules passes that value through, a list such as <code>x ("," x)*</code> gives its items, and anything else
gives the rule name and its children. If the grammar changes so that a note no longer matches, it is listed under
the grammar text with a button to remove it. Renaming a rule keeps its notes.</p>
<p>The JavaScript example comes with notes: the usual JavaScript operator precedence and names for common nodes,
loosely following ESTree.</p>
<p><strong>What to put in Node and Field.</strong> Both are names you choose, and they're what your own code will look
for. In a calculator with an alternative <code>name "(" expression ")"</code>, the syntax tree for <code>sqrt(16)</code> is</p>
<pre>{ "type": "expression", "children": ["sqrt", "16"] }</pre>
<p>with no note, and with the node named <code>Call</code> and the two parts named <code>function</code> and <code>argument</code> it is</p>
<pre>{ "type": "Call", "function": "sqrt", "argument": "16" }</pre>
<p>An evaluator or compiler can then check <code>node.type === 'Call'</code> and read <code>node.argument</code>. The Notes
dialog shows what each alternative gives with no note, and the Node box suggests the names already used in the grammar,
so you can keep them consistent (if two rules both build calls, give them the same name). Some common habits:</p>
<ul>
<li>Name nodes for what they mean, in UpperCamelCase (<code>IfStatement</code>, <code>Call</code>, <code>Assign</code>),
and fields in lowerCamelCase (<code>test</code>, <code>body</code>, <code>left</code>).</li>
<li>Leave brackets, semicolons and keywords without a field name. The node's type already says what they were.</li>
<li>Once you name an alternative's node, name its fields too. A note with only a node name gives a node with
nothing in it but its type.</li>
<li>For a language like JavaScript, the <a href="https://github.com/estree/estree" target="_blank" rel="noopener">ESTree
specification</a> lists the names most JavaScript tools use, and <a href="https://astexplorer.net/" target="_blank"
rel="noopener">AST Explorer</a> shows the tree real parsers build for any code you paste in.</li>
</ul>
<p>The guide <a href="guides/calculator/index.html" target="_blank" rel="noopener">Building a calculator language</a> sets
up notes for a small language from scratch (step 5 and "Where to go next").</p>

<h3>Generate</h3>
<p>The Generate tab downloads a validator: a single JavaScript file containing your grammar and the same matching engine
the Test panel uses. It needs Node.js 18 or later and no libraries. It can also save every diagram as one page.
Each rule's card has SVG and PNG downloads too.</p>
<pre>node my-grammar-validator.js your-file.txt
echo 'some text' | node my-grammar-validator.js</pre>
<p>Give the file to check as the argument, or pipe the text in.</p>
<p>Generate also exports the grammar for parser generators: <strong>Peggy</strong> (a JavaScript parser that builds the
syntax tree shown in the Test panel), <strong>ANTLR 4</strong> and <strong>tree-sitter</strong>. The language notes
supply precedence and node and field names. Each export lists what it had to approximate, because each tool matches
a little differently from this one, so test the generated parser before relying on it.</p>

<h3>Importing</h3>
<p>Import opens a file or pasted text. Besides this tool's own EBNF and exported files, it converts ABNF (RFC 5234),
ISO 14977 EBNF, ANTLR 4 and Peggy (PEG.js) grammars. Parts that have no equivalent here, such as actions and
predicates, are dropped, and the converted grammar starts with a note saying what changed.</p>
<p><strong>Ready-made grammar</strong> lists grammars for about 80 languages and data formats that are known to import.
Pick one and it's fetched from GitHub straight away.</p>
<p>To bring in a grammar from GitHub, paste a link to the file (not its folder) and press Fetch. The grammar appears
in the box so you can check it before pressing Import. When an ANTLR parser grammar names its lexer
(<code>tokenVocab</code>) or imports other grammars, those files are fetched from the same folder too.</p>

<h3>Saving and sharing</h3>
<p>Grammars are saved in this browser automatically. Use Export to save a file, Import to open one,
and Share link to copy a link that contains the whole grammar, its tests and its language notes. Nothing is uploaded anywhere.</p>
`;

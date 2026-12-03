// File and identifier names derived from a grammar's title. Kept small so the
// app can use them without loading the generators.

export function safeFileStem(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'grammar'
  );
}

/** Name of the global object the validator defines when loaded with a <script> tag. */
export function globalName(name: string): string {
  const words = name.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let s = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('') || 'Grammar';
  if (!/^[A-Za-z]/.test(s)) s = 'G' + s;
  return s + 'Validator';
}

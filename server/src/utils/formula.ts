/**
 * Formulas for `calculated` fields: a small expression language that is parsed
 * and evaluated here, never with `eval` or `new Function`.
 *
 * The formula lives in `field.attributes.formula`. A calculated field without a
 * formula keeps the old behaviour (the submitted value is stored as sent).
 *
 * Grammar (numbers, field names, + - * /, parentheses, comparisons, functions):
 *
 *   expression := additive [ ("==" | "!=" | "<" | "<=" | ">" | ">=") additive ]
 *   additive   := term { ("+" | "-") term }
 *   term       := unary { ("*" | "/") unary }
 *   unary      := ("-" | "+") unary | primary
 *   primary    := number | name | name "(" [ expression { "," expression } ] ")"
 *               | "(" expression ")"
 *
 * Functions: min(a, ...), max(a, ...), round(x[, digits 0-10]) (half away from
 * zero) and if(condition, then, else) (only the chosen branch is evaluated).
 * A comparison is 1 when true, 0 when false; a condition is true when non-zero.
 *
 * Values: an empty input (missing, null, blank) counts as 0, and so does a
 * field hidden by its conditional rule (fields are resolved in dependency order
 * over formulas and conditions, so visibility is always final first). A non-numeric input, a division by
 * zero, an overflow or an input formula with no value makes the whole result
 * "no value" (null). Results are rounded to 15 significant digits so
 * 0.1 + 0.2 gives 0.3.
 *
 * Mirrored in @formflowjs/core (`packages/core/src/formula.ts`) so the SDK shows
 * the same value live; the server result is the one that is stored.
 */

export const FORMULA_MAX_LENGTH = 1000;
export const FORMULA_MAX_DEPTH = 32;
/** Field types a formula may read. */
export const FORMULA_SOURCE_TYPES: readonly string[] = [
  'number',
  'rating',
  'calculated',
  'hidden',
  'select',
  'radio',
];

type BinaryOp = '+' | '-' | '*' | '/' | '==' | '!=' | '<' | '<=' | '>' | '>=';

export type FormulaNode =
  | { kind: 'num'; value: number }
  | { kind: 'ref'; name: string }
  | { kind: 'neg'; arg: FormulaNode }
  | { kind: 'bin'; op: BinaryOp; left: FormulaNode; right: FormulaNode }
  | { kind: 'call'; fn: 'min' | 'max' | 'round' | 'if'; args: FormulaNode[] };

export type FormulaParseResult =
  | { ok: true; ast: FormulaNode; refs: string[] }
  | { ok: false; error: string };

export interface FormulaField {
  id?: string;
  type?: string;
  name: string;
  attributes?: Record<string, unknown> | null;
  conditional?: { field?: unknown } | null;
}

export interface FormulaIssue {
  fieldId?: string;
  fieldName: string;
  message: string;
}

const FUNCTIONS: Record<string, { min: number; max: number; usage: string }> = {
  min: { min: 1, max: Infinity, usage: 'min() needs at least one value.' },
  max: { min: 1, max: Infinity, usage: 'max() needs at least one value.' },
  round: { min: 1, max: 2, usage: 'round() takes a value and optional digits: round(x, 2).' },
  if: { min: 3, max: 3, usage: 'if() takes three values: if(condition, then, else).' },
};
const COMPARISONS = new Set(['==', '!=', '<', '<=', '>', '>=']);

type Token =
  | { type: 'num'; value: number }
  | { type: 'name'; value: string }
  | { type: 'op'; value: string }
  | { type: 'end'; value: '' };

class FormulaSyntaxError extends Error {}

const WORD = /[A-Za-z0-9_.]+/y;
// Unambiguous (no nested quantifiers over the same digits), so matching is linear.
const NUMBER = /^(\d+(\.\d*)?|\.\d+)$/;
const NAME = /^[A-Za-z0-9_]+$/;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    WORD.lastIndex = i;
    const word = WORD.exec(source)?.[0];
    if (word) {
      if (NUMBER.test(word)) {
        const value = Number(word);
        if (!Number.isFinite(value))
          throw new FormulaSyntaxError(`"${word.slice(0, 20)}…" is too large.`);
        tokens.push({ type: 'num', value });
      } else if (NAME.test(word)) tokens.push({ type: 'name', value: word });
      else throw new FormulaSyntaxError(`"${word}" is not a number or a field name.`);
      i += word.length;
      continue;
    }
    const pair = source.slice(i, i + 2);
    if (COMPARISONS.has(pair)) {
      tokens.push({ type: 'op', value: pair });
      i += 2;
    } else if ('+-*/(),<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
    } else if (ch === '=') {
      throw new FormulaSyntaxError('Use "==" to compare values.');
    } else {
      throw new FormulaSyntaxError(`Unexpected character "${ch}".`);
    }
  }
  tokens.push({ type: 'end', value: '' });
  return tokens;
}

/** Parse a formula into a syntax tree plus the field names it reads. */
export function parseFormula(source: unknown): FormulaParseResult {
  if (typeof source !== 'string') return { ok: false, error: 'Formula must be text.' };
  if (source.length > FORMULA_MAX_LENGTH) {
    return { ok: false, error: `Formula is too long (max ${FORMULA_MAX_LENGTH} characters).` };
  }
  if (source.trim() === '') return { ok: false, error: 'Formula is empty.' };

  const refs = new Set<string>();
  let tokens: Token[] = [];
  let pos = 0;
  let depth = 0;
  const peek = () => tokens[pos];
  const isOp = (value: string) => peek().type === 'op' && peek().value === value;
  const isComparison = () => {
    const token = peek();
    return token.type === 'op' && COMPARISONS.has(token.value);
  };
  const expect = (value: string) => {
    if (!isOp(value)) throw new FormulaSyntaxError(`Expected "${value}".`);
    pos += 1;
  };
  const nested = <T>(parse: () => T): T => {
    depth += 1;
    if (depth > FORMULA_MAX_DEPTH) throw new FormulaSyntaxError('Formula is nested too deeply.');
    const node = parse();
    depth -= 1;
    return node;
  };

  const expression = (): FormulaNode =>
    nested(() => {
      const left = additive();
      if (!isComparison()) return left;
      const op = peek().value as BinaryOp;
      pos += 1;
      const right = additive();
      if (isComparison()) throw new FormulaSyntaxError('Comparisons cannot be chained; use if().');
      return { kind: 'bin', op, left, right };
    });

  const additive = (): FormulaNode => {
    let left = term();
    while (isOp('+') || isOp('-')) {
      const op = peek().value as BinaryOp;
      pos += 1;
      left = { kind: 'bin', op, left, right: term() };
    }
    return left;
  };

  const term = (): FormulaNode => {
    let left = unary();
    while (isOp('*') || isOp('/')) {
      const op = peek().value as BinaryOp;
      pos += 1;
      left = { kind: 'bin', op, left, right: unary() };
    }
    return left;
  };

  const unary = (): FormulaNode => {
    if (isOp('-') || isOp('+')) {
      const negate = isOp('-');
      pos += 1;
      const arg = nested(unary);
      return negate ? { kind: 'neg', arg } : arg;
    }
    return primary();
  };

  const primary = (): FormulaNode => {
    const token = peek();
    if (token.type === 'num') {
      pos += 1;
      return { kind: 'num', value: token.value };
    }
    if (token.type === 'name') {
      pos += 1;
      if (!isOp('(')) {
        refs.add(token.value);
        return { kind: 'ref', name: token.value };
      }
      const fn = token.value.toLowerCase();
      const spec = Object.prototype.hasOwnProperty.call(FUNCTIONS, fn) ? FUNCTIONS[fn] : null;
      if (!spec) {
        throw new FormulaSyntaxError(
          `Unknown function "${token.value}". Use min, max, round or if.`
        );
      }
      pos += 1;
      const args: FormulaNode[] = [];
      if (!isOp(')')) {
        args.push(expression());
        while (isOp(',')) {
          pos += 1;
          args.push(expression());
        }
      }
      expect(')');
      if (args.length < spec.min || args.length > spec.max) {
        throw new FormulaSyntaxError(spec.usage);
      }
      return { kind: 'call', fn: fn as 'min' | 'max' | 'round' | 'if', args };
    }
    if (isOp('(')) {
      pos += 1;
      const inner = expression();
      expect(')');
      return inner;
    }
    throw new FormulaSyntaxError(
      token.type === 'end' ? 'Formula ends unexpectedly.' : `Unexpected "${token.value}".`
    );
  };

  try {
    tokens = tokenize(source);
    const ast = expression();
    if (peek().type !== 'end') throw new FormulaSyntaxError(`Unexpected "${peek().value}".`);
    return { ok: true, ast, refs: [...refs] };
  } catch (error) {
    if (error instanceof FormulaSyntaxError) return { ok: false, error: error.message };
    throw error;
  }
}

const finite = (value: number): number => (Number.isFinite(value) ? value : NaN);
/** 15 significant digits: hides binary noise such as 0.1 + 0.2 = 0.30000000000000004. */
const normalize = (value: number): number => finite(Number(value.toPrecision(15)));

/** 1 or 0, or NaN when an operand does not survive rounding. */
const compare = (op: BinaryOp, a: number, b: number): number => {
  const x = normalize(a);
  const y = normalize(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  return compareRounded(op, x, y) ? 1 : 0;
};

const compareRounded = (op: BinaryOp, x: number, y: number): boolean => {
  switch (op) {
    case '==':
      return x === y;
    case '!=':
      return x !== y;
    case '<':
      return x < y;
    case '<=':
      return x <= y;
    case '>':
      return x > y;
    default:
      return x >= y;
  }
};

/** Evaluate a syntax tree. `read` returns a field's number, or NaN for "no value". */
function evaluateNode(node: FormulaNode, read: (name: string) => number): number {
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'ref':
      // A reader may hand back Infinity; only finite numbers enter a formula.
      return finite(read(node.name));
    case 'neg':
      return -evaluateNode(node.arg, read);
    case 'bin': {
      const a = evaluateNode(node.left, read);
      const b = evaluateNode(node.right, read);
      if (Number.isNaN(a) || Number.isNaN(b)) return NaN;
      switch (node.op) {
        case '+':
          return finite(a + b);
        case '-':
          return finite(a - b);
        case '*':
          return finite(a * b);
        case '/':
          return b === 0 ? NaN : finite(a / b);
        default:
          return compare(node.op, a, b);
      }
    }
    case 'call': {
      if (node.fn === 'if') {
        const condition = evaluateNode(node.args[0], read);
        if (Number.isNaN(condition)) return NaN;
        return evaluateNode(condition !== 0 ? node.args[1] : node.args[2], read);
      }
      const values = node.args.map((arg) => evaluateNode(arg, read));
      if (node.fn === 'min') return Math.min(...values);
      if (node.fn === 'max') return Math.max(...values);
      const [value, digits = 0] = values;
      if (Number.isNaN(value) || !Number.isInteger(digits) || digits < 0 || digits > 10) {
        return NaN;
      }
      const scale = 10 ** digits;
      return finite((Math.sign(value) * Math.round(normalize(Math.abs(value) * scale))) / scale);
    }
  }
}

/** A finite result rounded to 15 significant digits, or null for "no value". */
export function evaluateFormula(ast: FormulaNode, read: (name: string) => number): number | null {
  const value = normalize(evaluateNode(ast, read));
  return Number.isFinite(value) ? value || 0 : null;
}

/** Read a submitted value as a formula number: blank is 0, junk is NaN. */
export function toFormulaNumber(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value === 'number') return finite(value);
  if (typeof value === 'string') return value.trim() === '' ? 0 : finite(Number(value));
  return NaN;
}

/** The formula of a calculated field, or undefined when it has none. */
export function fieldFormula(field: FormulaField): string | undefined {
  if (field.type !== 'calculated') return undefined;
  const formula = field.attributes?.formula;
  return typeof formula === 'string' && formula.trim() !== '' ? formula : undefined;
}

const own = (values: Record<string, unknown>, name: string): unknown =>
  Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined;

/**
 * The fields each field depends on: its conditional source and, for a formula
 * field, the fields its formula reads. Self edges and unknown names are left out
 * (they are reported separately).
 */
function dependencies(fields: FormulaField[]): Map<string, string[]> {
  const names = new Set(fields.map((field) => field.name));
  const deps = new Map<string, string[]>();
  for (const field of fields) {
    const found = new Set<string>();
    const source = field.conditional?.field;
    if (typeof source === 'string') found.add(source);
    const formula = fieldFormula(field);
    const parsed = formula ? parseFormula(formula) : undefined;
    if (parsed?.ok) for (const ref of parsed.refs) found.add(ref);
    found.delete(field.name);
    deps.set(
      field.name,
      [...found].filter((name) => names.has(name))
    );
  }
  return deps;
}

/** A path name -> ... -> name inside `within`, or undefined (iterative BFS). */
function cycleThrough(
  name: string,
  deps: Map<string, string[]>,
  within: Set<string>
): string[] | undefined {
  const parent = new Map<string, string>();
  const queue = [name];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of deps.get(current) ?? []) {
      if (!within.has(next)) continue;
      if (next === name) {
        const path = [current];
        while (path[0] !== name) path.unshift(parent.get(path[0])!);
        return [...path, name];
      }
      if (!parent.has(next)) {
        parent.set(next, current);
        queue.push(next);
      }
    }
  }
  return undefined;
}

/**
 * Kahn's algorithm: names in dependency order. Iterative, so a long chain of
 * fields never grows the call stack. Members of a cycle (formulas or
 * conditional rules, e.g. a grandfathered conditional loop) are returned in
 * `cyclic` and left out of the order; everything downstream of a cycle is still
 * ordered, treating the cycle members as resolved.
 */
function dependencyOrder(deps: Map<string, string[]>): { order: string[]; cyclic: Set<string> } {
  const kahn = (names: string[], resolved: Set<string>) => {
    const waiting = new Map<string, number>();
    const dependents = new Map<string, string[]>();
    for (const name of names) {
      const needs = (deps.get(name) ?? []).filter((need) => !resolved.has(need));
      waiting.set(name, needs.length);
      for (const need of needs) dependents.set(need, [...(dependents.get(need) ?? []), name]);
    }
    const ready = names.filter((name) => waiting.get(name) === 0);
    const order: string[] = [];
    while (ready.length > 0) {
      const name = ready.shift()!;
      order.push(name);
      for (const next of dependents.get(name) ?? []) {
        const left = (waiting.get(next) ?? 0) - 1;
        waiting.set(next, left);
        if (left === 0) ready.push(next);
      }
    }
    return order;
  };
  const order = kahn([...deps.keys()], new Set());
  const done = new Set(order);
  const stuck = new Set([...deps.keys()].filter((name) => !done.has(name)));
  const cyclic = new Set([...stuck].filter((name) => cycleThrough(name, deps, stuck)));
  const downstream = [...stuck].filter((name) => !cyclic.has(name));
  return { order: [...order, ...kahn(downstream, new Set([...done, ...cyclic]))], cyclic };
}

/**
 * Final formula results for a submission (or the SDK's live values): field name
 * -> number, or null for "no value". Fields are resolved once, in dependency
 * order over formula references and conditional sources, so every formula sees
 * the final value and visibility of everything it depends on: a hidden input
 * reads as empty and a hidden calculated field gets null. Formulas caught in a
 * cycle (rejected at save time) get null. Empty when the form has no formulas.
 */
export function resolveFormulas<F extends FormulaField>(
  fields: F[],
  values: Record<string, unknown>,
  visibleFields: (fields: F[], values: Record<string, unknown>) => F[]
): Map<string, number | null> {
  const formulaFields = fields.filter((field) => fieldFormula(field));
  if (formulaFields.length === 0) return new Map();
  const byName = new Map(fields.map((field) => [field.name, field] as const));
  const results = new Map<string, number | null>();
  // Client values of formula fields are never read, not even for visibility.
  const current: Record<string, unknown> = { ...values };
  for (const field of formulaFields) current[field.name] = null;
  const visibleNow = () => new Set(visibleFields(fields, current).map((field) => field.name));

  const { order } = dependencyOrder(dependencies(fields));
  for (const name of order) {
    const field = byName.get(name);
    const formula = field && fieldFormula(field);
    if (!formula) continue;
    // Everything this formula reads, and everything their visibility depends on,
    // comes earlier in the order and is final.
    const visible = visibleNow();
    const read = (ref: string): number => {
      const source = byName.get(ref);
      if (!source || !FORMULA_SOURCE_TYPES.includes(source.type ?? '')) return NaN;
      if (!visible.has(ref)) return 0;
      if (fieldFormula(source)) return results.get(ref) ?? NaN;
      return toFormulaNumber(own(values, ref));
    };
    const parsed = parseFormula(formula);
    const result = parsed.ok ? evaluateFormula(parsed.ast, read) : null;
    results.set(name, result);
    current[name] = result;
  }

  const visible = visibleNow();
  for (const field of formulaFields) {
    if (!results.has(field.name) || !visible.has(field.name)) results.set(field.name, null);
  }
  return results;
}

/**
 * Config problems of every calculated field's formula: syntax, unknown,
 * non-numeric or numeric-named fields, self references, and cycles through
 * formulas and conditional rules together.
 */
export function formulaIssues(fields: FormulaField[]): FormulaIssue[] {
  const byName = new Map(fields.map((field) => [field.name, field] as const));
  const issues: FormulaIssue[] = [];
  const add = (field: FormulaField, message: string) =>
    issues.push({ fieldId: field.id, fieldName: field.name, message });

  for (const field of fields) {
    const raw = field.type === 'calculated' ? field.attributes?.formula : undefined;
    if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      continue;
    }
    const parsed = parseFormula(raw);
    if ('error' in parsed) {
      add(field, parsed.error);
      continue;
    }
    for (const ref of parsed.refs) {
      const source = byName.get(ref);
      if (!source) add(field, `Unknown field "${ref}".`);
      else if (source === field) add(field, 'A formula cannot use its own field.');
      else if (!FORMULA_SOURCE_TYPES.includes(source.type ?? '')) {
        add(field, `Field "${ref}" (${source.type}) cannot be used in a formula.`);
      }
    }
    // A field named like a number ("2027") cannot be referenced: the name reads as a constant.
    for (const word of new Set(String(raw).match(/[A-Za-z0-9_.]+/g) ?? [])) {
      if (NUMBER.test(word) && byName.has(word)) {
        add(field, `"${word}" reads as a number, not the field "${word}". Rename that field.`);
      }
    }
  }

  const deps = dependencies(fields);
  const { cyclic } = dependencyOrder(deps);
  for (const field of fields) {
    if (!fieldFormula(field) || !cyclic.has(field.name)) continue;
    const cycle = cycleThrough(field.name, deps, cyclic);
    if (cycle) add(field, `Formulas and conditions form a cycle: ${cycle.join(' → ')}.`);
  }
  return issues;
}

/** Save-time check: the first formula problem as a message, or null. */
export function formulaConfigError(fields: unknown): string | null {
  const list = (Array.isArray(fields) ? fields : []).filter(
    (field): field is FormulaField =>
      typeof field === 'object' && field !== null && typeof field.name === 'string'
  );
  const [first] = formulaIssues(list);
  return first ? `Calculated field "${first.fieldName}": ${first.message}` : null;
}

/**
 * Rewrite the field references of a formula. A reference is a word the
 * tokenizer reads as a name (not a number) that is not a function call; number
 * literals are never touched. Works on formulas that do not parse yet.
 */
function mapReferences(formula: string, map: (name: string) => string): string {
  return formula.replace(/[A-Za-z0-9_.]+/g, (word, offset: number) =>
    !NUMBER.test(word) && NAME.test(word) && !/^\s*\(/.test(formula.slice(offset + word.length))
      ? map(word)
      : word
  );
}

/**
 * Rename a field reference inside a formula. A new name that would read as a
 * number (`2027`) cannot be a reference, so the formula keeps the old name and
 * is reported as using an unknown field instead of silently becoming a constant.
 */
export function renameFormulaReference(formula: string, from: string, to: string): string {
  if (NUMBER.test(to) || !NAME.test(to)) return formula;
  return mapReferences(formula, (name) => (name === from ? to : name));
}

/**
 * A formula with its references replaced by the referenced fields' ids, so two
 * versions of a form can be compared regardless of field renames.
 */
export function formulaIdentity(formula: string, fields: FormulaField[]): string {
  const idByName = new Map(fields.map((field) => [field.name, field.id ?? field.name] as const));
  return mapReferences(formula, (name) => `#${idByName.get(name) ?? `?${name}`}`);
}

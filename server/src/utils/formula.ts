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
 * field hidden by its conditional rule. A non-numeric input, a division by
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
const NUMBER = /^(\d+\.?\d*|\.\d+)$/;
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
      if (NUMBER.test(word)) tokens.push({ type: 'num', value: Number(word) });
      else if (NAME.test(word)) tokens.push({ type: 'name', value: word });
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
const normalize = (value: number): number => Number(value.toPrecision(15));

const compare = (op: BinaryOp, a: number, b: number): boolean => {
  const x = normalize(a);
  const y = normalize(b);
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
      return read(node.name);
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
          return compare(node.op, a, b) ? 1 : 0;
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
  const value = evaluateNode(ast, read);
  return Number.isFinite(value) ? normalize(value) || 0 : null;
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
 * Compute every calculated field that has a formula: field name -> number, or
 * null for "no value". When `visible` is given, fields outside it read as empty.
 * Cycles and invalid formulas (rejected at save time) also give null.
 */
export function computeFormulaValues(
  fields: FormulaField[],
  values: Record<string, unknown>,
  visible?: Set<string>
): Map<string, number | null> {
  const byName = new Map(fields.map((field) => [field.name, field] as const));
  const results = new Map<string, number | null>();
  const inProgress = new Set<string>();

  const read = (name: string): number => {
    const field = byName.get(name);
    if (!field || !FORMULA_SOURCE_TYPES.includes(field.type ?? '')) return NaN;
    if (visible && !visible.has(name)) return 0;
    if (fieldFormula(field)) return compute(field) ?? NaN;
    return toFormulaNumber(own(values, name));
  };

  const compute = (field: FormulaField): number | null => {
    if (results.has(field.name)) return results.get(field.name) ?? null;
    if (inProgress.has(field.name)) return null;
    inProgress.add(field.name);
    const parsed = parseFormula(fieldFormula(field));
    const result = parsed.ok ? evaluateFormula(parsed.ast, read) : null;
    inProgress.delete(field.name);
    results.set(field.name, result);
    return result;
  };

  for (const field of fields) {
    if (fieldFormula(field)) compute(field);
  }
  return results;
}

/**
 * Final formula results for a submission. Visibility can depend on computed
 * values and formulas read hidden inputs as empty, so both are recomputed until
 * the visible set stops changing (at most 5 rounds). A hidden calculated field
 * gets null. Empty when the form has no formulas.
 */
export function resolveFormulas<F extends FormulaField>(
  fields: F[],
  values: Record<string, unknown>,
  visibleFields: (fields: F[], values: Record<string, unknown>) => F[]
): Map<string, number | null> {
  if (!fields.some((field) => fieldFormula(field))) return new Map();
  let results = computeFormulaValues(fields, values);
  let visible = new Set<string>();
  for (let round = 0; round < 5; round += 1) {
    const merged = { ...values };
    for (const [name, result] of results) merged[name] = result;
    const next = new Set(visibleFields(fields, merged).map((field) => field.name));
    const settled =
      round > 0 && next.size === visible.size && [...next].every((n) => visible.has(n));
    visible = next;
    if (settled) break;
    results = computeFormulaValues(fields, values, visible);
  }
  for (const name of results.keys()) if (!visible.has(name)) results.set(name, null);
  return results;
}

/**
 * Config problems of every calculated field's formula: syntax, unknown or
 * non-numeric fields, self references and cycles between formulas.
 */
export function formulaIssues(fields: FormulaField[]): FormulaIssue[] {
  const byName = new Map(fields.map((field) => [field.name, field] as const));
  const issues: FormulaIssue[] = [];
  const add = (field: FormulaField, message: string) =>
    issues.push({ fieldId: field.id, fieldName: field.name, message });
  const edges = new Map<string, string[]>();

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
    edges.set(
      field.name,
      parsed.refs.filter((ref) => ref !== field.name && byName.get(ref)?.type === 'calculated')
    );
  }

  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];
  const reported = new Set<string>();
  const visit = (name: string) => {
    state.set(name, 'visiting');
    path.push(name);
    for (const next of edges.get(name) ?? []) {
      if (!edges.has(next)) continue;
      if (state.get(next) === 'visiting') {
        const cycle = [...path.slice(path.indexOf(next)), next];
        for (const member of cycle.slice(0, -1)) {
          if (reported.has(member)) continue;
          reported.add(member);
          add(byName.get(member)!, `Formulas form a cycle: ${cycle.join(' → ')}.`);
        }
      } else if (!state.has(next)) {
        visit(next);
      }
    }
    path.pop();
    state.set(name, 'done');
  };
  for (const name of edges.keys()) {
    if (!state.has(name)) visit(name);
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

/** Rename a field reference inside a formula (function names are left alone). */
export function renameFormulaReference(formula: string, from: string, to: string): string {
  return formula.replace(/[A-Za-z0-9_.]+/g, (word, offset: number) =>
    word === from && !/^\s*\(/.test(formula.slice(offset + word.length)) ? to : word
  );
}

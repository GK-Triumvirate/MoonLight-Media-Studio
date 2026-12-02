// Sandboxed pure-JS parser and evaluator for MoonLight `.mll` (MoonLive Layout) scripts.
// Evaluates `defineControls()` and `placeLights()` with MoonLight's fixed-point integer math
// without using `eval` or `Function`, and computes exact LED coordinates and bounding dimensions.

const MAX_STEPS = 5_000_000;
const MAX_CALL_DEPTH = 256;
const MAX_LIGHTS = 65_536;
const TYPE_KEYWORDS = new Set(["void", "int", "byte", "bool", "float", "fixed", "string", "uint8_t", "uint16_t", "int32_t"]);

function tokenize(source) {
  const tokens = [];
  const lineComments = new Map();
  let i = 0;
  let line = 1;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      const start = i + 2;
      i += 2;
      while (i < len && source[i] !== "\n") i++;
      const text = source.slice(start, i).trim();
      if (text && !lineComments.has(line)) lineComments.set(line, text);
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let out = "";
      while (i < len && source[i] !== quote) {
        if (source[i] === "\\" && i + 1 < len) {
          i++;
          const esc = source[i];
          if (esc === "n") out += "\n";
          else if (esc === "t") out += "\t";
          else out += esc;
        } else {
          out += source[i];
        }
        i++;
      }
      i++;
      tokens.push({ type: "string", value: out, line });
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && source[i + 1] >= "0" && source[i + 1] <= "9")) {
      const start = i;
      if (ch === "0" && (source[i + 1] === "x" || source[i + 1] === "X")) {
        i += 2;
        while (i < len && /[0-9a-fA-F]/.test(source[i])) i++;
        tokens.push({ type: "number", value: parseInt(source.slice(start, i), 16), line });
      } else {
        while (i < len && /[0-9.]/.test(source[i])) i++;
        tokens.push({ type: "number", value: Number(source.slice(start, i)), line });
      }
      continue;
    }
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
      const start = i;
      while (i < len && /[a-zA-Z0-9_]/.test(source[i])) i++;
      tokens.push({ type: "ident", value: source.slice(start, i), line });
      continue;
    }

    const two = source.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "<<", ">>"].includes(two)) {
      tokens.push({ type: "op", value: two, line });
      i += 2;
      continue;
    }

    tokens.push({ type: "punct", value: ch, line });
    i++;
  }

  tokens.push({ type: "eof", value: "", line });
  return { tokens, lineComments };
}

class Parser {
  constructor(tokens, lineComments) {
    this.tokens = tokens;
    this.lineComments = lineComments;
    this.pos = 0;
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  next() {
    return this.tokens[this.pos++];
  }

  match(value) {
    if (this.peek().value === value) {
      this.pos++;
      return true;
    }
    return false;
  }

  expect(value) {
    const t = this.next();
    if (t.value !== value) {
      throw new Error(`Line ${t.line}: expected '${value}', got '${t.value || t.type}'`);
    }
    return t;
  }

  parseProgram() {
    const fields = [];
    const methods = new Map();
    let className = "CustomLayout";

    while (this.peek().type !== "eof") {
      if (this.peek().value === "class" || this.peek().value === "struct") {
        this.next();
        if (this.peek().type === "ident") className = this.next().value;
        // Skip optional inheritance `: BaseLayout`
        if (this.match(":")) {
          while (this.peek().value !== "{" && this.peek().type !== "eof") this.next();
        }
        this.expect("{");
        while (this.peek().value !== "}" && this.peek().type !== "eof") {
          const before = this.pos;
          this.parseMember(fields, methods);
          if (this.pos === before) this.next();
        }
        this.match("}");
        this.match(";");
      } else if (this.peek().value === "}") {
        throw new Error(`Line ${this.peek().line}: unexpected '}'`);
      } else {
        const before = this.pos;
        this.parseMember(fields, methods);
        if (this.pos === before) this.next();
      }
    }

    return { className, fields, methods };
  }

  parseMember(fields, methods) {
    // Skip access specifiers or qualifiers
    while (["public", "private", "protected", "const", "static", "inline", "constexpr"].includes(this.peek().value)) {
      this.next();
      this.match(":");
    }
    if (this.peek().value === "}" || this.peek().type === "eof") return;
    if (this.match(";")) return;

    const first = this.next();
    if (first.type !== "ident") return;

    // Field or method: `type name ...`
    if (this.peek().type !== "ident") {
      // Skip unknown token line
      while (this.peek().value !== ";" && this.peek().value !== "}" && this.peek().type !== "eof") this.next();
      this.match(";");
      return;
    }

    const memberType = first.value;
    const nameTok = this.next();
    const name = nameTok.value;

    if (this.match("(")) {
      const params = [];
      if (!this.match(")")) {
        do {
          if (TYPE_KEYWORDS.has(this.peek().value) || (this.peek().type === "ident" && this.peek(1).type === "ident")) {
            this.next(); // param type
          }
          if (this.peek().value === "&" || this.peek().value === "*") this.next();
          const pName = this.next().value;
          params.push(pName);
        } while (this.match(","));
        this.expect(")");
      }
      if (this.peek().value === "const") this.next();
      if (this.peek().value === "override") this.next();
      const body = this.parseBlock();
      methods.set(name, { name, returnType: memberType, params, body });
    } else {
      let init = null;
      if (this.match("=")) {
        init = this.parseExpr();
      }
      this.match(";");
      fields.push({ type: memberType, name, init, line: nameTok.line });
    }
  }

  parseBlock() {
    this.expect("{");
    const stmts = [];
    while (this.peek().value !== "}" && this.peek().type !== "eof") {
      stmts.push(this.parseStmt());
    }
    this.expect("}");
    return { kind: "block", stmts };
  }

  parseStmt() {
    const t = this.peek();
    if (t.value === "{") return this.parseBlock();
    if (t.value === ";") {
      this.next();
      return { kind: "empty" };
    }
    if (t.value === "if") return this.parseIf();
    if (t.value === "for") return this.parseFor();
    if (t.value === "while") return this.parseWhile();
    if (t.value === "return") {
      this.next();
      const expr = this.peek().value === ";" ? null : this.parseExpr();
      this.match(";");
      return { kind: "return", expr };
    }
    if (t.value === "break") {
      this.next();
      this.match(";");
      return { kind: "break" };
    }
    if (t.value === "continue") {
      this.next();
      this.match(";");
      return { kind: "continue" };
    }

    if (this.isVarDeclStart()) {
      const decl = this.parseVarDecl();
      this.match(";");
      return decl;
    }

    const line = t.line;
    const expr = this.parseExpr();
    this.match(";");
    return { kind: "expr", expr, line };
  }

  isVarDeclStart() {
    let idx = 0;
    if (this.peek(idx).value === "const") idx++;
    const t = this.peek(idx);
    const n = this.peek(idx + 1);
    return t.type === "ident" && TYPE_KEYWORDS.has(t.value) && n.type === "ident";
  }

  parseVarDecl() {
    if (this.peek().value === "const") this.next();
    const varType = this.next().value;
    const decls = [];
    do {
      const name = this.next().value;
      let init = null;
      if (this.match("=")) init = this.parseExpr();
      decls.push({ name, init });
    } while (this.match(","));
    return { kind: "vardecl", varType, decls };
  }

  parseIf() {
    this.expect("if");
    this.expect("(");
    const test = this.parseExpr();
    this.expect(")");
    const cons = this.parseStmt();
    let alt = null;
    if (this.match("else")) alt = this.parseStmt();
    return { kind: "if", test, cons, alt };
  }

  parseFor() {
    this.expect("for");
    this.expect("(");
    let init = null;
    if (this.peek().value !== ";") {
      init = this.isVarDeclStart() ? this.parseVarDecl() : { kind: "expr", expr: this.parseExpr() };
    }
    this.expect(";");
    let test = null;
    if (this.peek().value !== ";") test = this.parseExpr();
    this.expect(";");
    let update = null;
    if (this.peek().value !== ")") update = this.parseExpr();
    this.expect(")");
    const body = this.parseStmt();
    return { kind: "for", init, test, update, body };
  }

  parseWhile() {
    this.expect("while");
    this.expect("(");
    const test = this.parseExpr();
    this.expect(")");
    const body = this.parseStmt();
    return { kind: "while", test, body };
  }

  parseExpr() {
    return this.parseAssign();
  }

  parseAssign() {
    const left = this.parseTernary();
    const op = this.peek().value;
    if (["=", "+=", "-=", "*=", "/="].includes(op)) {
      this.next();
      const right = this.parseAssign();
      return { kind: "assign", op, left, right };
    }
    return left;
  }

  parseTernary() {
    const cond = this.parseOr();
    if (this.match("?")) {
      const t = this.parseExpr();
      this.expect(":");
      const f = this.parseTernary();
      return { kind: "ternary", cond, t, f };
    }
    return cond;
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.match("||")) left = { kind: "binary", op: "||", left, right: this.parseAnd() };
    return left;
  }

  parseAnd() {
    let left = this.parseBitOr();
    while (this.match("&&")) left = { kind: "binary", op: "&&", left, right: this.parseBitOr() };
    return left;
  }

  parseBitOr() {
    let left = this.parseBitXor();
    while (this.match("|")) left = { kind: "binary", op: "|", left, right: this.parseBitXor() };
    return left;
  }

  parseBitXor() {
    let left = this.parseBitAnd();
    while (this.match("^")) left = { kind: "binary", op: "^", left, right: this.parseBitAnd() };
    return left;
  }

  parseBitAnd() {
    let left = this.parseEquality();
    while (this.match("&")) left = { kind: "binary", op: "&", left, right: this.parseEquality() };
    return left;
  }

  parseEquality() {
    let left = this.parseRelational();
    while (this.peek().value === "==" || this.peek().value === "!=") {
      const op = this.next().value;
      left = { kind: "binary", op, left, right: this.parseRelational() };
    }
    return left;
  }

  parseRelational() {
    let left = this.parseShift();
    while (["<", "<=", ">", ">="].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: "binary", op, left, right: this.parseShift() };
    }
    return left;
  }

  parseShift() {
    let left = this.parseAdditive();
    while (this.peek().value === "<<" || this.peek().value === ">>") {
      const op = this.next().value;
      left = { kind: "binary", op, left, right: this.parseAdditive() };
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.peek().value === "+" || this.peek().value === "-") {
      const op = this.next().value;
      left = { kind: "binary", op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    while (["*", "/", "%"].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: "binary", op, left, right: this.parseUnary() };
    }
    return left;
  }

  parseUnary() {
    const v = this.peek().value;
    if (["-", "+", "!", "~", "++", "--"].includes(v)) {
      const op = this.next().value;
      return { kind: "unary", op, arg: this.parseUnary(), prefix: true };
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let node = this.parsePrimary();
    while (true) {
      if (this.match("(")) {
        const args = [];
        if (!this.match(")")) {
          do {
            args.push(this.parseExpr());
          } while (this.match(","));
          this.expect(")");
        }
        node = { kind: "call", callee: node, args, line: node.line };
      } else if (this.peek().value === "++" || this.peek().value === "--") {
        const op = this.next().value;
        node = { kind: "unary", op, arg: node, prefix: false };
      } else {
        break;
      }
    }
    return node;
  }

  parsePrimary() {
    const t = this.next();
    if (t.type === "number") return { kind: "literal", value: t.value, line: t.line };
    if (t.type === "string") return { kind: "literal", value: t.value, line: t.line };
    if (t.type === "ident") {
      if (t.value === "true") return { kind: "literal", value: 1, line: t.line };
      if (t.value === "false") return { kind: "literal", value: 0, line: t.line };
      return { kind: "ident", name: t.value, line: t.line };
    }
    if (t.value === "(") {
      const expr = this.parseExpr();
      this.expect(")");
      return expr;
    }
    throw new Error(`Line ${t.line}: unexpected token '${t.value || t.type}'`);
  }
}

class ReturnSignal {
  constructor(value) {
    this.value = value;
  }
}
const BREAK_SIGNAL = Symbol("break");
const CONTINUE_SIGNAL = Symbol("continue");

// MoonLight fixed-point trig matching MoonLiveBuiltins_common.h
function mlTurn(n) {
  const d = n | 0;
  return d === 0 ? 0 : Math.trunc(65536 / d);
}

function mlSin(angle) {
  const rad = ((angle & 0xffff) * 2 * Math.PI) / 65536;
  return Math.round(Math.sin(rad) * 32767) + 32768;
}

function mlCos(angle) {
  const rad = ((angle & 0xffff) * 2 * Math.PI) / 65536;
  return Math.round(Math.cos(rad) * 32767) + 32768;
}

function mlScale(value, n) {
  const v = value >>> 0;
  const s = n >>> 0;
  return Math.floor((v * s) / 65536);
}

function mlMod(a, b) {
  const ai = a | 0;
  const bi = b | 0;
  if (bi === 0) return 0;
  return ai % bi;
}

function mlDiv(a, b) {
  const ai = a | 0;
  const bi = b | 0;
  if (bi === 0) return ai > 0 ? 2147483647 : ai < 0 ? -2147483648 : 0;
  return Math.trunc(ai / bi);
}

/**
 * Mirrors MoonLight's `LayoutPanels.h` PanelRecorder: tracks each panel's light span,
 * inferred row length, row count, orthonormal basis (`plainRows`), and 2D bounds across
 * both `addLight()` and `addGap()` slots separated by `nextPanel()`.
 */
class PanelRecorder {
  constructor() {
    this.panels = [];
    this.hasMarkers = false;
    this.curStart = 0;
    this.curCount = 0;
    this.ox = 0;
    this.oy = 0;
    this.oz = 0;
    this.ux = 0;
    this.uy = 0;
    this.vx = 0;
    this.vy = 0;
    this.rowLen = 0;
    this.alongOk = true;
    this.stepOk = true;
    this.downOk = false;
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.minY = Infinity;
    this.maxY = -Infinity;
  }

  static unitStep(dx, dy) {
    return (Math.abs(dx) === 1 && dy === 0) || (dx === 0 && Math.abs(dy) === 1);
  }

  recordSlot(idx, x, y, z) {
    if (this.curCount === 0) {
      this.curStart = idx;
      this.ox = x;
      this.oy = y;
      this.oz = z;
      this.rowLen = 0;
      this.alongOk = true;
      this.stepOk = true;
      this.downOk = false;
      this.minX = this.maxX = x;
      this.minY = this.maxY = y;
    } else {
      if (x < this.minX) this.minX = x;
      if (x > this.maxX) this.maxX = x;
      if (y < this.minY) this.minY = y;
      if (y > this.maxY) this.maxY = y;
      if (this.curCount === 1) {
        this.ux = x - this.ox;
        this.uy = y - this.oy;
        this.alongOk = z === this.oz && PanelRecorder.unitStep(this.ux, this.uy);
        this.stepOk = this.alongOk;
      } else if (this.alongOk) {
        this.checkNextSlot(this.curCount, x, y, z);
      }
    }
    this.curCount++;
  }

  isAt(x, y, z, col, row) {
    return z === this.oz && x === this.ox + col * this.ux + row * this.vx && y === this.oy + col * this.uy + row * this.vy;
  }

  checkNextSlot(j, x, y, z) {
    if (this.rowLen === 0) {
      if (this.isAt(x, y, z, j, 0)) return;
      this.rowLen = j <= 0xffff ? j : 0;
      this.vx = x - this.ox;
      this.vy = y - this.oy;
      this.downOk = this.rowLen > 0 && z === this.oz && PanelRecorder.unitStep(this.vx, this.vy) && (this.ux * this.vx + this.uy * this.vy === 0);
      if (!this.downOk) this.stepOk = false;
      return;
    }
    if (!this.stepOk) return;
    const col = j % this.rowLen;
    const row = Math.trunc(j / this.rowLen);
    if (!this.isAt(x, y, z, col, row)) this.stepOk = false;
  }

  nextPanel() {
    if (this.curCount === 0) return;
    this.hasMarkers = true;
    this.closeCurrent();
  }

  finish() {
    this.closeCurrent();
    return { panels: this.panels, hasMarkers: this.hasMarkers };
  }

  closeCurrent() {
    if (this.curCount === 0) return;
    let rowLen = 0;
    let rows = 0;
    let plainRows = false;
    if (this.alongOk) {
      if (this.rowLen === 0) {
        rowLen = this.curCount <= 0xffff ? this.curCount : 0;
        rows = rowLen > 0 ? 1 : 0;
        plainRows = this.stepOk && rowLen > 0;
      } else if (this.curCount % this.rowLen === 0) {
        rowLen = this.rowLen;
        rows = Math.trunc(this.curCount / this.rowLen);
        plainRows = this.stepOk && this.downOk && rows > 0;
      }
    }
    this.panels.push({
      start: this.curStart,
      count: this.curCount,
      rowLen,
      rows,
      plainRows,
      minX: this.minX,
      maxX: this.maxX,
      minY: this.minY,
      maxY: this.maxY,
    });
    this.curCount = 0;
  }
}

function summarizePanels(panels, hasMarkers) {
  if (!panels.length) return null;
  const first = panels[0];
  const uniform = panels.every((p) => p.rowLen === first.rowLen && p.rows === first.rows && p.count === first.count);
  const allPlainRows = panels.every((p) => p.plainRows);
  const scanRate = first.rows >= 8 && first.rows % 2 === 0 && [4, 8, 16, 32].includes(first.rows / 2) ? first.rows / 2 : null;
  return {
    count: panels.length,
    hasMarkers,
    cols: first.rowLen,
    rows: first.rows,
    uniform,
    allPlainRows,
    autoScanRate: uniform ? scanRate : null,
  };
}

/**
 * Parse and evaluate a MoonLive `.mll` layout script.
 * @param {string} source - The `.mll` script text.
 * @param {Record<string, number>} [overrides={}] - Control overrides (key -> numeric value).
 */
export function evaluateMll(source, overrides = {}) {
  const { tokens, lineComments } = tokenize(source);
  const parser = new Parser(tokens, lineComments);
  const program = parser.parseProgram();

  const fieldValues = new Map();
  const fieldTypes = new Map();
  const fieldComments = new Map();
  const controls = [];
  const lights = [];
  const gaps = [];
  const recorder = new PanelRecorder();
  let slotIndex = 0;
  let steps = 0;
  let callDepth = 0;

  const tick = () => {
    steps++;
    if (steps > MAX_STEPS) {
      throw new Error("Layout script exceeded execution limit (possible infinite loop)");
    }
  };

  function getVar(name, scopes) {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].has(name)) return scopes[i].get(name);
    }
    if (fieldValues.has(name)) return fieldValues.get(name);
    return 0;
  }

  function setVar(name, val, scopes) {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].has(name)) {
        scopes[i].set(name, val);
        return val;
      }
    }
    fieldValues.set(name, val);
    return val;
  }

  function evalExpr(node, scopes) {
    if (!node) return 0;
    switch (node.kind) {
      case "literal":
        return node.value;
      case "ident":
        return getVar(node.name, scopes);
      case "unary": {
        if (node.op === "++" || node.op === "--") {
          const name = node.arg.name;
          const prev = Number(getVar(name, scopes)) || 0;
          const next = node.op === "++" ? prev + 1 : prev - 1;
          setVar(name, next, scopes);
          return node.prefix ? next : prev;
        }
        const v = evalExpr(node.arg, scopes);
        if (node.op === "-") return -v;
        if (node.op === "+") return +v;
        if (node.op === "!") return v ? 0 : 1;
        if (node.op === "~") return ~v;
        return v;
      }
      case "binary": {
        if (node.op === "&&") return evalExpr(node.left, scopes) ? (evalExpr(node.right, scopes) ? 1 : 0) : 0;
        if (node.op === "||") return evalExpr(node.left, scopes) ? 1 : (evalExpr(node.right, scopes) ? 1 : 0);
        const l = evalExpr(node.left, scopes);
        const r = evalExpr(node.right, scopes);
        switch (node.op) {
          case "+": return l + r;
          case "-": return l - r;
          case "*": return l * r;
          case "/": return mlDiv(l, r);
          case "%": return mlMod(l, r);
          case "<<": return l << r;
          case ">>": return l >> r;
          case "|": return l | r;
          case "&": return l & r;
          case "^": return l ^ r;
          case "==": return l === r ? 1 : 0;
          case "!=": return l !== r ? 1 : 0;
          case "<": return l < r ? 1 : 0;
          case "<=": return l <= r ? 1 : 0;
          case ">": return l > r ? 1 : 0;
          case ">=": return l >= r ? 1 : 0;
          default: return 0;
        }
      }
      case "ternary":
        return evalExpr(node.cond, scopes) ? evalExpr(node.t, scopes) : evalExpr(node.f, scopes);
      case "assign": {
        if (node.left.kind !== "ident") return 0;
        const name = node.left.name;
        const rhs = evalExpr(node.right, scopes);
        const cur = getVar(name, scopes);
        let next = rhs;
        if (node.op === "+=") next = cur + rhs;
        else if (node.op === "-=") next = cur - rhs;
        else if (node.op === "*=") next = cur * rhs;
        else if (node.op === "/=") next = mlDiv(cur, rhs);
        return setVar(name, next, scopes);
      }
      case "call": {
        const fnName = node.callee.kind === "ident" ? node.callee.name : "";
        if (fnName === "addControl") {
          const label = String(evalExpr(node.args[0], scopes));
          const fieldName = node.args[1]?.kind === "ident" ? node.args[1].name : label;
          const rawMin = Number(evalExpr(node.args[2], scopes));
          const rawMax = Number(evalExpr(node.args[3], scopes));
          const min = Number.isFinite(rawMin) ? rawMin : 0;
          const max = Number.isFinite(rawMax) ? rawMax : 255;
          const curVal = Number(fieldValues.get(fieldName) ?? min);
          controls.push({
            kind: "range",
            name: label,
            field: fieldName,
            min,
            max,
            defaultValue: curVal,
            value: curVal,
            description: lineComments.get(node.line) || fieldComments.get(fieldName) || "",
          });
          return 0;
        }
        if (fnName === "addSelect") {
          const label = String(evalExpr(node.args[0], scopes));
          const fieldName = node.args[1]?.kind === "ident" ? node.args[1].name : label;
          const rawOpts = String(evalExpr(node.args[2], scopes));
          const options = rawOpts.split("|").map((s) => s.trim()).filter(Boolean);
          const curVal = Number(fieldValues.get(fieldName) ?? 0);
          controls.push({
            kind: "select",
            name: label,
            field: fieldName,
            options,
            min: 0,
            max: Math.max(0, options.length - 1),
            defaultValue: curVal,
            value: curVal,
            description: lineComments.get(node.line) || fieldComments.get(fieldName) || "",
          });
          return 0;
        }

        const evalArgs = node.args.map((a) => evalExpr(a, scopes));
        if (fnName === "addLight" || fnName === "addGap") {
          if (slotIndex >= MAX_LIGHTS) {
            throw new Error(`Layout exceeded ${MAX_LIGHTS} lights`);
          }
          const x = Math.round(Number(evalArgs[0]) || 0);
          const y = Math.round(Number(evalArgs[1]) || 0);
          const z = Math.round(Number(evalArgs[2]) || 0);
          const idx = slotIndex++;
          const entry = { x, y, z, index: idx };
          recorder.recordSlot(idx, x, y, z);
          if (fnName === "addGap") gaps.push(entry);
          else lights.push(entry);
          return 0;
        }
        if (fnName === "nextPanel") {
          recorder.nextPanel();
          return 0;
        }
        if (fnName === "turn") return mlTurn(evalArgs[0]);
        if (fnName === "sin") return mlSin(evalArgs[0]);
        if (fnName === "cos") return mlCos(evalArgs[0]);
        if (fnName === "scale") return mlScale(evalArgs[0], evalArgs[1]);
        if (fnName === "mod") return mlMod(evalArgs[0], evalArgs[1]);
        if (fnName === "abs") return Math.abs(evalArgs[0] | 0);
        if (fnName === "min") return Math.min(evalArgs[0], evalArgs[1]);
        if (fnName === "max") return Math.max(evalArgs[0], evalArgs[1]);
        if (fnName === "clamp") return Math.min(Math.max(evalArgs[0], evalArgs[1]), evalArgs[2]);
        if (fnName === "sqrt") return Math.round(Math.sqrt(Math.max(0, evalArgs[0])));
        if (fnName === "pow") return Math.round(Math.pow(evalArgs[0], evalArgs[1]));
        if (fnName === "atan2") {
          const a = Math.atan2(evalArgs[0], evalArgs[1]);
          return Math.round(((a < 0 ? a + 2 * Math.PI : a) * 65536) / (2 * Math.PI)) & 0xffff;
        }
        if (program.methods.has(fnName)) {
          return callMethod(program.methods.get(fnName), evalArgs);
        }
        throw new Error(`Line ${node.line || "?"}: unknown function '${fnName}'`);
      }
      default:
        return 0;
    }
  }

  function execStmt(stmt, scopes) {
    tick();
    if (!stmt || stmt.kind === "empty") return;
    switch (stmt.kind) {
      case "block": {
        scopes.push(new Map());
        try {
          for (const s of stmt.stmts) {
            const sig = execStmt(s, scopes);
            if (sig === BREAK_SIGNAL || sig === CONTINUE_SIGNAL) return sig;
          }
        } finally {
          scopes.pop();
        }
        return;
      }
      case "vardecl": {
        const curScope = scopes[scopes.length - 1];
        for (const d of stmt.decls) {
          const val = d.init ? evalExpr(d.init, scopes) : 0;
          curScope.set(d.name, val);
        }
        return;
      }
      case "expr":
        evalExpr(stmt.expr, scopes);
        return;
      case "return":
        throw new ReturnSignal(stmt.expr ? evalExpr(stmt.expr, scopes) : 0);
      case "break":
        return BREAK_SIGNAL;
      case "continue":
        return CONTINUE_SIGNAL;
      case "if":
        if (evalExpr(stmt.test, scopes)) return execStmt(stmt.cons, scopes);
        if (stmt.alt) return execStmt(stmt.alt, scopes);
        return;
      case "while":
        while (evalExpr(stmt.test, scopes)) {
          const sig = execStmt(stmt.body, scopes);
          if (sig === BREAK_SIGNAL) break;
        }
        return;
      case "for": {
        scopes.push(new Map());
        try {
          if (stmt.init) execStmt(stmt.init, scopes);
          while (!stmt.test || evalExpr(stmt.test, scopes)) {
            const sig = execStmt(stmt.body, scopes);
            if (sig === BREAK_SIGNAL) break;
            if (stmt.update) evalExpr(stmt.update, scopes);
          }
        } finally {
          scopes.pop();
        }
        return;
      }
      default:
        return;
    }
  }

  function callMethod(method, args = []) {
    if (callDepth >= MAX_CALL_DEPTH) {
      throw new Error("Layout script exceeded recursion limit");
    }
    callDepth++;
    const scope = new Map();
    method.params.forEach((p, idx) => scope.set(p, args[idx] ?? 0));
    try {
      execStmt(method.body, [scope]);
    } catch (err) {
      if (err instanceof ReturnSignal) return err.value;
      throw err;
    } finally {
      callDepth--;
    }
    return 0;
  }

  // 1. Initialize fields with defaults
  for (const f of program.fields) {
    fieldTypes.set(f.name, f.type);
    if (lineComments.has(f.line)) fieldComments.set(f.name, lineComments.get(f.line));
    const val = f.init ? evalExpr(f.init, []) : 0;
    fieldValues.set(f.name, val);
  }

  // 2. Discover controls
  if (program.methods.has("defineControls")) {
    callMethod(program.methods.get("defineControls"), []);
  }

  // 3. Apply user overrides to fields and controls
  for (const ctrl of controls) {
    const overrideKey = ctrl.name in overrides ? ctrl.name : ctrl.field in overrides ? ctrl.field : null;
    if (overrideKey !== null) {
      const clamped = Math.min(Math.max(Math.round(Number(overrides[overrideKey])), ctrl.min), ctrl.max);
      ctrl.value = clamped;
      fieldValues.set(ctrl.field, clamped);
    }
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (fieldValues.has(k) && !controls.some((c) => c.field === k || c.name === k)) {
      fieldValues.set(k, Number(v));
    }
  }

  // 4. Read dimensions() if present
  let declaredDims = 2;
  if (program.methods.has("dimensions")) {
    declaredDims = Number(callMethod(program.methods.get("dimensions"), [])) || 2;
  }

  // 5. Evaluate placeLights()
  if (!program.methods.has("placeLights")) {
    throw new Error("No placeLights() method found in .mll layout script");
  }
  callMethod(program.methods.get("placeLights"), []);

  if (lights.length === 0 && gaps.length === 0) {
    throw new Error("placeLights() emitted 0 lights");
  }

  const { panels: rawPanels, hasMarkers } = recorder.finish();

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  // Both lights and gaps occupy physical positions and count toward the bounding box (matching MoonLight Layer.cpp).
  for (const list of [lights, gaps]) {
    for (const p of list) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
  }

  // MoonLight measures its wall from the origin (0..maxX, 0..maxY, 0..maxZ).
  // Only shift when negative coordinates are present so the canvas stays valid and flag a warning.
  const hasNegativeCoords = minX < 0 || minY < 0 || minZ < 0;
  const shiftX = minX < 0 ? -minX : 0;
  const shiftY = minY < 0 ? -minY : 0;
  const shiftZ = minZ < 0 ? -minZ : 0;

  const width = Math.max(1, maxX + shiftX + 1);
  const height = Math.max(1, maxY + shiftY + 1);
  const depth = Math.max(1, maxZ + shiftZ + 1);

  const normalize = (p) => ({
    x: p.x + shiftX,
    y: p.y + shiftY,
    z: p.z + shiftZ,
    rawX: p.x,
    rawY: p.y,
    rawZ: p.z,
    index: p.index,
  });

  const normalizedLights = lights.map(normalize);
  const normalizedGaps = gaps.map(normalize);
  const panels = rawPanels.map((p) => ({
    ...p,
    minX: p.minX + shiftX,
    maxX: p.maxX + shiftX,
    minY: p.minY + shiftY,
    maxY: p.maxY + shiftY,
  }));
  const panelSummary = summarizePanels(panels, hasMarkers);
  const warnings = [];
  if (hasNegativeCoords) {
    warnings.push(`Negative coordinates (${minX}, ${minY}, ${minZ}) were shifted to 0 for preview; MoonLight expects coordinates >= 0.`);
  }
  if (panelSummary && !panelSummary.allPlainRows && hasMarkers) {
    warnings.push("One or more panels are not plain-row grids; HUB75 requires plain-row panels.");
  }

  return {
    className: program.className,
    dimensions: declaredDims,
    width,
    height,
    depth,
    lightCount: normalizedLights.length,
    gapCount: normalizedGaps.length,
    totalSlots: normalizedLights.length + normalizedGaps.length,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ },
    hasNegativeCoords,
    hasMarkers,
    panels,
    panelSummary,
    warnings,
    controls,
    lights: normalizedLights,
    gaps: normalizedGaps,
  };
}

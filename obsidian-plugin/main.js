/*
Quote Fixer —— 修复 AI 输出文本中错误的引号
源码: https://github.com/ (本地仓库 quote_fixer)
*/

var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => QuoteFixerPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");

// src/core.ts
var KNOWN_QUOTES = {
  "\u201C": { kind: "double", role: "open" },
  // "
  "\u201D": { kind: "double", role: "close" },
  // "
  "\u2018": { kind: "single", role: "open" },
  // '
  "\u2019": { kind: "single", role: "close" },
  // '
  "\u300C": { kind: "double", role: "open" },
  // 「
  "\u300D": { kind: "double", role: "close" },
  // 」
  "\u300E": { kind: "single", role: "open" },
  // 『
  "\u300F": { kind: "single", role: "close" },
  // 』
  "\xAB": { kind: "double", role: "open" },
  // «
  "\xBB": { kind: "double", role: "close" },
  // »
  "\u201E": { kind: "double", role: "open" },
  // „
  "\u201A": { kind: "single", role: "open" },
  // ‚
  "\u201B": { kind: "single", role: "close" },
  // ‛
  "\u301D": { kind: "double", role: "open" },
  // 〝
  "\u301E": { kind: "double", role: "close" }
  // 〞
};
var STRAIGHT_DOUBLE = '"';
var STRAIGHT_SINGLE = "'";
var MASK_OPEN = "\uE000";
var MASK_CLOSE = "\uE001";
var MASK_DIGITS = "\uE010\uE011\uE012\uE013\uE014\uE015\uE016\uE017\uE018\uE019";
function isCjkChar(ch) {
  if (!ch) return false;
  const cp = ch.codePointAt(0);
  return cp >= 19968 && cp <= 40959 || // CJK 统一表意
  cp >= 13312 && cp <= 19903 || // 扩展 A
  cp >= 131072 && cp <= 173791 || // 扩展 B
  cp >= 173824 && cp <= 177983 || // 扩展 C
  cp >= 177984 && cp <= 178207 || // 扩展 D
  cp >= 12352 && cp <= 12543 || // 假名
  cp >= 44032 && cp <= 55215 || // 谚文
  cp >= 12288 && cp <= 12351 || // CJK 标点
  cp >= 65280 && cp <= 65519;
}
function isAsciiLetter(ch) {
  return /[A-Za-z]/.test(ch);
}
function isAsciiAlnum(ch) {
  return /[A-Za-z0-9]/.test(ch);
}
function isSpace(ch) {
  return ch === " " || ch === "	" || ch === "\n" || ch === "\r";
}
function prevSignificant(text, idx) {
  for (let j = idx - 1; j >= 0; j--) {
    if (!isSpace(text[j])) return text[j];
  }
  return null;
}
function nextSignificant(text, idx) {
  for (let j = idx; j < text.length; j++) {
    if (!isSpace(text[j])) return text[j];
  }
  return null;
}
var COST = {
  /** 违背已知引号(弯引号)自身角色 */
  knownFlip: 40,
  /** 违背直引号的上下文启发式偏好 */
  straightFlip: 6,
  /** 删除一个重复引号 */
  delete: 20,
  /** 闭引号找不到对应开引号 */
  unmatchedClose: 100,
  /** 段末仍未闭合的开引号 */
  unclosedOpen: 12,
  /** 同类引号嵌套(双左引号的典型形态) */
  sameKindNest: 25,
  /** 违反配对可行性(理论上不该发生,用于硬约束) */
  infeasible: 1e6
};
function solveRoles(tokens, text) {
  const memo = /* @__PURE__ */ new Map();
  const topKind = (stack) => {
    if (stack.length === 0) return null;
    const c = stack[stack.length - 1];
    return c === "D" || c === "d" ? "double" : "single";
  };
  const topIsKnown = (stack) => {
    if (stack.length === 0) return false;
    const c = stack[stack.length - 1];
    return c === "D" || c === "S";
  };
  const pendingCount = (stack, kind) => {
    const upper = kind === "double" ? "D" : "S";
    const lower = kind === "double" ? "d" : "s";
    let n = 0;
    for (const c of stack) if (c === upper || c === lower) n++;
    return n;
  };
  const remainingSameKind = (i, kind) => {
    let n = 0;
    for (let j = i + 1; j < tokens.length; j++) if (tokens[j].kind === kind) n++;
    return n;
  };
  const isApostropheContext = (i) => {
    const tok = tokens[i];
    if (tok.kind !== "single") return false;
    if (!(tok.start > 0 && !isSpace(text[tok.start - 1]))) return false;
    const prev = prevSignificant(text, tok.start);
    const next = nextSignificant(text, tok.end);
    return prev !== null && isAsciiLetter(prev) && next !== null && isAsciiLetter(next);
  };
  const heuristic = (i, stack) => {
    const tok = tokens[i];
    const tk = topKind(stack);
    if (tk === tok.kind) {
      return topIsKnown(stack) ? "open" : "close";
    }
    const prev = prevSignificant(text, tok.start);
    const next = nextSignificant(text, tok.end);
    const attached = tok.start > 0 && !isSpace(text[tok.start - 1]);
    if (isApostropheContext(i)) {
      return "apos";
    }
    if (attached && prev !== null && isAsciiAlnum(prev) && !(next !== null && isAsciiLetter(next))) {
      return "close";
    }
    return "open";
  };
  const candidates = (i, stack) => {
    const tok = tokens[i];
    const list = [];
    if (tok.known) {
      if (tok.known === "close" && isApostropheContext(i)) {
        list.push({ role: "apos", cost: 0 });
        list.push({ role: "close", cost: COST.straightFlip });
        list.push({ role: "open", cost: COST.knownFlip });
      } else {
        list.push({ role: tok.known, cost: 0 });
        list.push({ role: tok.known === "open" ? "close" : "open", cost: COST.knownFlip });
      }
    } else {
      const pref = heuristic(i, stack);
      list.push({ role: pref, cost: 0 });
      if (pref === "apos") {
        list.push({ role: "open", cost: COST.straightFlip });
        list.push({ role: "close", cost: COST.straightFlip });
      } else {
        list.push({ role: pref === "open" ? "close" : "open", cost: COST.straightFlip });
      }
    }
    const prev = i > 0 ? tokens[i - 1] : null;
    const adjacentDuplicate = !!prev && prev.kind === tok.kind && text.slice(prev.end, tok.start).trim() === "";
    const pendingSameKindOpen = pendingCount(stack, tok.kind) > 0;
    if (adjacentDuplicate || pendingSameKindOpen) {
      list.push({ role: "delete", cost: COST.delete });
    }
    return list;
  };
  const dfs = (i, stack) => {
    if (i === tokens.length) {
      return { cost: stack.length * COST.unclosedOpen, roles: [] };
    }
    const key = `${i}|${stack}`;
    const hit = memo.get(key);
    if (hit) return hit;
    const tok = tokens[i];
    const pending = pendingCount(stack, tok.kind);
    const remain = remainingSameKind(i, tok.kind);
    let bestResult = { cost: Number.POSITIVE_INFINITY, roles: [] };
    for (const cand of candidates(i, stack)) {
      let extra = cand.cost;
      let nextStack = stack;
      let feasible = true;
      if (cand.role === "open") {
        if (topKind(stack) === tok.kind && tok.known !== null) extra += COST.sameKindNest;
        const ch = tok.kind === "double" ? tok.known ? "D" : "d" : tok.known ? "S" : "s";
        nextStack = stack + ch;
        if (remain < pending + 1) feasible = false;
      } else if (cand.role === "close") {
        if (topKind(stack) !== tok.kind) extra += COST.unmatchedClose;
        else nextStack = stack.slice(0, -1);
        if (pending < 1) feasible = false;
        if (remain < pending - 1) feasible = false;
      } else {
        if (remain < pending) feasible = false;
      }
      if (!feasible) extra += COST.infeasible;
      const sub = dfs(i + 1, nextStack);
      const total = extra + sub.cost;
      if (total < bestResult.cost) {
        bestResult = { cost: total, roles: [cand.role, ...sub.roles] };
      }
    }
    memo.set(key, bestResult);
    return bestResult;
  };
  return dfs(0, "").roles;
}
function tokenize(text) {
  const tokens = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const known = KNOWN_QUOTES[ch];
    if (known) {
      tokens.push({
        kind: known.kind,
        known: known.role,
        corner: ch === "\u300C" || ch === "\u300D" || ch === "\u300E" || ch === "\u300F",
        start: i,
        end: i + 1
      });
    } else if (ch === STRAIGHT_DOUBLE) {
      tokens.push({ kind: "double", known: null, corner: false, start: i, end: i + 1 });
    } else if (ch === STRAIGHT_SINGLE) {
      tokens.push({ kind: "single", known: null, corner: false, start: i, end: i + 1 });
    }
  }
  return tokens;
}
var INLINE_CODE_RE = /(`+)([^`\n]*?)\1/g;
var INLINE_MATH_RE = /\$[^$\n]+\$/g;
var INLINE_HTML_RE = /<\/?[A-Za-z][^<>\n]*>/g;
var LINK_DEST_RE = /(\[[^\]\n]*\])\(([^)\n]*)\)/g;
function encodeMask(index) {
  let digits = "";
  for (const d of String(index)) digits += MASK_DIGITS[Number(d)];
  return MASK_OPEN + digits + MASK_CLOSE;
}
var MASK_RE = new RegExp(`${MASK_OPEN}([${MASK_DIGITS}]*)${MASK_CLOSE}`, "g");
function decodeMask(seq) {
  let s = "";
  for (const ch of seq) s += String(MASK_DIGITS.indexOf(ch));
  return Number(s);
}
function restoreMask(text, map) {
  if (!map.length) return text;
  return text.replace(MASK_RE, (m, seq) => {
    const n = decodeMask(seq);
    return n < map.length ? map[n] : m;
  });
}
function splitPrefix(raw) {
  let rest = raw;
  let prefix = "";
  const indentMatch = /^[ \t]*/.exec(rest);
  prefix += indentMatch[0];
  rest = rest.slice(indentMatch[0].length);
  for (; ; ) {
    const m = /^(>[ \t]?)/.exec(rest);
    if (!m) break;
    prefix += m[1];
    rest = rest.slice(m[1].length);
    const m2 = /^[ \t]*/.exec(rest);
    prefix += m2[0];
    rest = rest.slice(m2[0].length);
  }
  const listMatch = /^([-*+]|\d{1,9}[.)])([ \t]+)/.exec(rest);
  if (listMatch) {
    prefix += listMatch[0];
    rest = rest.slice(listMatch[0].length);
  }
  return { prefix, body: rest };
}
function startsNewBlock(body) {
  const t = body.trim();
  if (t === "") return true;
  if (/^#{1,6}(\s|$)/.test(t)) return true;
  if (/^([-*+]|\d{1,9}[.)])\s+/.test(t)) return true;
  if (/^\|/.test(t)) return true;
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return true;
  return false;
}
function fixText(text, options = {}) {
  var _a, _b, _c, _d, _e;
  const cjkStyle = (_a = options.cjkStyle) != null ? _a : "curly";
  const protectCode = (_b = options.protectCode) != null ? _b : true;
  const protectMath = (_c = options.protectMath) != null ? _c : true;
  const protectFrontmatter = (_d = options.protectFrontmatter) != null ? _d : true;
  const protectHtml = (_e = options.protectHtml) != null ? _e : true;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const out = new Array(lines.length).fill("");
  const prefixes = new Array(lines.length).fill("");
  const bodies = new Array(lines.length).fill("");
  const maps = new Array(lines.length).fill([]);
  let inFrontmatter = false;
  let fence = null;
  let inMath = false;
  let inHtmlComment = false;
  let inHtmlBlock = false;
  let block = [];
  const flushBlock = () => {
    if (!block.length) return;
    const joined = block.map((i) => bodies[i]).join("\n");
    const fixed = fixBlock(joined, cjkStyle).split("\n");
    block.forEach((lineIdx, k) => {
      var _a2;
      out[lineIdx] = prefixes[lineIdx] + restoreMask((_a2 = fixed[k]) != null ? _a2 : "", maps[lineIdx]);
    });
    block = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (protectFrontmatter && i === 0 && trimmed === "---") {
      inFrontmatter = true;
      out[i] = raw;
      continue;
    }
    if (inFrontmatter) {
      out[i] = raw;
      if (trimmed === "---" || trimmed === "...") inFrontmatter = false;
      continue;
    }
    if (fence !== null) {
      out[i] = raw;
      if (trimmed.startsWith(fence)) fence = null;
      continue;
    }
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch && protectCode) {
      fence = fenceMatch[1];
      out[i] = raw;
      continue;
    }
    if (inMath) {
      out[i] = raw;
      if (trimmed === "$$") inMath = false;
      continue;
    }
    if (protectMath && trimmed === "$$") {
      inMath = true;
      out[i] = raw;
      continue;
    }
    if (protectHtml) {
      if (inHtmlComment) {
        out[i] = raw;
        if (trimmed.includes("-->")) inHtmlComment = false;
        continue;
      }
      if (trimmed.startsWith("<!--")) {
        inHtmlComment = !trimmed.includes("-->");
        out[i] = raw;
        continue;
      }
      if (inHtmlBlock) {
        out[i] = raw;
        if (trimmed === "") inHtmlBlock = false;
        continue;
      }
      if (/^<[A-Za-z]/.test(trimmed)) {
        inHtmlBlock = true;
        out[i] = raw;
        continue;
      }
    }
    if (protectCode && /^(?: {4}|\t)/.test(raw)) {
      const { body } = splitPrefix(raw);
      const isListContinuation = /^(?:[-*+]|\d{1,9}[.)])\s+/.test(body.trim());
      if (!isListContinuation) {
        out[i] = raw;
        continue;
      }
    }
    const map = [];
    let masked = raw;
    if (protectCode) {
      masked = masked.replace(INLINE_CODE_RE, (m) => {
        map.push(m);
        return encodeMask(map.length - 1);
      });
    }
    if (protectMath) {
      masked = masked.replace(INLINE_MATH_RE, (m) => {
        map.push(m);
        return encodeMask(map.length - 1);
      });
    }
    if (protectHtml) {
      masked = masked.replace(INLINE_HTML_RE, (m) => {
        map.push(m);
        return encodeMask(map.length - 1);
      });
      masked = masked.replace(LINK_DEST_RE, (_m, head, dest) => {
        map.push(dest);
        return head + "(" + encodeMask(map.length - 1) + ")";
      });
    }
    const split = splitPrefix(masked);
    prefixes[i] = split.prefix;
    bodies[i] = split.body;
    maps[i] = map;
    if (split.body.trim() === "") {
      out[i] = raw;
      flushBlock();
      continue;
    }
    const isQuoteLine = split.prefix.includes(">");
    const prevIsQuote = block.length > 0 && prefixes[block[block.length - 1]].includes(">");
    if (block.length > 0 && !(isQuoteLine && prevIsQuote) && startsNewBlock(split.body)) {
      flushBlock();
    }
    block.push(i);
  }
  flushBlock();
  return out.join(eol);
}
function fixBlock(body, cjkStyle) {
  const tokens = tokenize(body);
  if (!tokens.length) return body;
  const roles = solveRoles(tokens, body);
  let out = "";
  let cursor = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const role = roles[i];
    out += body.slice(cursor, tok.start);
    cursor = tok.end;
    if (role === "delete") continue;
    if (role === "apos") {
      out += cjkStyle === "curly" || cjkStyle === "corner" ? "\u2019" : "'";
      continue;
    }
    if (tok.corner && cjkStyle === "curly") {
      out += body[tok.start];
      continue;
    }
    out += renderQuote(role, tok.kind, body, tok.start, cjkStyle);
  }
  out += body.slice(cursor);
  return out;
}
function renderQuote(role, kind, blockText, pos, cjkStyle) {
  const cjk = detectCjkContext(blockText, pos);
  const isOpen = role === "open";
  if (cjkStyle === "corner") {
    if (cjk) {
      if (kind === "double") return isOpen ? "\u300C" : "\u300D";
      return isOpen ? "\u300E" : "\u300F";
    }
    if (kind === "double") return isOpen ? "\u201C" : "\u201D";
    return isOpen ? "\u2018" : "\u2019";
  }
  if (cjkStyle === "split") {
    if (cjk) {
      if (kind === "double") return isOpen ? "\u201C" : "\u201D";
      return isOpen ? "\u2018" : "\u2019";
    }
    if (kind === "double") return isOpen ? '"' : '"';
    return isOpen ? "'" : "'";
  }
  if (cjkStyle === "straight") {
    if (kind === "double") return '"';
    return "'";
  }
  if (kind === "double") return isOpen ? "\u201C" : "\u201D";
  return isOpen ? "\u2018" : "\u2019";
}
function detectCjkContext(text, pos) {
  const left = prevSignificant(text, pos);
  if (left && isCjkChar(left)) return true;
  const right = nextSignificant(text, pos + 1);
  if (right && isCjkChar(right)) return true;
  return false;
}

// src/main.ts
var DEFAULT_SETTINGS = {
  cjkStyle: "curly",
  protectCode: true,
  protectMath: true,
  protectFrontmatter: true,
  protectHtml: true,
  fixOnSave: false,
  showNotice: true
};
var STYLE_BADGE = {
  curly: "\u201C\u201D",
  split: "\u4E2D/\u82F1",
  straight: '""',
  corner: "\u300C\u300D"
};
var STYLE_DESC = {
  curly: "\u5168\u89D2\u5F2F\u5F15\u53F7:\u4E2D\u6587\u201C\u5185\u5BB9\u201D \u82F1\u6587\u201Ccontent\u201D",
  split: '\u4E2D\u82F1\u5206\u522B:\u4E2D\u6587\u201C\u5185\u5BB9\u201D \u82F1\u6587"content"',
  straight: '\u534A\u89D2\u76F4\u5F15\u53F7:\u5168\u90E8"content"',
  corner: "CJK \u89D2\u5F15\u53F7:\u4E2D\u6587\u300C\u5185\u5BB9\u300D \u82F1\u6587\u201Ccontent\u201D"
};
var STYLE_ORDER = ["curly", "split", "straight", "corner"];
var QuoteFixerPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.settings = { ...DEFAULT_SETTINGS };
    /** 防止"保存时自动修复"触发写入死循环 */
    this.savingGuard = false;
    this.statusBar = null;
  }
  async onload() {
    await this.loadSettings();
    this.addRibbonIcon("quote", "Quote Fixer:\u4FEE\u590D\u5F53\u524D\u6587\u4EF6\u7684\u5F15\u53F7", async () => {
      await this.fixActiveFile();
    });
    this.statusBar = this.addStatusBarItem();
    this.statusBar.addClass("mod-clickable");
    this.statusBar.setAttribute("aria-label", "Quote Fixer:\u4FEE\u590D\u5F53\u524D\u6587\u4EF6\u7684\u5F15\u53F7");
    this.registerDomEvent(this.statusBar, "click", () => {
      void this.fixActiveFile();
    });
    this.updateStatusBar();
    this.addCommand({
      id: "fix-current-file",
      name: "\u4FEE\u590D\u5F53\u524D\u6587\u4EF6\u7684\u5F15\u53F7",
      callback: async () => {
        await this.fixActiveFile();
      }
    });
    this.addCommand({
      id: "fix-selection",
      name: "\u4FEE\u590D\u9009\u4E2D\u6587\u5B57\u7684\u5F15\u53F7",
      editorCallback: async (editor) => {
        this.fixSelection(editor);
      }
    });
    this.addCommand({
      id: "toggle-cjk-style",
      name: "\u5207\u6362\u5F15\u53F7\u6837\u5F0F",
      callback: async () => {
        const i = STYLE_ORDER.indexOf(this.settings.cjkStyle);
        this.settings.cjkStyle = STYLE_ORDER[(i + 1) % STYLE_ORDER.length];
        await this.saveSettings();
        this.updateStatusBar();
        new import_obsidian.Notice(`\u5F15\u53F7\u6837\u5F0F:${STYLE_DESC[this.settings.cjkStyle]}`);
      }
    });
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        menu.addItem((item) => {
          item.setTitle("\u4FEE\u590D\u5F15\u53F7").setIcon("quote").onClick(() => this.fixEditor(editor));
        });
      })
    );
    this.addSettingTab(new QuoteFixerSettingTab(this.app, this));
    if (this.settings.fixOnSave) {
      this.registerEvent(
        this.app.vault.on("modify", async (file) => {
          if (this.savingGuard) return;
          if (!(file instanceof import_obsidian.TFile) || file.extension !== "md") return;
          const content = await this.app.vault.read(file);
          const fixed = fixText(content, this.fixOptions());
          if (fixed === content) return;
          this.savingGuard = true;
          try {
            await this.app.vault.modify(file, fixed);
          } finally {
            this.savingGuard = false;
          }
        })
      );
    }
  }
  onunload() {
  }
  // ------------------------------------------------------------------
  // 设置
  // ------------------------------------------------------------------
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  fixOptions() {
    return {
      cjkStyle: this.settings.cjkStyle,
      protectCode: this.settings.protectCode,
      protectMath: this.settings.protectMath,
      protectFrontmatter: this.settings.protectFrontmatter,
      protectHtml: this.settings.protectHtml
    };
  }
  /** 更新底部状态栏按钮的标记与提示 */
  updateStatusBar() {
    if (!this.statusBar) return;
    this.statusBar.setText(STYLE_BADGE[this.settings.cjkStyle]);
    this.statusBar.title = `Quote Fixer \u2014 ${STYLE_DESC[this.settings.cjkStyle]}
\u70B9\u51FB\u4FEE\u590D\u5F53\u524D\u6587\u4EF6\u7684\u5F15\u53F7`;
  }
  // ------------------------------------------------------------------
  // 修复
  // ------------------------------------------------------------------
  async fixActiveFile() {
    const view = this.app.workspace.getActiveViewOfType(import_obsidian.MarkdownView);
    if (!view) {
      new import_obsidian.Notice("\u6CA1\u6709\u6D3B\u52A8\u7684 Markdown \u6587\u4EF6");
      return;
    }
    this.fixEditor(view.editor);
  }
  /** 修复一个编辑器里的内容 */
  fixEditor(editor) {
    const content = editor.getValue();
    const fixed = fixText(content, this.fixOptions());
    if (fixed === content) {
      if (this.settings.showNotice) new import_obsidian.Notice("\u65E0\u9700\u4FEE\u6539:\u5F15\u53F7\u5DF2\u7ECF\u89C4\u8303");
      return;
    }
    this.applyToEditor(editor, content, fixed);
    if (this.settings.showNotice) new import_obsidian.Notice("\u5DF2\u4FEE\u590D\u5F15\u53F7");
  }
  /** 修复选中的文字 */
  fixSelection(editor) {
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");
    if (from.line === to.line && from.ch === to.ch) {
      new import_obsidian.Notice("\u8BF7\u5148\u9009\u4E2D\u8981\u4FEE\u590D\u7684\u6587\u5B57");
      return;
    }
    const selected = editor.getRange(from, to);
    const fixed = fixText(selected, this.fixOptions());
    if (fixed === selected) {
      if (this.settings.showNotice) new import_obsidian.Notice("\u9009\u533A\u65E0\u9700\u4FEE\u6539");
      return;
    }
    editor.replaceRange(fixed, from, to);
    if (this.settings.showNotice) new import_obsidian.Notice("\u5DF2\u4FEE\u590D\u9009\u533A\u7684\u5F15\u53F7");
  }
  /**
   * 用新内容替换编辑器内容,并把光标 / 选区还原到等价位置。
   */
  applyToEditor(editor, oldText, newText) {
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");
    const oldFrom = offsetOf(editor, from);
    const oldTo = offsetOf(editor, to);
    const newFrom = mapOffset(oldText, newText, oldFrom);
    const newTo = mapOffset(oldText, newText, oldTo);
    editor.setValue(newText);
    editor.setSelection(posOf(newText, newFrom), posOf(newText, newTo));
  }
};
function offsetOf(editor, pos) {
  const lines = editor.getValue().split("\n");
  let offset = 0;
  for (let i = 0; i < pos.line && i < lines.length; i++) offset += lines[i].length + 1;
  return offset + pos.ch;
}
function posOf(text, offset) {
  const clamped = Math.max(0, Math.min(offset, text.length));
  const lines = text.slice(0, clamped).split("\n");
  return { line: lines.length - 1, ch: lines[lines.length - 1].length };
}
function mapOffset(oldText, newText, offset) {
  let p = 0;
  const limit = Math.min(oldText.length, newText.length);
  while (p < limit && oldText[p] === newText[p]) p++;
  if (offset <= p) return offset;
  let s = 0;
  while (s < limit - p && oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]) {
    s++;
  }
  const oldChangedEnd = oldText.length - s;
  if (offset >= oldChangedEnd) return offset + (newText.length - oldText.length);
  return p;
}
var QuoteFixerSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new import_obsidian.Setting(containerEl).setName("\u5F15\u53F7\u6837\u5F0F").setDesc(
      '\u5168\u89D2\u5F2F\u5F15\u53F7:\u4E2D\u6587\u201C\u5185\u5BB9\u201D \u82F1\u6587\u201Ccontent\u201D\n\u4E2D\u82F1\u5206\u522B:\u4E2D\u6587\u201C\u5185\u5BB9\u201D \u82F1\u6587"content"\n\u534A\u89D2\u76F4\u5F15\u53F7:\u5168\u90E8"content"\nCJK \u89D2\u5F15\u53F7:\u4E2D\u6587\u300C\u5185\u5BB9\u300D \u82F1\u6587\u201Ccontent\u201D'
    ).addDropdown(
      (dd) => dd.addOption("curly", "\u5168\u89D2\u5F2F\u5F15\u53F7 \u201C\u5185\u5BB9\u201D").addOption("split", '\u4E2D\u82F1\u5206\u522B \u201C\u5185\u5BB9\u201D / "content"').addOption("straight", '\u534A\u89D2\u76F4\u5F15\u53F7 "content"').addOption("corner", "CJK \u89D2\u5F15\u53F7 \u300C\u5185\u5BB9\u300D").setValue(this.plugin.settings.cjkStyle).onChange(async (value) => {
        this.plugin.settings.cjkStyle = value;
        await this.plugin.saveSettings();
        this.plugin.updateStatusBar();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u4FDD\u62A4\u4EE3\u7801\u5757").setDesc("\u4E0D\u4FEE\u6539 ``` \u4EE3\u7801\u5757\u3001\u7F29\u8FDB\u4EE3\u7801\u5757\u4E0E\u884C\u5185 `code` \u5185\u7684\u5F15\u53F7").addToggle(
      (t) => t.setValue(this.plugin.settings.protectCode).onChange(async (value) => {
        this.plugin.settings.protectCode = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u4FDD\u62A4\u6570\u5B66\u516C\u5F0F").setDesc("\u4E0D\u4FEE\u6539 $$ \u516C\u5F0F\u5757\u4E0E $\u884C\u5185\u516C\u5F0F$ \u5185\u7684\u5F15\u53F7").addToggle(
      (t) => t.setValue(this.plugin.settings.protectMath).onChange(async (value) => {
        this.plugin.settings.protectMath = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u4FDD\u62A4 YAML frontmatter").setDesc("\u4E0D\u4FEE\u6539\u6587\u4EF6\u5934\u90E8\u7684 --- frontmatter,\u907F\u514D\u7834\u574F YAML \u89E3\u6790").addToggle(
      (t) => t.setValue(this.plugin.settings.protectFrontmatter).onChange(async (value) => {
        this.plugin.settings.protectFrontmatter = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u4FDD\u62A4 HTML \u4E0E\u94FE\u63A5\u6807\u9898").setDesc(
      '\u4E0D\u4FEE\u6539 <div class="x"> \u4E4B\u7C7B\u7684 HTML \u5C5E\u6027\u3001<!-- \u6CE8\u91CA -->\u3001\u4EE5\u53CA [\u94FE\u63A5](url "\u6807\u9898") \u7684\u6807\u9898'
    ).addToggle(
      (t) => t.setValue(this.plugin.settings.protectHtml).onChange(async (value) => {
        this.plugin.settings.protectHtml = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u4FDD\u5B58\u65F6\u81EA\u52A8\u4FEE\u590D").setDesc("\u6587\u4EF6\u88AB\u4FDD\u5B58\u540E\u81EA\u52A8\u4FEE\u590D\u5176\u4E2D\u7684\u5F15\u53F7(\u9700\u8981\u91CD\u8F7D\u63D2\u4EF6\u751F\u6548)").addToggle(
      (t) => t.setValue(this.plugin.settings.fixOnSave).onChange(async (value) => {
        this.plugin.settings.fixOnSave = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u64CD\u4F5C\u540E\u5F39\u51FA\u63D0\u793A").addToggle(
      (t) => t.setValue(this.plugin.settings.showNotice).onChange(async (value) => {
        this.plugin.settings.showNotice = value;
        await this.plugin.saveSettings();
      })
    );
  }
};

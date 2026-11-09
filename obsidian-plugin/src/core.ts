/**
 * quote_fixer 核心算法(TypeScript 版)
 * ====================================
 *
 * 目标:把 AI 输出中"直引号 / 双左引号 / 混用"的引号,规范成成对的弯引号。
 *
 * 与 Python 版(core.py)的差异/改进:
 *   1. 段落级配对:Python 版逐行处理,引号跨行会配错;这里按 Markdown 块
 *      (paragraph)聚合后再配对。
 *   2. 角色求解用带代价的最优搜索(DFS + 记忆化),能同时处理
 *      "双左 / 双右 / 弯直混用 / 嵌套" 四类 AI 错误,而不是靠固定正则修补。
 *   3. 保护 YAML frontmatter、数学公式 —— 这些区域的引号不能动
 *      (动一下 frontmatter 就会破坏 YAML 解析)。
 *   4. 英文缩写撇号(It's / don't)正确渲染为 ' 而不是 '。
 *
 * 该文件不依赖 Obsidian,可独立在 Node 中测试。
 */

export type CjkStyle = 'curly' | 'corner' | 'split' | 'straight';

export interface FixOptions {
  /**
   * 引号样式:
   *   - 'curly'   全角弯引号:中文“内容” 英文“content”
   *   - 'split'   中英分别:中文“内容” 英文"content"
   *   - 'straight' 半角直引号:全部"content"
   *   - 'corner'  CJK 角引号:中文「内容」 英文“content”
   */
  cjkStyle?: CjkStyle;
  /** 是否保护代码块 / 行内代码(默认 true) */
  protectCode?: boolean;
  /** 是否保护数学公式($$ 块 / $行内$)(默认 true) */
  protectMath?: boolean;
  /** 是否保护 YAML frontmatter(默认 true) */
  protectFrontmatter?: boolean;
  /** 是否保护 HTML(块 / 行内标签 / 注释)(默认 true) */
  protectHtml?: boolean;
}

// ---------------------------------------------------------------------------
// 引号字符表
// ---------------------------------------------------------------------------
type Kind = 'double' | 'single';
type Role = 'open' | 'close';

interface KnownQuote {
  kind: Kind;
  role: Role;
}

/** 已知引号(已自带开/闭 + 单/双信息) */
const KNOWN_QUOTES: Record<string, KnownQuote> = {
  '“': { kind: 'double', role: 'open' },   // "
  '”': { kind: 'double', role: 'close' },  // "
  '‘': { kind: 'single', role: 'open' },   // '
  '’': { kind: 'single', role: 'close' },  // '
  '「': { kind: 'double', role: 'open' },   // 「
  '」': { kind: 'double', role: 'close' },  // 」
  '『': { kind: 'single', role: 'open' },   // 『
  '』': { kind: 'single', role: 'close' },  // 』
  '«': { kind: 'double', role: 'open' },   // «
  '»': { kind: 'double', role: 'close' },  // »
  '„': { kind: 'double', role: 'open' },   // „
  '‚': { kind: 'single', role: 'open' },   // ‚
  '‛': { kind: 'single', role: 'close' },  // ‛
  '〝': { kind: 'double', role: 'open' },   // 〝
  '〞': { kind: 'double', role: 'close' },  // 〞
};

const STRAIGHT_DOUBLE = '"';
const STRAIGHT_SINGLE = "'";

// ---------------------------------------------------------------------------
// 占位符:保护行内代码 / 行内公式(全部落在 Unicode 私有区,不会与原文冲突)
// ---------------------------------------------------------------------------
const MASK_OPEN = '';
const MASK_CLOSE = '';
const MASK_DIGITS = '';

/** CJK 判定 */
export function isCjkChar(ch: string): boolean {
  if (!ch) return false;
  const cp = ch.codePointAt(0)!;
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||   // CJK 统一表意
    (cp >= 0x3400 && cp <= 0x4dbf) ||   // 扩展 A
    (cp >= 0x20000 && cp <= 0x2a6df) ||  // 扩展 B
    (cp >= 0x2a700 && cp <= 0x2b73f) ||  // 扩展 C
    (cp >= 0x2b740 && cp <= 0x2b81f) ||  // 扩展 D
    (cp >= 0x3040 && cp <= 0x30ff) ||   // 假名
    (cp >= 0xac00 && cp <= 0xd7af) ||   // 谚文
    (cp >= 0x3000 && cp <= 0x303f) ||   // CJK 标点
    (cp >= 0xff00 && cp <= 0xffef)      // 全角
  );
}

function isAsciiLetter(ch: string): boolean {
  return /[A-Za-z]/.test(ch);
}

function isAsciiAlnum(ch: string): boolean {
  return /[A-Za-z0-9]/.test(ch);
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

// ---------------------------------------------------------------------------
// 文本工具
// ---------------------------------------------------------------------------
function prevSignificant(text: string, idx: number): string | null {
  for (let j = idx - 1; j >= 0; j--) {
    if (!isSpace(text[j])) return text[j];
  }
  return null;
}

function nextSignificant(text: string, idx: number): string | null {
  for (let j = idx; j < text.length; j++) {
    if (!isSpace(text[j])) return text[j];
  }
  return null;
}

// ---------------------------------------------------------------------------
// 角色求解:带代价的最优搜索
// ---------------------------------------------------------------------------
interface Token {
  kind: Kind;
  /** 已知引号的原始角色;直引号为 null */
  known: Role | null;
  /** 是否是 CJK 角引号(「」『』) */
  corner: boolean;
  start: number;
  end: number;
}

const COST = {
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
  infeasible: 1e6,
};

type Assign = Role | 'delete' | 'apos';

/**
 * 对一个段落内的引号序列求解开/闭角色。
 *
 * 代价模型(越小越好):
 *   - 保持已知引号原有角色:0
 *   - 直引号符合上下文启发式:0
 *   - 违背已知角色:+40(仅在必要时才发生,用于修复双左/双右)
 *   - 同类引号嵌套:+25
 *   - 删除相邻重复引号:+20
 *   - 闭引号无对应开引号:+100
 *   - 段末未闭合:+12/个
 */
function solveRoles(tokens: Token[], text: string): Assign[] {
  const memo = new Map<string, { cost: number; roles: Assign[] }>();

  /** 栈顶的种类 */
  const topKind = (stack: string): Kind | null => {
    if (stack.length === 0) return null;
    const c = stack[stack.length - 1];
    return c === 'D' || c === 'd' ? 'double' : 'single';
  };

  /** 栈顶是否是"已知"(弯)引号 */
  const topIsKnown = (stack: string): boolean => {
    if (stack.length === 0) return false;
    const c = stack[stack.length - 1];
    return c === 'D' || c === 'S';
  };

  /** 栈中同类(同 kind)的未闭合开引号个数 */
  const pendingCount = (stack: string, kind: Kind): number => {
    const upper = kind === 'double' ? 'D' : 'S';
    const lower = kind === 'double' ? 'd' : 's';
    let n = 0;
    for (const c of stack) if (c === upper || c === lower) n++;
    return n;
  };

  /** i 之后还有多少个同类引号 */
  const remainingSameKind = (i: number, kind: Kind): number => {
    let n = 0;
    for (let j = i + 1; j < tokens.length; j++) if (tokens[j].kind === kind) n++;
    return n;
  };

  /** 是否是英文撇号场景:紧贴单词内部(It's / don't / dogs') */
  const isApostropheContext = (i: number): boolean => {
    const tok = tokens[i];
    if (tok.kind !== 'single') return false;
    if (!(tok.start > 0 && !isSpace(text[tok.start - 1]))) return false;
    const prev = prevSignificant(text, tok.start);
    const next = nextSignificant(text, tok.end);
    return (
      prev !== null && isAsciiLetter(prev) && next !== null && isAsciiLetter(next)
    );
  };

  /** 直引号在当前上下文中的首选角色 */
  const heuristic = (i: number, stack: string): Assign => {
    const tok = tokens[i];
    const tk = topKind(stack);
    if (tk === tok.kind) {
      // 栈顶是已知弯引号 → 直引号更可能是"内层引号"(弯外直内)
      // 栈顶是直引号 → 按奇偶配对,当前应闭合
      return topIsKnown(stack) ? 'open' : 'close';
    }

    const prev = prevSignificant(text, tok.start);
    const next = nextSignificant(text, tok.end);
    const attached = tok.start > 0 && !isSpace(text[tok.start - 1]);

    // 英文撇号:It's / don't / dogs' —— 单词内部,渲染为右单引号
    if (isApostropheContext(i)) {
      return 'apos';
    }
    // 贴着英文单词的闭引号:the word"
    if (attached && prev !== null && isAsciiAlnum(prev) && !(next !== null && isAsciiLetter(next))) {
      return 'close';
    }
    return 'open';
  };

  const candidates = (i: number, stack: string): { role: Assign; cost: number }[] => {
    const tok = tokens[i];
    const list: { role: Assign; cost: number }[] = [];
    if (tok.known) {
      if (tok.known === 'close' && isApostropheContext(i)) {
        // 已知的右单引号,但实际是英文撇号(It's)—— 保持为撇号
        list.push({ role: 'apos', cost: 0 });
        list.push({ role: 'close', cost: COST.straightFlip });
        list.push({ role: 'open', cost: COST.knownFlip });
      } else {
        list.push({ role: tok.known, cost: 0 });
        list.push({ role: tok.known === 'open' ? 'close' : 'open', cost: COST.knownFlip });
      }
    } else {
      const pref = heuristic(i, stack);
      list.push({ role: pref, cost: 0 });
      if (pref === 'apos') {
        list.push({ role: 'open', cost: COST.straightFlip });
        list.push({ role: 'close', cost: COST.straightFlip });
      } else {
        list.push({ role: pref === 'open' ? 'close' : 'open', cost: COST.straightFlip });
      }
    }
    // 删除候选:
    //   a) 相邻的同类引号(AI 典型的"双引号"重复)
    //   b) 同类开引号已经挂着(典型的"双左引号":“今天“很好”)
    // 是否真的删除由配对可行性剪枝决定 —— 只有删掉之后仍能配平才会被选中。
    const prev = i > 0 ? tokens[i - 1] : null;
    const adjacentDuplicate =
      !!prev && prev.kind === tok.kind && text.slice(prev.end, tok.start).trim() === '';
    const pendingSameKindOpen = pendingCount(stack, tok.kind) > 0;
    if (adjacentDuplicate || pendingSameKindOpen) {
      list.push({ role: 'delete', cost: COST.delete });
    }
    return list;
  };

  const dfs = (i: number, stack: string): { cost: number; roles: Assign[] } => {
    if (i === tokens.length) {
      return { cost: stack.length * COST.unclosedOpen, roles: [] };
    }
    const key = `${i}|${stack}`;
    const hit = memo.get(key);
    if (hit) return hit;

    const tok = tokens[i];
    const pending = pendingCount(stack, tok.kind);
    const remain = remainingSameKind(i, tok.kind);
    let bestResult = { cost: Number.POSITIVE_INFINITY, roles: [] as Assign[] };
    for (const cand of candidates(i, stack)) {
      let extra = cand.cost;
      let nextStack = stack;
      let feasible = true;
      if (cand.role === 'open') {
        // 同类嵌套只在"已知弯引号套已知弯引号"时视为错误(那是典型的双左引号);
        // 直引号嵌在弯引号里("弯外直内")是常见的 AI 写法,不算错误。
        if (topKind(stack) === tok.kind && tok.known !== null) extra += COST.sameKindNest;
        const ch =
          tok.kind === 'double' ? (tok.known ? 'D' : 'd') : tok.known ? 'S' : 's';
        nextStack = stack + ch;
        // 之后必须还有足够的同类引号来闭合这些开引号
        if (remain < pending + 1) feasible = false;
      } else if (cand.role === 'close') {
        if (topKind(stack) !== tok.kind) extra += COST.unmatchedClose;
        else nextStack = stack.slice(0, -1);
        if (pending < 1) feasible = false;
        if (remain < pending - 1) feasible = false;
      } else {
        // delete / apos:不影响栈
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

  return dfs(0, '').roles;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const known = KNOWN_QUOTES[ch];
    if (known) {
      tokens.push({
        kind: known.kind,
        known: known.role,
        corner: ch === '「' || ch === '」' || ch === '『' || ch === '』',
        start: i,
        end: i + 1,
      });
    } else if (ch === STRAIGHT_DOUBLE) {
      tokens.push({ kind: 'double', known: null, corner: false, start: i, end: i + 1 });
    } else if (ch === STRAIGHT_SINGLE) {
      tokens.push({ kind: 'single', known: null, corner: false, start: i, end: i + 1 });
    }
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// 行内代码 / 行内公式遮罩
// ---------------------------------------------------------------------------
const INLINE_CODE_RE = /(`+)([^`\n]*?)\1/g;
const INLINE_MATH_RE = /\$[^$\n]+\$/g;
/** 行内 HTML 标签:<tag attr="value"> */
const INLINE_HTML_RE = /<\/?[A-Za-z][^<>\n]*>/g;
/** Markdown 链接 / 图片的目标部分:[text](url "title") —— 标题里的引号是语法,不能动 */
const LINK_DEST_RE = /(\[[^\]\n]*\])\(([^)\n]*)\)/g;

function encodeMask(index: number): string {
  let digits = '';
  for (const d of String(index)) digits += MASK_DIGITS[Number(d)];
  return MASK_OPEN + digits + MASK_CLOSE;
}

const MASK_RE = new RegExp(`${MASK_OPEN}([${MASK_DIGITS}]*)${MASK_CLOSE}`, 'g');

function decodeMask(seq: string): number {
  let s = '';
  for (const ch of seq) s += String(MASK_DIGITS.indexOf(ch));
  return Number(s);
}

/** 还原一段文本里被遮罩的行内代码 / 公式 */
function restoreMask(text: string, map: string[]): string {
  if (!map.length) return text;
  return text.replace(MASK_RE, (m, seq: string) => {
    const n = decodeMask(seq);
    return n < map.length ? map[n] : m;
  });
}

// ---------------------------------------------------------------------------
// 行分类 / 块聚合
// ---------------------------------------------------------------------------
interface ContentLine {
  prefix: string;
  body: string;
}

/** 去掉缩进 / 块引用 / 列表标记,返回 { prefix, body } */
function splitPrefix(raw: string): ContentLine {
  let rest = raw;
  let prefix = '';

  const indentMatch = /^[ \t]*/.exec(rest)!;
  prefix += indentMatch[0];
  rest = rest.slice(indentMatch[0].length);

  // 引用块标记(可多层)
  for (;;) {
    const m = /^(>[ \t]?)/.exec(rest);
    if (!m) break;
    prefix += m[1];
    rest = rest.slice(m[1].length);
    const m2 = /^[ \t]*/.exec(rest)!;
    prefix += m2[0];
    rest = rest.slice(m2[0].length);
  }

  // 列表标记
  const listMatch = /^([-*+]|\d{1,9}[.)])([ \t]+)/.exec(rest);
  if (listMatch) {
    prefix += listMatch[0];
    rest = rest.slice(listMatch[0].length);
  }

  return { prefix, body: rest };
}

/** 该行是否开启一个新的 Markdown 块 */
function startsNewBlock(body: string): boolean {
  const t = body.trim();
  if (t === '') return true;
  if (/^#{1,6}(\s|$)/.test(t)) return true;            // 标题
  if (/^([-*+]|\d{1,9}[.)])\s+/.test(t)) return true;   // 列表
  if (/^\|/.test(t)) return true;                      // 表格
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return true;    // 分隔线
  return false;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
export function fixText(text: string, options: FixOptions = {}): string {
  const cjkStyle: CjkStyle = options.cjkStyle ?? 'curly';
  const protectCode = options.protectCode ?? true;
  const protectMath = options.protectMath ?? true;
  const protectFrontmatter = options.protectFrontmatter ?? true;
  const protectHtml = options.protectHtml ?? true;

  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);

  const out: string[] = new Array(lines.length).fill('');
  const prefixes: string[] = new Array(lines.length).fill('');
  const bodies: string[] = new Array(lines.length).fill('');
  const maps: string[][] = new Array(lines.length).fill([]);

  let inFrontmatter = false;
  let fence: string | null = null; // 当前代码围栏标记
  let inMath = false;
  let inHtmlComment = false;
  let inHtmlBlock = false;

  let block: number[] = [];

  const flushBlock = () => {
    if (!block.length) return;
    const joined = block.map((i) => bodies[i]).join('\n');
    const fixed = fixBlock(joined, cjkStyle).split('\n');
    block.forEach((lineIdx, k) => {
      out[lineIdx] = prefixes[lineIdx] + restoreMask(fixed[k] ?? '', maps[lineIdx]);
    });
    block = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    // ---- YAML frontmatter ----
    if (protectFrontmatter && i === 0 && trimmed === '---') {
      inFrontmatter = true;
      out[i] = raw;
      continue;
    }
    if (inFrontmatter) {
      out[i] = raw;
      if (trimmed === '---' || trimmed === '...') inFrontmatter = false;
      continue;
    }

    // ---- 代码围栏 ----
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

    // ---- 数学块 ----
    if (inMath) {
      out[i] = raw;
      if (trimmed === '$$') inMath = false;
      continue;
    }
    if (protectMath && trimmed === '$$') {
      inMath = true;
      out[i] = raw;
      continue;
    }

    // ---- HTML 注释 ----
    if (protectHtml) {
      if (inHtmlComment) {
        out[i] = raw;
        if (trimmed.includes('-->')) inHtmlComment = false;
        continue;
      }
      if (trimmed.startsWith('<!--')) {
        inHtmlComment = !trimmed.includes('-->');
        out[i] = raw;
        continue;
      }
      // ---- HTML 块(CommonMark: 以 <标签名 开头,到空行结束) ----
      if (inHtmlBlock) {
        out[i] = raw;
        if (trimmed === '') inHtmlBlock = false;
        continue;
      }
      if (/^<[A-Za-z]/.test(trimmed)) {
        inHtmlBlock = true;
        out[i] = raw;
        continue;
      }
    }

    // ---- 缩进代码块(列表项的续行不算) ----
    if (protectCode && /^(?: {4}|\t)/.test(raw)) {
      const { body } = splitPrefix(raw);
      const isListContinuation = /^(?:[-*+]|\d{1,9}[.)])\s+/.test(body.trim());
      if (!isListContinuation) {
        out[i] = raw;
        continue;
      }
    }

    // ---- 内容行 ----
    const map: string[] = [];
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
      masked = masked.replace(LINK_DEST_RE, (_m, head: string, dest: string) => {
        map.push(dest);
        return head + '(' + encodeMask(map.length - 1) + ')';
      });
    }

    const split = splitPrefix(masked);
    prefixes[i] = split.prefix;
    bodies[i] = split.body;
    maps[i] = map;

    if (split.body.trim() === '') {
      // 空白行:原样保留(注意不能丢掉行内的空格)
      out[i] = raw
      flushBlock();
      continue;
    }

    const isQuoteLine = split.prefix.includes('>');
    const prevIsQuote =
      block.length > 0 && prefixes[block[block.length - 1]].includes('>');
    if (block.length > 0 && !(isQuoteLine && prevIsQuote) && startsNewBlock(split.body)) {
      flushBlock();
    }
    block.push(i);
  }
  flushBlock();

  return out.join(eol);
}

/**
 * 修复一个 Markdown 块(段落):引号角色求解 + 渲染。
 */
function fixBlock(body: string, cjkStyle: CjkStyle): string {
  const tokens = tokenize(body);
  if (!tokens.length) return body;
  const roles = solveRoles(tokens, body);

  let out = '';
  let cursor = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const role = roles[i];
    out += body.slice(cursor, tok.start);
    cursor = tok.end;
    if (role === 'delete') continue;
    if (role === 'apos') {
      // 英文撇号:It’s / it's
      out += cjkStyle === 'curly' || cjkStyle === 'corner' ? '’' : "'";
      continue;
    }
    // 角引号(「」『』)在 curly 模式下保持原样:那是用户主动选的写法
    if (tok.corner && cjkStyle === 'curly') {
      out += body[tok.start];
      continue;
    }
    out += renderQuote(role as Role, tok.kind, body, tok.start, cjkStyle);
  }
  out += body.slice(cursor);
  return out;
}

/**
 * 根据上下文(CJK / ASCII)与样式渲染引号。
 */
function renderQuote(
  role: Role,
  kind: Kind,
  blockText: string,
  pos: number,
  cjkStyle: CjkStyle,
): string {
  const cjk = detectCjkContext(blockText, pos);
  const isOpen = role === 'open';

  // 角引号:只在中文语境使用,英文语境仍用全角弯引号
  if (cjkStyle === 'corner') {
    if (cjk) {
      if (kind === 'double') return isOpen ? '「' : '」';
      return isOpen ? '『' : '』';
    }
    if (kind === 'double') return isOpen ? '“' : '”';
    return isOpen ? '‘' : '’';
  }

  // 中英分别:中文用全角弯引号,英文用半角直引号
  if (cjkStyle === 'split') {
    if (cjk) {
      if (kind === 'double') return isOpen ? '“' : '”';
      return isOpen ? '‘' : '’';
    }
    if (kind === 'double') return isOpen ? '"' : '"';
    return isOpen ? "'" : "'";
  }

  // 半角直引号:一律用 " 和 '
  if (cjkStyle === 'straight') {
    if (kind === 'double') return '"';
    return "'";
  }

  // 默认:全角弯引号
  if (kind === 'double') return isOpen ? '“' : '”';
  return isOpen ? '‘' : '’';
}

/** 引号所在位置是否是 CJK 语境 */
function detectCjkContext(text: string, pos: number): boolean {
  const left = prevSignificant(text, pos);
  if (left && isCjkChar(left)) return true;
  // 注意:从引号之后开始找,跳过引号自身
  const right = nextSignificant(text, pos + 1);
  if (right && isCjkChar(right)) return true;
  return false;
}

import { fixText } from '../src/core.ts';
import type { FixOptions } from '../src/core.ts';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Case {
  name: string;
  input: string;
  options?: { cjk_style?: 'curly' | 'corner' | 'split' | 'straight' };
}

/** fixture 里用语言中立的 snake_case,调用时再转成各语言的关键字 */
function toTsOptions(o: Case['options']): FixOptions {
  return o?.cjk_style ? { cjkStyle: o.cjk_style } : {};
}

const cases: Case[] = [
  // ---- 基础:直引号 → 弯引号 ----
  { name: '中文直双引号', input: '他说: "今天天气真好"。' },
  { name: '英文直双引号', input: 'He said: "hello world".' },
  { name: '中文直双引号无空格', input: '他说"今天天气真好"。' },
  { name: '引号内含标点', input: '"你好,世界!"他说。' },
  { name: '英文引号内含标点', input: '"Hello, World!" he said.' },
  { name: '空引号', input: '他说""。' },
  { name: '整段都是直引号', input: '"今天"他说"很好"' },
  { name: '三个引用', input: '"a" and "b" and "c"' },

  // ---- AI 典型错误 ----
  { name: '双左引号(相邻)', input: '他说““今天天气真好”' },
  { name: '双左引号(不相邻)', input: '他说“今天“很好”' },
  { name: '双右引号', input: '”今天很好”' },
  { name: '弯直混用(外弯内直)', input: '他说“"你好"”。' },
  { name: '弯直混用(外直内弯)', input: '"他说:“你好”"' },
  { name: '未闭合引号(开头)', input: '"未闭合的句子' },
  { name: '未闭合引号(结尾)', input: '未闭合的句子"' },
  { name: '单引号未闭合', input: "It's a test" },

  // ---- 嵌套 ----
  { name: '英文嵌套单引号', input: '"nested \'quotes\'" example' },
  { name: '中文嵌套单引号', input: '他说"这是\'重点\'内容"' },
  { name: '嵌套弯引号', input: '“他说:“你好””' },

  // ---- 英文撇号 ----
  { name: '英文缩写撇号', input: "It's a 'test' for quotes." },
  { name: '复数所有格', input: "the dogs' owners said \"hi\"" },
  { name: '缩写撇号加引用', input: 'He said "don\'t worry" today.' },

  // ---- 已经是规范引号:必须保持不变 ----
  { name: '保持弯引号', input: '他说“你好”。' },
  { name: '保持英文弯引号', input: 'He said “hello”.' },
  { name: '保持单引号', input: '‘test’' },
  { name: '保持角引号', input: '他说「你好」。' },

  // ---- Markdown 结构保护 ----
  {
    name: '保护代码块',
    input: '描述: "你好"\n\n```python\nprint("hi")\nname = \'alice\'\n```\n\n又说 "再见"。',
  },
  { name: '保护行内代码', input: '试试 `print("x")` 还有 "正确" 的引号。' },
  {
    name: '保护 YAML frontmatter',
    input: '---\ntype: daily\ntitle: "我的日记"\ntags:\n  - "日常"\n---\n\n正文有 "直引号"。',
  },
  { name: '保护数学块', input: '公式:\n\n$$\nE = mc^2 "x"\n$$\n\n正文 "引号"。' },
  { name: '保护行内数学', input: '公式 $a = "b"$ 结束,还有 "引号"。' },
  { name: '保护 HTML 块', input: '<html lang="zh-CN">\n内容 "引号"\n</html>' },
  { name: '保护行内 HTML 标签', input: '正文 <span class="a">文字</span> 还有 "引号"。' },
  { name: '保护 HTML 注释', input: '<!-- 注释 "x" -->\n正文 "y"。' },
  { name: '保护链接标题', input: '[链接](https://a.b/c "标题")' },
  { name: '链接文字里的引号要修', input: '见 [说明"文档"](https://a.b/c) 结束' },

  // ---- 段落 / 结构 ----
  { name: '跨行引号(段落级配对)', input: '"第一行\n第二行"' },
  { name: '列表项', input: '- "项目一"\n- "项目二"' },
  { name: '引用块', input: '> "引用内容"' },
  { name: '表格', input: '| 列 | "值" |\n| --- | --- |' },
  { name: '多个段落', input: '第一段 "a" 和 "b"。\n\n第二段 "c"。' },
  { name: '只含空格的空行', input: '第一段 "a"。\n \n第二段 "b"。' },
  { name: '空行前后缩进', input: '段落 "x"\n   \n下一段 "y"\n' },

  // ---- 角引号风格 ----
  { name: '角引号-中文', input: '他说: "今天天气真好"。', options: { cjk_style: 'corner' } },
  { name: '角引号-英文语境保持弯引号', input: 'He said: "hello".', options: { cjk_style: 'corner' } },
  { name: '角引号-嵌套', input: '"他说「你好」"', options: { cjk_style: 'corner' } },

  // ---- 中英分别 ----
  { name: '中英分别-中文', input: '他说: "今天天气真好"。', options: { cjk_style: 'split' } },
  { name: '中英分别-英文', input: 'He said: "hello".', options: { cjk_style: 'split' } },
  { name: '中英分别-中英混排', input: '他说"你好"，然后 he said "hi".', options: { cjk_style: 'split' } },

  // ---- 半角直引号 ----
  { name: '半角直引号-中文', input: '他说: "今天天气真好"。', options: { cjk_style: 'straight' } },
  { name: '半角直引号-英文', input: 'He said: "hello".', options: { cjk_style: 'straight' } },
  { name: '半角直引号-撇号', input: "It's a 'test'.", options: { cjk_style: 'straight' } },

  // ---- 真实场景 ----
  {
    name: '日报长段落',
    input:
      ' 配套的"历史知识小卡片"公共事件已经形成一个小型的知识库体系，目前收录雷锋、解放日报、牛奶站、上山下乡、纺织厂、工分等条目。数据层方面，9位 npc 的好感度与 "智识" 等属性变量，配合若干剧情开关构成 38 个状态位，为剧本增添了“千人千面”的更多可能性。',
  },
];

const out = {
  $comment:
    'quote_fixer 跨语言共享用例集:TypeScript 与 Python 两套实现都必须跑出同样的结果。' +
    '修改算法时请同步更新本文件(由 obsidian-plugin/scripts/gen-fixtures.ts 生成)。',
  cases: cases.map((c) => ({
    name: c.name,
    input: c.input,
    options: c.options ?? {},
    expected: fixText(c.input, toTsOptions(c.options)),
  })),
};

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '../../tests/fixtures/quotes.json');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(out, null, 2) + '\n', 'utf-8');
console.error(`已生成 ${target}(${out.cases.length} 个用例)`);
console.log(JSON.stringify(out, null, 2));

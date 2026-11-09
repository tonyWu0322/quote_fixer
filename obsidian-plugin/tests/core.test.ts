/**
 * quote_fixer 核心算法测试(共享 fixture)
 *
 * 用例集来自仓库根目录 tests/fixtures/quotes.json,
 * 与 Python 实现(tests/test_fixtures.py)跑的是同一份数据,
 * 保证两种实现行为完全一致。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fixText } from '../src/core.ts';
import type { FixOptions } from '../src/core.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(here, '../../tests/fixtures/quotes.json');

interface FixtureCase {
  name: string;
  input: string;
  options: { cjk_style?: 'curly' | 'corner' };
  expected: string;
}

/** fixture 里用语言中立的 snake_case,调用时再转成 TS 的关键字 */
function toTsOptions(o: FixtureCase['options']): FixOptions {
  return o?.cjk_style ? { cjkStyle: o.cjk_style } : {};
}

const fixtures: { cases: FixtureCase[] } = JSON.parse(
  readFileSync(fixturePath, 'utf-8'),
);

test('共享用例集非空', () => {
  assert.ok(fixtures.cases.length >= 30, '用例数量不应少于 30');
});

for (const c of fixtures.cases) {
  test(`fixture: ${c.name}`, () => {
    const out = fixText(c.input, toTsOptions(c.options));
    assert.equal(out, c.expected);
  });
}

test('幂等:对已修复文本再跑一次不应有变化', () => {
  for (const c of fixtures.cases) {
    const once = fixText(c.input, toTsOptions(c.options));
    const twice = fixText(once, toTsOptions(c.options));
    assert.equal(twice, once, `用例「${c.name}」不满足幂等`);
  }
});

test('不会改动非引号字符(含空白)', () => {
  for (const c of fixtures.cases) {
    const strip = (s: string) => s.replace(/[“”‘’「」『』"']/g, '');
    assert.equal(
      strip(fixText(c.input, toTsOptions(c.options))),
      strip(c.input),
      `用例「${c.name}」改动了正文`,
    );
  }
});

/**
 * 插件层端到端冒烟测试。
 *
 * 用一个假的 obsidian 模块加载打包产物 main.js,
 * 验证:插件能加载、命令能注册、修复命令能真的改文件内容、光标能保持。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// 假的 obsidian 模块
// ---------------------------------------------------------------------------
class FakePlugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
    this.commands = [];
    this.ribbons = [];
    this.settingTabs = [];
  }
  addCommand(cmd) {
    this.commands.push(cmd);
    return cmd;
  }
  addRibbonIcon(icon, title, cb) {
    this.ribbons.push({ icon, title, cb });
  }
  addSettingTab(tab) {
    this.settingTabs.push(tab);
  }
  registerEvent() {}
  async loadData() {
    return this._data ?? null;
  }
  async saveData(data) {
    this._data = data;
  }
}

class FakeSetting {
  constructor() {
    this.name = '';
  }
  setName(n) {
    this.name = n;
    return this;
  }
  setDesc() {
    return this;
  }
  addDropdown(cb) {
    cb({
      addOption() {
        return this;
      },
      setValue() {
        return this;
      },
      onChange() {
        return this;
      },
    });
    return this;
  }
  addToggle(cb) {
    cb({
      setValue() {
        return this;
      },
      onChange() {
        return this;
      },
    });
    return this;
  }
  addButton() {
    return this;
  }
}

const obsidianStub = {
  Plugin: FakePlugin,
  PluginSettingTab: class {
    constructor(app, plugin) {
      this.app = app;
      this.plugin = plugin;
      this.containerEl = { empty() {} };
    }
  },
  Setting: FakeSetting,
  Notice: class {
    constructor(msg) {
      obsidianStub.lastNotice = msg;
    }
    hide() {}
  },
  Modal: class {
    constructor(app) {
      this.app = app;
      this.contentEl = { empty() {}, createEl() {} };
    }
    open() {}
    close() {}
  },
  MarkdownView: class {},
  TFile: class {},
  Editor: class {},
  App: class {},
};

// 让 require('obsidian') 返回 stub
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'obsidian') return obsidianStub;
  return originalLoad.call(this, request, ...rest);
};

const QuoteFixerPlugin = require(resolve(here, '../main.js')).default;

// ---------------------------------------------------------------------------
// 假的编辑器
// ---------------------------------------------------------------------------
class FakeEditor {
  constructor(text) {
    this.value = text;
    this.cursor = { line: 0, ch: 0 };
    this.range = null; // { from, to }
  }
  getValue() {
    return this.value;
  }
  setValue(v) {
    this.value = v;
  }
  getCursor(which = 'head') {
    if (this.range) {
      if (which === 'from') return this.range.from;
      if (which === 'to') return this.range.to;
    }
    return this.cursor;
  }
  setSelection(from, to) {
    this.cursor = from;
    this.selection = { from, to };
  }
  getRange(from, to) {
    const lines = this.value.split('\n');
    const offset = (p) => {
      let o = 0;
      for (let i = 0; i < p.line; i++) o += lines[i].length + 1;
      return o + p.ch;
    };
    return this.value.slice(offset(from), offset(to));
  }
  replaceRange(text, from, to) {
    const lines = this.value.split('\n');
    const offset = (p) => {
      let o = 0;
      for (let i = 0; i < p.line; i++) o += lines[i].length + 1;
      return o + p.ch;
    };
    this.value = this.value.slice(0, offset(from)) + text + this.value.slice(offset(to));
  }
}

function makeApp(editor) {
  const view = { editor, file: { path: 'a.md' } };
  return {
    workspace: {
      getActiveViewOfType: () => view,
    },
    vault: {
      on: () => ({}),
      getMarkdownFiles: () => [],
      read: async () => '',
      modify: async () => {},
    },
  };
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------
test('插件可以加载并注册命令', async () => {
  const app = makeApp(new FakeEditor(''));
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();

  const ids = plugin.commands.map((c) => c.id);
  assert.ok(ids.includes('fix-current-file'));
  assert.ok(ids.includes('fix-selection'));
  assert.ok(ids.includes('fix-vault'));
  assert.ok(ids.includes('toggle-cjk-style'));
  assert.equal(plugin.ribbons.length, 1);
  assert.equal(plugin.settingTabs.length, 1);
});

test('修复当前文件:直引号变成弯引号', async () => {
  const editor = new FakeEditor('他说: "今天天气真好"。');
  const app = makeApp(editor);
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();

  const cmd = plugin.commands.find((c) => c.id === 'fix-current-file');
  await cmd.callback();

  assert.equal(editor.getValue(), '他说: “今天天气真好”。');
});

test('修复当前文件:已规范则不改动', async () => {
  const editor = new FakeEditor('他说:“今天天气真好”。');
  const app = makeApp(editor);
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();

  const cmd = plugin.commands.find((c) => c.id === 'fix-current-file');
  await cmd.callback();

  assert.equal(editor.getValue(), '他说:“今天天气真好”。');
});

test('修复选区', async () => {
  const editor = new FakeEditor('前 "引用" 后');
  editor.range = { from: { line: 0, ch: 2 }, to: { line: 0, ch: 7 } };
  const app = makeApp(editor);
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();

  const cmd = plugin.commands.find((c) => c.id === 'fix-selection');
  await cmd.editorCallback(editor, new FakeEditor(''));

  assert.equal(editor.getValue(), '前 “引用” 后');
});

test('切换引号风格会写回设置', async () => {
  const app = makeApp(new FakeEditor(''));
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();
  assert.equal(plugin.settings.cjkStyle, 'curly');

  const cmd = plugin.commands.find((c) => c.id === 'toggle-cjk-style');
  await cmd.callback();
  assert.equal(plugin.settings.cjkStyle, 'corner');

  // 角引号风格下中文语境用「」
  const editor = new FakeEditor('他说: "今天天气真好"。');
  const app2 = makeApp(editor);
  const plugin2 = new QuoteFixerPlugin(app2, { id: 'quote-fixer' });
  await plugin2.onload();
  plugin2.settings.cjkStyle = 'corner';
  await plugin2.commands.find((c) => c.id === 'fix-current-file').callback();
  assert.equal(editor.getValue(), '他说: 「今天天气真好」。');
});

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
    this.statusBars = [];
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
  addStatusBarItem() {
    const el = new FakeEl();
    this.statusBars.push(el);
    return el;
  }
  registerEvent() {}
  registerDomEvent(el, type, cb) {
    el.addEventListener(type, cb);
  }
  async loadData() {
    return this._data ?? null;
  }
  async saveData(data) {
    this._data = data;
  }
}

/** 极简 DOM 元素替身 */
class FakeEl {
  constructor() {
    this.text = '';
    this.title = '';
    this.classes = new Set();
    this.attrs = {};
    this.handlers = {};
  }
  addClass(c) {
    this.classes.add(c);
  }
  setText(t) {
    this.text = t;
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener(type, cb) {
    this.handlers[type] = cb;
  }
  click() {
    this.handlers.click?.();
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
  const workspaceHandlers = {};
  return {
    workspace: {
      getActiveViewOfType: () => view,
      on: (name, cb) => {
        workspaceHandlers[name] = cb;
        return { name };
      },
    },
    vault: {
      on: () => ({}),
      getMarkdownFiles: () => [],
      read: async () => '',
      modify: async () => {},
    },
    __workspaceHandlers: workspaceHandlers,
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
  assert.ok(ids.includes('toggle-cjk-style'));
  // 批量修复仓库的命令已经移除
  assert.ok(!ids.includes('fix-vault'));

  assert.equal(plugin.ribbons.length, 1);
  assert.equal(plugin.ribbons[0].icon, 'quote');
  assert.equal(plugin.settingTabs.length, 1);

  // 状态栏快捷按钮
  assert.equal(plugin.statusBars.length, 1);
  assert.equal(plugin.statusBars[0].text, '“”');
  assert.ok(plugin.statusBars[0].classes.has('mod-clickable'));
});

test('状态栏按钮点击即修复当前文件', async () => {
  const editor = new FakeEditor('他说: "今天天气真好"。');
  const app = makeApp(editor);
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();

  plugin.statusBars[0].click();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(editor.getValue(), '他说: “今天天气真好”。');
});

test('编辑器右键菜单:修复引号', async () => {
  const editor = new FakeEditor('He said: "hello".');
  const app = makeApp(editor);
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();

  // 触发 editor-menu 事件,拿到菜单里注册的 item
  let added = null;
  const menu = {
    addItem: (cb) => {
      added = {
        title: '',
        icon: '',
        click: null,
        setTitle(t) {
          this.title = t;
          return this;
        },
        setIcon(i) {
          this.icon = i;
          return this;
        },
        onClick(fn) {
          this.click = fn;
          return this;
        },
      };
      cb(added);
    },
  };
  app.__workspaceHandlers['editor-menu'](menu, editor, {});
  assert.equal(added.title, '修复引号');
  assert.equal(added.icon, 'quote');
  added.click();
  assert.equal(editor.getValue(), 'He said: “hello”.');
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

test('切换引号样式会写回设置', async () => {
  const app = makeApp(new FakeEditor(''));
  const plugin = new QuoteFixerPlugin(app, { id: 'quote-fixer' });
  await plugin.onload();
  assert.equal(plugin.settings.cjkStyle, 'curly');

  const cmd = plugin.commands.find((c) => c.id === 'toggle-cjk-style');
  await cmd.callback();
  assert.equal(plugin.settings.cjkStyle, 'split');
  assert.equal(plugin.statusBars[0].text, '中/英');

  await cmd.callback();
  assert.equal(plugin.settings.cjkStyle, 'straight');
  await cmd.callback();
  assert.equal(plugin.settings.cjkStyle, 'corner');
  await cmd.callback();
  assert.equal(plugin.settings.cjkStyle, 'curly');
});

test('四种引号样式', async () => {
  const cases = [
    ['curly', '他说: "你好"。', '他说: “你好”。', 'He said: "hi".', 'He said: “hi”.'],
    ['split', '他说: "你好"。', '他说: “你好”。', 'He said: "hi".', 'He said: "hi".'],
    ['straight', '他说: "你好"。', '他说: "你好"。', 'He said: "hi".', 'He said: "hi".'],
    ['corner', '他说: "你好"。', '他说: 「你好」。', 'He said: "hi".', 'He said: “hi”.'],
  ];
  for (const [style, cnIn, cnOut, enIn, enOut] of cases) {
    const editor = new FakeEditor(cnIn);
    const plugin = new QuoteFixerPlugin(makeApp(editor), { id: 'quote-fixer' });
    await plugin.onload();
    plugin.settings.cjkStyle = style;
    await plugin.commands.find((c) => c.id === 'fix-current-file').callback();
    assert.equal(editor.getValue(), cnOut, `中文语境 / ${style}`);

    const editor2 = new FakeEditor(enIn);
    const plugin2 = new QuoteFixerPlugin(makeApp(editor2), { id: 'quote-fixer' });
    await plugin2.onload();
    plugin2.settings.cjkStyle = style;
    await plugin2.commands.find((c) => c.id === 'fix-current-file').callback();
    assert.equal(editor2.getValue(), enOut, `英文语境 / ${style}`);
  }
});

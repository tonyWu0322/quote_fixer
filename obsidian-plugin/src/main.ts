import {
  App,
  Editor,
  MarkdownView,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  Modal,
} from 'obsidian';

import { fixText, CjkStyle, FixOptions } from './core';

export interface QuoteFixerSettings {
  /** 中文引号风格 */
  cjkStyle: CjkStyle;
  /** 保护代码块 / 行内代码 */
  protectCode: boolean;
  /** 保护数学公式 */
  protectMath: boolean;
  /** 保护 YAML frontmatter */
  protectFrontmatter: boolean;
  /** 保护 HTML 与链接标题 */
  protectHtml: boolean;
  /** 保存时自动修复 */
  fixOnSave: boolean;
  /** 操作后弹出提示 */
  showNotice: boolean;
  /** 批量修复时是否包含附件目录之外的所有 markdown */
  vaultScope: 'all' | 'modified';
}

const DEFAULT_SETTINGS: QuoteFixerSettings = {
  cjkStyle: 'curly',
  protectCode: true,
  protectMath: true,
  protectFrontmatter: true,
  protectHtml: true,
  fixOnSave: false,
  showNotice: true,
  vaultScope: 'all',
};

export default class QuoteFixerPlugin extends Plugin {
  settings: QuoteFixerSettings = { ...DEFAULT_SETTINGS };
  /** 防止"保存时自动修复"触发写入死循环 */
  private savingGuard = false;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.addRibbonIcon('quote', 'Quote Fixer:修复当前文件引号', async () => {
      await this.fixActiveFile();
    });

    this.addCommand({
      id: 'fix-current-file',
      name: '修复当前文件的引号',
      callback: async () => {
        await this.fixActiveFile();
      },
    });

    this.addCommand({
      id: 'fix-selection',
      name: '修复选中文字的引号',
      editorCallback: async (editor: Editor) => {
        this.fixSelection(editor);
      },
    });

    this.addCommand({
      id: 'toggle-cjk-style',
      name: '切换中文引号风格(弯引号 / 角引号)',
      callback: async () => {
        this.settings.cjkStyle = this.settings.cjkStyle === 'curly' ? 'corner' : 'curly';
        await this.saveSettings();
        new Notice(`中文引号风格:${this.settings.cjkStyle === 'curly' ? '“ ”' : '「 」'}`);
      },
    });

    this.addCommand({
      id: 'fix-vault',
      name: '批量修复整个仓库的引号',
      callback: async () => {
        new ConfirmVaultModal(this.app, async () => {
          await this.fixVault();
        }).open();
      },
    });

    this.addSettingTab(new QuoteFixerSettingTab(this.app, this));

    if (this.settings.fixOnSave) {
      this.registerEvent(
        this.app.vault.on('modify', async (file) => {
          if (this.savingGuard) return;
          if (!(file instanceof TFile) || file.extension !== 'md') return;
          const content = await this.app.vault.read(file);
          const fixed = fixText(content, this.fixOptions());
          if (fixed === content) return;
          this.savingGuard = true;
          try {
            await this.app.vault.modify(file, fixed);
          } finally {
            this.savingGuard = false;
          }
        }),
      );
    }
  }

  onunload(): void {}

  // ------------------------------------------------------------------
  // 设置
  // ------------------------------------------------------------------
  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private fixOptions(): FixOptions {
    return {
      cjkStyle: this.settings.cjkStyle,
      protectCode: this.settings.protectCode,
      protectMath: this.settings.protectMath,
      protectFrontmatter: this.settings.protectFrontmatter,
      protectHtml: this.settings.protectHtml,
    };
  }

  // ------------------------------------------------------------------
  // 修复当前文件
  // ------------------------------------------------------------------
  async fixActiveFile(): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) {
      new Notice('没有活动的 Markdown 文件');
      return;
    }
    const editor = view.editor;
    const content = editor.getValue();
    const fixed = fixText(content, this.fixOptions());
    if (fixed === content) {
      if (this.settings.showNotice) new Notice('无需修改:引号已经规范');
      return;
    }
    this.applyToEditor(editor, content, fixed);
    if (this.settings.showNotice) new Notice('已修复当前文件的引号');
  }

  /** 修复选中的文字 */
  private fixSelection(editor: Editor): void {
    const from = editor.getCursor('from');
    const to = editor.getCursor('to');
    if (from.line === to.line && from.ch === to.ch) {
      new Notice('请先选中要修复的文字');
      return;
    }
    const content = editor.getValue();
    const selected = editor.getRange(from, to);
    const fixed = fixText(selected, this.fixOptions());
    if (fixed === selected) {
      if (this.settings.showNotice) new Notice('选区无需修改');
      return;
    }
    editor.replaceRange(fixed, from, to);
    if (this.settings.showNotice) new Notice('已修复选区的引号');
  }

  /**
   * 用新内容替换编辑器内容,并把光标 / 选区还原到等价位置。
   */
  private applyToEditor(editor: Editor, oldText: string, newText: string): void {
    const from = editor.getCursor('from');
    const to = editor.getCursor('to');
    const oldFrom = offsetOf(editor, from);
    const oldTo = offsetOf(editor, to);
    const newFrom = mapOffset(oldText, newText, oldFrom);
    const newTo = mapOffset(oldText, newText, oldTo);

    editor.setValue(newText);
    editor.setSelection(posOf(newText, newFrom), posOf(newText, newTo));
  }

  // ------------------------------------------------------------------
  // 批量修复
  // ------------------------------------------------------------------
  async fixVault(): Promise<void> {
    const files = this.app.vault.getMarkdownFiles();
    const notice = new Notice('正在修复整个仓库…', 0);
    let changed = 0;
    try {
      for (const file of files) {
        const content = await this.app.vault.read(file);
        const fixed = fixText(content, this.fixOptions());
        if (fixed !== content) {
          await this.app.vault.modify(file, fixed);
          changed++;
        }
      }
    } finally {
      notice.hide();
    }
    new Notice(`批量修复完成:${changed} / ${files.length} 个文件有改动`);
  }
}

// ---------------------------------------------------------------------------
// 光标位置换算
// ---------------------------------------------------------------------------
function offsetOf(editor: Editor, pos: { line: number; ch: number }): number {
  const lines = editor.getValue().split('\n');
  let offset = 0;
  for (let i = 0; i < pos.line && i < lines.length; i++) offset += lines[i].length + 1;
  return offset + pos.ch;
}

/** 偏移量 → { line, ch } */
function posOf(text: string, offset: number): { line: number; ch: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  const lines = text.slice(0, clamped).split('\n');
  return { line: lines.length - 1, ch: lines[lines.length - 1].length };
}

/**
 * oldText → newText 后,原 offset 处对应的新偏移。
 * 变化通常只涉及引号字符(1:1)或少量删除,这里用公共前后缀做映射。
 */
function mapOffset(oldText: string, newText: string, offset: number): number {
  let p = 0;
  const limit = Math.min(oldText.length, newText.length);
  while (p < limit && oldText[p] === newText[p]) p++;
  if (offset <= p) return offset;

  // 公共后缀
  let s = 0;
  while (
    s < limit - p &&
    oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]
  ) {
    s++;
  }
  const oldChangedEnd = oldText.length - s;
  if (offset >= oldChangedEnd) return offset + (newText.length - oldText.length);
  // 光标落在被改动的区域内:贴到改动起点
  return p;
}

// ---------------------------------------------------------------------------
// 设置面板
// ---------------------------------------------------------------------------
class QuoteFixerSettingTab extends PluginSettingTab {
  plugin: QuoteFixerPlugin;

  constructor(app: App, plugin: QuoteFixerPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('中文引号风格')
      .setDesc('curly = “ ” ‘ ’(GB/T 15834);corner = 「 」『 』')
      .addDropdown((dd) =>
        dd
          .addOption('curly', '弯引号 “ ”')
          .addOption('corner', '角引号 「 」')
          .setValue(this.plugin.settings.cjkStyle)
          .onChange(async (value) => {
            this.plugin.settings.cjkStyle = value as CjkStyle;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('保护代码块')
      .setDesc('不修改 ``` 代码块、缩进代码块与行内 `code` 内的引号')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.protectCode).onChange(async (value) => {
          this.plugin.settings.protectCode = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('保护数学公式')
      .setDesc('不修改 $$ 公式块与 $行内公式$ 内的引号')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.protectMath).onChange(async (value) => {
          this.plugin.settings.protectMath = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('保护 YAML frontmatter')
      .setDesc('不修改文件头部的 --- frontmatter,避免破坏 YAML 解析')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.protectFrontmatter).onChange(async (value) => {
          this.plugin.settings.protectFrontmatter = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('保护 HTML 与链接标题')
      .setDesc('不修改 <div class="x"> 之类的 HTML 属性、<!-- 注释 -->、以及 [链接](url "标题") 的标题')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.protectHtml).onChange(async (value) => {
          this.plugin.settings.protectHtml = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('保存时自动修复')
      .setDesc('文件被保存后自动修复其中的引号(需要重载插件生效)')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.fixOnSave).onChange(async (value) => {
          this.plugin.settings.fixOnSave = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('操作后弹出提示')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showNotice).onChange(async (value) => {
          this.plugin.settings.showNotice = value;
          await this.plugin.saveSettings();
        }),
      );
  }
}

// ---------------------------------------------------------------------------
// 批量修复确认弹窗
// ---------------------------------------------------------------------------
class ConfirmVaultModal extends Modal {
  constructor(app: App, private readonly onConfirm: () => void) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl('h3', { text: '批量修复整个仓库' });
    contentEl.createEl('p', {
      text: '将扫描仓库中所有 Markdown 文件,把所有直引号 / 错误引号替换为成对的弯引号。文件修改后可通过 Git / Obsidian 文件恢复撤销。',
    });
    new Setting(contentEl).addButton((b) =>
      b
        .setButtonText('开始修复')
        .setCta()
        .onClick(async () => {
          this.close();
          await this.onConfirm();
        }),
    );
    new Setting(contentEl).addButton((b) =>
      b.setButtonText('取消').onClick(() => this.close()),
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

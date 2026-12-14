import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createChainableState, getSchema, type InputRule } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { liftListItem } from '@tiptap/pm/schema-list';
import {
  CODE_BLOCK_OPTIONS,
  CodeBlockTail,
  InstantCodeBlock,
  codeBlockShortcutFromLine,
} from '../src/lib/editor-code-block';
import { ListBackspace, MarkdownShortcuts } from '../src/lib/editor-markdown';
import { MarkdownLink } from '../src/lib/editor-markdown-link';

const schema = getSchema([StarterKit, MarkdownLink]);

function applyInput(rule: InputRule, text: string, lastCharacter: string) {
  const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text(text)));
  const state = EditorState.create({ doc });
  const match = (rule.find as RegExp).exec(text + lastCharacter);
  if (!match) return null;

  const transaction = state.tr;
  const params = {
    state: createChainableState({ state, transaction }),
    range: { from: match.index + 1, to: text.length + 1 },
    match,
  } as Parameters<InputRule['handler']>[0];
  if (rule.handler(params) === null || !transaction.docChanged) return null;
  return transaction.doc.firstChild;
}

test('the third backtick or tilde starts a code block at the beginning of the line', () => {
  const [rule] = InstantCodeBlock.config.addInputRules!.call({ editor: { schema } } as never);
  expect(applyInput(rule, '``', '`')?.type.name).toBe('codeBlock');
  expect(applyInput(rule, '~~', '~')?.type.name).toBe('codeBlock');
  expect(applyInput(rule, 'plain ``', '`')).toBeNull();
});

describe('#37 Markdown 实时渲染（含中文无空格混排）', () => {
  function applyMarkRules(rules: InputRule[], text: string, lastChar: string) {
    for (const rule of rules) {
      const node = applyInput(rule, text, lastChar);
      if (node) return node;
    }
    return null;
  }

  test('中文紧邻 **加粗**、*斜体*、~~删除线~~ 与 `行内代码` 立即渲染且不吞前字', () => {
    const rules = MarkdownShortcuts.config.addInputRules!.call({ editor: { schema } } as never);

    const bold = applyMarkRules(rules, '请检查**重要内容*', '*');
    expect(bold?.textContent).toBe('请检查重要内容');
    expect(bold?.lastChild?.marks[0]?.type.name).toBe('bold');

    const italic = applyMarkRules(rules, '请检查*斜体', '*');
    expect(italic?.textContent).toBe('请检查斜体');
    expect(italic?.lastChild?.marks[0]?.type.name).toBe('italic');
    // 算式与未闭合加粗不能误触发斜体
    expect(applyMarkRules(rules, '2*3', '*')).toBeNull();
    expect(applyMarkRules(rules, '**bold', '*')).toBeNull();

    const strike = applyMarkRules(rules, '旧方案~~已废弃~', '~');
    expect(strike?.textContent).toBe('旧方案已废弃');
    expect(strike?.lastChild?.marks[0]?.type.name).toBe('strike');

    const code = applyMarkRules(rules, '执行`mlx5_13', '`');
    expect(code?.textContent).toBe('执行mlx5_13');
    expect(code?.lastChild?.marks[0]?.type.name).toBe('code');
  });
});

describe('#38 编辑态图片自适应窗口', () => {
  test('.tiptap img 限制最大宽高并保持等比缩放', () => {
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.tiptap img,\s*\.rich img\s*\{[^}]*max-width:\s*100%[^}]*height:\s*auto/s);
    expect(css).toMatch(/\.tiptap img\s*\{[^}]*max-height:\s*\d+px[^}]*object-fit:\s*contain/s);
  });
});

describe('#41 有序/无序列表行首 Backspace 转为正文且不删上一行', () => {
  function runListBackspace(state: EditorState) {
    let nextState: EditorState | null = null;
    const editor = {
      state,
      commands: {
        undoInputRule: () => false,
        liftListItem: (typeName: string) =>
          liftListItem(schema.nodes[typeName])(state, (tr) => {
            nextState = state.apply(tr);
          }),
      },
    };
    const shortcuts = ListBackspace.config.addKeyboardShortcuts!.call({ editor } as never);
    const handled = shortcuts.Backspace();
    return { handled, state: nextState };
  }

  test('有序列表首项行首按 Backspace 变成普通正文，保留上一行和嵌套子列表', () => {
    const { doc, paragraph, orderedList, bulletList, listItem } = schema.nodes;
    const initial = doc.create(null, [
      paragraph.create(null, schema.text('经现网核查，且未运行 BFD。')),
      orderedList.create({ start: 4 }, [
        listItem.create(null, [
          paragraph.create(null, schema.text('落地策略建议：')),
          bulletList.create(null, [
            listItem.create(null, paragraph.create(null, schema.text('首选立即规划落地'))),
            listItem.create(null, paragraph.create(null, schema.text('后续评估'))),
          ]),
        ]),
      ]),
    ]);
    let pos = 0;
    initial.descendants((node, p) => {
      if (node.isText && node.text === '落地策略建议：') pos = p;
    });
    const result = runListBackspace(EditorState.create({ doc: initial, selection: TextSelection.create(initial, pos) }));
    expect(result.handled).toBe(true);
    expect(result.state?.doc.child(0).type.name).toBe('paragraph');
    expect(result.state?.doc.child(0).textContent).toBe('经现网核查，且未运行 BFD。');
    expect(result.state?.doc.child(1).type.name).toBe('paragraph');
    expect(result.state?.doc.child(1).textContent).toBe('落地策略建议：');
    expect(result.state?.doc.child(2).type.name).toBe('bulletList');
  });

  test('有序列表第二项行首按 Backspace 转为正文且不删除第一项', () => {
    const { doc, paragraph, orderedList, listItem } = schema.nodes;
    const initial = doc.create(null, [
      orderedList.create(null, [
        listItem.create(null, paragraph.create(null, schema.text('第一项'))),
        listItem.create(null, paragraph.create(null, schema.text('第二项'))),
      ]),
    ]);
    let pos = 0;
    initial.descendants((node, p) => {
      if (node.isText && node.text === '第二项') pos = p;
    });
    const result = runListBackspace(EditorState.create({ doc: initial, selection: TextSelection.create(initial, pos) }));
    expect(result.handled).toBe(true);
    expect(result.state?.doc.child(0).type.name).toBe('orderedList');
    expect(result.state?.doc.child(0).textContent).toBe('第一项');
    expect(result.state?.doc.child(1).type.name).toBe('paragraph');
    expect(result.state?.doc.child(1).textContent).toBe('第二项');
  });

  test('光标不在列表项行首时不拦截 Backspace', () => {
    const { doc, paragraph, orderedList, listItem } = schema.nodes;
    const initial = doc.create(null, [
      orderedList.create(null, [
        listItem.create(null, paragraph.create(null, schema.text('落地策略'))),
      ]),
    ]);
    let pos = 0;
    initial.descendants((node, p) => {
      if (node.isText && node.text === '落地策略') pos = p + 1;
    });
    const result = runListBackspace(EditorState.create({ doc: initial, selection: TextSelection.create(initial, pos) }));
    expect(result.handled).toBe(false);
    expect(result.state).toBeNull();
  });
});

test('Markdown links convert on the closing parenthesis while keeping unsafe or escaped syntax literal', () => {
  const [rule] = MarkdownLink.config.addInputRules!.call({ type: schema.marks.link } as never);
  const node = applyInput(rule, 'See [documentation](/docs/name_(detail)', ')');
  expect(node?.textContent).toBe('See documentation');
  expect(node?.lastChild?.marks[0].attrs.href).toBe('/docs/name_(detail)');
  for (const text of ['[bad](javascript:alert(1)', '![image](https://example.com/a.png', '\\[literal](/docs']) {
    expect(applyInput(rule, text, ')')).toBeNull();
  }
});

describe('#32 行首 ``` + Enter 生成代码块', () => {
  test('空行只输入 ``` 时命中，内容为空', () => {
    expect(codeBlockShortcutFromLine('```')).toEqual({ content: '' });
  });

  test('带语言标识时保留语言，内容为空', () => {
    expect(codeBlockShortcutFromLine('```ts')).toEqual({
      language: 'ts',
      content: '',
    });
  });

  test('行首后面还有原有内容时仍命中，且原内容完整保留（不吞字）', () => {
    expect(codeBlockShortcutFromLine('```原有正文')).toEqual({
      content: '原有正文',
    });
    expect(codeBlockShortcutFromLine('```js const x = 1;')).toEqual({
      language: 'js',
      content: 'const x = 1;',
    });
  });

  test('``` 后的分隔空格不进入代码块内容', () => {
    expect(codeBlockShortcutFromLine('```   hello world')).toEqual({
      content: 'hello world',
    });
  });

  test('不以行首 ``` 开头的普通文本不命中', () => {
    for (const line of ['', '普通文本', ' ```', 'x```', '``', '~~~']) {
      expect({ line, hit: codeBlockShortcutFromLine(line) }).toEqual({
        line,
        hit: null,
      });
    }
  });
});

describe('#32 现有代码块行为不被破坏', () => {
  test('exitOnTripleEnter 保持关闭，避免三次回车误退出', () => {
    expect(CODE_BLOCK_OPTIONS.exitOnTripleEnter).toBe(false);
  });

  test('CodeBlockTail 仍注册 ProseMirror 插件（尾部段落/光标落点）', () => {
    expect(CodeBlockTail.config.addProseMirrorPlugins).toBeTypeOf('function');
    expect(CodeBlockTail.config.addProseMirrorPlugins).not.toBeUndefined();
  });
});

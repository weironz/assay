import { Extension, markInputRule } from '@tiptap/react';

/**
 * Lookbehind-based inline Markdown rules so shortcuts like `中文**加粗**`、
 * `中文*斜体*`、`中文~~删除线~~`、`中文`code`` trigger immediately on the closing
 * delimiter without requiring a preceding ASCII space (and without consuming the
 * preceding CJK character, which TipTap's default `Code` regex does).
 */
export const BOLD_STAR_REGEX = /(?<![*\\])(\*\*(?!\s+\*\*)((?:[^*\r\n]+))\*\*(?!\s+\*\*))$/;
export const ITALIC_STAR_REGEX = /(?<![\w*\\])(\*(?!\s+\*)((?:[^*\r\n]+))\*(?!\s+\*))$/;
export const STRIKE_TILDE_REGEX = /(?<![~\\])(~~(?!\s+~~)((?:[^~\r\n]+))~~(?!\s+~~))$/;
export const INLINE_CODE_REGEX = /(?<![`\\])(`([^`\r\n]+)`)$/;

export const MarkdownShortcuts = Extension.create({
  name: 'markdownShortcuts',
  priority: 110,
  addInputRules() {
    const { bold, italic, strike, code } = this.editor.schema.marks;
    return [
      ...(bold ? [markInputRule({ find: BOLD_STAR_REGEX, type: bold })] : []),
      ...(italic ? [markInputRule({ find: ITALIC_STAR_REGEX, type: italic })] : []),
      ...(strike ? [markInputRule({ find: STRIKE_TILDE_REGEX, type: strike })] : []),
      ...(code ? [markInputRule({ find: INLINE_CODE_REGEX, type: code })] : []),
    ];
  },
});

/**
 * Pressing Backspace at the start of a list item's first textblock converts
 * that item into plain body text (or outdents a nested item) instead of letting
 * ProseMirror's default selectNodeBackward/joinBackward delete the previous line.
 */
export const ListBackspace = Extension.create({
  name: 'listBackspace',
  priority: 110,
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { selection } = this.editor.state;
        const { empty, $from } = selection;
        if (!empty || $from.parentOffset !== 0) return false;
        if ($from.depth < 2 || $from.node(-1).type.name !== 'listItem') return false;
        if ($from.index(-1) !== 0) return false;
        if (this.editor.commands.undoInputRule()) return true;
        return this.editor.commands.liftListItem('listItem');
      },
    };
  },
});

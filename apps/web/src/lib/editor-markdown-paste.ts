import { Marked, type Tokens, type TokenizerAndRendererExtension } from 'marked';
import { sanitizeHtmlContent } from './sanitize';

const LANGUAGE_CLASS_RE = /^[a-z][a-z0-9_+#-]{0,31}$/i;
const SAFE_BR_HTML_RE = /^<br\s*\/?>$/i;
const SEMANTIC_HTML_RE =
  /<(?:h[1-6]|ul|ol|li|table|thead|tbody|tfoot|tr|th|td|blockquote|pre|code|strong|b|em|i|s|del|hr)\b|<a\b[^>]*\bhref\s*=|<img\b[^>]*\bsrc\s*=/i;

const BLOCK_MARKDOWN_PATTERNS = [
  // ATX 标题：# 标题 ~ ###### 标题
  /^[ \t]{0,3}#{1,6}[ \t]+\S/m,
  // 围栏代码块：```lang 或 ~~~
  /^[ \t]{0,3}(?:`{3,}|~{3,})[^\n]*$/m,
  // GFM 表格：表头行含 |，紧跟分隔行 | --- | --- |
  /^[ \t]*\|?[^\n]*\|[^\n]*\n[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/m,
  // 引用块：> 内容
  /^[ \t]{0,3}>[ \t]+\S/m,
  // 无序列表 / 任务列表：- / * / + 项
  /^[ \t]{0,3}[-*+][ \t]+\S/m,
  // 有序列表：1. 项
  /^[ \t]{0,3}\d+\.[ \t]+\S/m,
  // 独立分隔线（多行文本中出现）
  /\n[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*(?:\n|$)/,
];

const INLINE_MARKDOWN_PATTERNS = [
  // 加粗：**内容**（允许中文紧邻及中文标点）
  /(?<![*\\])\*\*(?!\*|\s)(?:`[^`\n]+`|[^*\n]|\*(?!\*))+?(?<!\s)\*\*(?!\*)/,
  // 删除线：~~内容~~
  /(?<![~\\])~~(?!~|\s)[^~\n]+(?<!\s)~~(?!~)/,
  // 行内代码：`code`
  /(?<![`\\])`[^`\n]+`/,
  // 链接：[文案](https://... | mailto:... | /...)
  /(?<![!\\])\[[^\[\]\n]+\]\((?:https?:\/\/|mailto:|\/)[^()\s]+\)/,
  // 图片：![说明](https://... | /...)
  /!\[[^\[\]\n]*\]\((?:https?:\/\/|\/)[^()\s]+\)/,
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeUrl(href: string, allowMailto: boolean): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    const allowed = allowMailto ? ['http:', 'https:', 'mailto:'] : ['http:', 'https:'];
    return allowed.includes(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * CommonMark 严格遵循 ASCII 标点左右邻接规则，遇到 `中文**（注意）**内容` 或
 * `**注意：**说明` 这类中文标点紧贴 `**` 的 AI 常见排版时会退回纯文本。
 * 该行内扩展只在 `marked` 已排除代码块/行内代码之后运行，递归解析内部行内 token。
 */
const cjkFriendlyStrong: TokenizerAndRendererExtension = {
  name: 'cjkFriendlyStrong',
  level: 'inline',
  start(src: string) {
    const index = src.indexOf('**');
    return index === -1 ? undefined : index;
  },
  tokenizer(src: string) {
    const match = /^\*\*(?!\*|\s)((?:`[^`\r\n]+`|[^*\r\n]|\*(?!\*))+?)(?<!\s)\*\*(?!\*)/.exec(src);
    if (!match) return undefined;
    return {
      type: 'cjkFriendlyStrong',
      raw: match[0],
      tokens: this.lexer.inlineTokens(match[1]),
    };
  },
  renderer(token) {
    return `<strong>${this.parser.parseInline(token.tokens ?? [])}</strong>`;
  },
};

function createMarkdownParser(): Marked {
  const instance = new Marked({
    gfm: true,
    breaks: true,
    async: false,
  });

  instance.use({
    extensions: [cjkFriendlyStrong],
    renderer: {
      html(token: Tokens.HTML | Tokens.Tag) {
        const trimmed = token.text.trim();
        if (SAFE_BR_HTML_RE.test(trimmed)) return '<br>';
        return escapeHtml(token.text);
      },
      link(token: Tokens.Link) {
        const body = this.parser.parseInline(token.tokens);
        if (!isSafeUrl(token.href, true)) {
          return body;
        }
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        return `<a href="${escapeHtml(token.href)}" target="_blank" rel="noopener noreferrer"${title}>${body}</a>`;
      },
      image(token: Tokens.Image) {
        if (!isSafeUrl(token.href, false)) {
          return escapeHtml(token.text || token.href);
        }
        const alt = escapeHtml(token.text || '');
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        return `<img src="${escapeHtml(token.href)}" alt="${alt}"${title}>`;
      },
      code(token: Tokens.Code) {
        const lang = (token.lang ?? '').trim().split(/\s+/)[0] ?? '';
        const cls = lang && LANGUAGE_CLASS_RE.test(lang) ? ` class="language-${escapeHtml(lang)}"` : '';
        return `<pre><code${cls}>${escapeHtml(token.text)}</code></pre>\n`;
      },
      checkbox(token: Tokens.Checkbox) {
        return token.checked ? '☑ ' : '☐ ';
      },
    },
  });

  return instance;
}

const markdownParser = createMarkdownParser();

/** 剪贴板 text/html 是否包含真实语义排版标签（而非编辑器/网页包裹的纯 div/span）。 */
export function hasSemanticHtml(html: string): boolean {
  if (!html || !html.trim()) return false;
  return SEMANTIC_HTML_RE.test(html);
}

/** 判断纯文本是否包含常见 Markdown 结构或行内语法，避免误伤普通文本粘贴。 */
export function looksLikeMarkdown(text: string): boolean {
  const normalized = text.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return false;
  return (
    BLOCK_MARKDOWN_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    INLINE_MARKDOWN_PATTERNS.some((pattern) => pattern.test(normalized))
  );
}

/** 仅在剪贴板无语义富文本 HTML 且纯文本命中 Markdown 特征时接管解析。 */
export function shouldParsePastedMarkdown(plainText: string, htmlText: string): boolean {
  if (hasSemanticHtml(htmlText)) return false;
  return looksLikeMarkdown(plainText);
}

/** 将粘贴的 Markdown 文本转为可供 Tiptap 安全插入的 HTML（含 GFM 表格与中文加粗）。 */
export function markdownToEditorHtml(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const html = markdownParser.parse(normalized, { async: false });
  return sanitizeHtmlContent(html).trim();
}

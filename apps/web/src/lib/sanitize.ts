import DOMPurify from 'dompurify';

if (DOMPurify.isSupported) {
  DOMPurify.addHook('uponSanitizeAttribute', (node, attribute) => {
    if (attribute.attrName === 'class') {
      attribute.keepAttr = node.nodeName === 'CODE'
        && /^language-[a-z][a-z0-9_+#-]{0,31}$/i.test(attribute.attrValue);
    }
  });
}

const ALLOWED_TAGS = [
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote',
  'code', 'pre', 'a', 'img', 'hr',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
];

const ALLOWED_ATTR = [
  'href', 'target', 'rel', 'src', 'alt', 'title', 'class', 'colspan', 'rowspan',
];

/** 客户端 HTML 消毒（无 DOM 环境的单测中 DOMPurify.isSupported 为 false 时返回原值）。 */
export function sanitizeHtmlContent(dirty: string): string {
  if (!DOMPurify.isSupported) return dirty;
  return DOMPurify.sanitize(dirty, { ALLOWED_TAGS, ALLOWED_ATTR });
}

/** 客户端渲染消毒（服务端已用 sanitize-html 消毒，这里二次防护）。 */
export function renderHtml(dirty: string): { __html: string } {
  return {
    __html: sanitizeHtmlContent(dirty),
  };
}

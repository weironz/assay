import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { getSchema } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import {
  hasSemanticHtml,
  looksLikeMarkdown,
  markdownToEditorHtml,
  shouldParsePastedMarkdown,
} from '../src/lib/editor-markdown-paste';
import { MarkdownLink } from '../src/lib/editor-markdown-link';

describe('粘贴 AI Markdown 自动渲染与表格支持', () => {
  test('TipTap Schema 注册了完整的表格节点（table/tableRow/tableHeader/tableCell）', () => {
    const schema = getSchema([
      StarterKit,
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      MarkdownLink,
    ]);
    expect(schema.nodes.table).toBeDefined();
    expect(schema.nodes.tableRow).toBeDefined();
    expect(schema.nodes.tableHeader).toBeDefined();
    expect(schema.nodes.tableCell).toBeDefined();
  });

  test('典型 AI 输出 Markdown（标题、中文加粗、列表、任务项、代码块、引用、分隔线与表格）正确渲染', () => {
    const aiMarkdown = [
      '## 故障排查结论',
      '',
      '经核查，根因为**（核心风险）**链路抖动；**注意：**请优先检查 `mlx5_13` 端口。',
      '普通单换行',
      '保留换行',
      '',
      '### 检查明细',
      '',
      '| 节点 | 状态 | 说明 |',
      '| --- | :---: | --- |',
      '| node-01 | **异常** | 丢包率 `3.2%`<br>已触发告警 |',
      '| node-02 | 正常 | [监控链接](https://monitor.example.com/node-02) |',
      '',
      '> 建议先切流再重启服务',
      '',
      '1. 确认业务流量已摘除',
      '   - 检查 `ip route`',
      '   - 确认连接数归零',
      '2. 执行端口复位',
      '',
      '- [x] 已备份配置',
      '- [ ] 待验证恢复',
      '',
      '---',
      '',
      '```bash',
      'ethtool -S mlx5_13 | grep err',
      '  echo "keep indent"',
      '```',
    ].join('\n');

    expect(shouldParsePastedMarkdown(aiMarkdown, '')).toBe(true);
    const html = markdownToEditorHtml(aiMarkdown);

    expect(html).toContain('<h2>故障排查结论</h2>');
    expect(html).toContain('<h3>检查明细</h3>');
    expect(html).toContain('<strong>（核心风险）</strong>');
    expect(html).toContain('<strong>注意：</strong>');
    expect(html).toContain('<code>mlx5_13</code>');
    expect(html).toContain('普通单换行<br>保留换行');
    expect(html).toContain('<table>');
    expect(html).toContain('<th>节点</th>');
    expect(html).toContain('<td align="center"><strong>异常</strong></td>');
    expect(html).toContain('丢包率 <code>3.2%</code><br>已触发告警');
    expect(html).toContain('<a href="https://monitor.example.com/node-02" target="_blank" rel="noopener noreferrer">监控链接</a>');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>☑ 已备份配置</li>');
    expect(html).toContain('<li>☐ 待验证恢复</li>');
    expect(html).not.toContain('<input');
    expect(html).toContain('<hr>');
    expect(html).toContain('<pre><code class="language-bash">ethtool -S mlx5_13 | grep err\n  echo &quot;keep indent&quot;</code></pre>');
  });

  test('剪贴板含语义富文本 HTML 时不覆盖原生粘贴；仅含纯文本包裹 div/span 时仍识别 Markdown', () => {
    const md = '## 标题\n\n- 项 1\n- 项 2';
    expect(hasSemanticHtml('<h2>标题</h2><ul><li>项 1</li></ul>')).toBe(true);
    expect(shouldParsePastedMarkdown(md, '<h2>标题</h2><ul><li>项 1</li></ul>')).toBe(false);
    expect(shouldParsePastedMarkdown(md, '<table><tr><td>a</td></tr></table>')).toBe(false);

    // VS Code / 终端 / 纯文本网页复制常带无语义的 div/span 包装
    const wrapperHtml = '<meta charset="utf-8"><div style="color:#000"><span>## 标题</span><br><span>- 项 1</span></div>';
    expect(hasSemanticHtml(wrapperHtml)).toBe(false);
    expect(shouldParsePastedMarkdown(md, wrapperHtml)).toBe(true);
  });

  test('普通纯文本、日志、路径与数学公式不误触发 Markdown 解析', () => {
    for (const plain of [
      '',
      '   ',
      '普通工单描述：今天上午网络正常，暂未复现。',
      '2 * 3 * 4 = 24',
      '10.0.0.1 timeout after 30s (retry 1/3)',
      'C:\\data\\logs\\app_*.log',
    ]) {
      expect(looksLikeMarkdown(plain)).toBe(false);
    }
  });

  test('恶意原始 HTML、不安全链接与非法代码语言类均安全转义或剥离', () => {
    const dirty = [
      '配置 <server_ip> 与 <script>alert(1)</script>',
      '',
      '[恶意链接](javascript:alert(1)) 和 ![恶意图](javascript:alert(2))',
      '',
      '```bash;rm -rf /',
      'echo ok',
      '```',
    ].join('\n');

    const html = markdownToEditorHtml(dirty);
    expect(html).toContain('&lt;server_ip&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<a ');
    expect(html).not.toContain('<img ');
    expect(html).toContain('<pre><code>echo ok</code></pre>');
  });

  test('CSS 样式与前端消毒白名单包含表格标签', () => {
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.tiptap table,\s*\.rich table\s*\{[^}]*border-collapse:\s*collapse/s);
    expect(css).toMatch(/\.tiptap th,\s*\.tiptap td,\s*\.rich th,\s*\.rich td\s*\{/);

    const sanitizeSource = readFileSync(new URL('../src/lib/sanitize.ts', import.meta.url), 'utf8');
    for (const tag of ['table', 'thead', 'tbody', 'tr', 'th', 'td', 'colspan', 'rowspan']) {
      expect(sanitizeSource).toContain(`'${tag}'`);
    }
  });
});

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { cleanHtml } from '../src/common/sanitize';

describe('cleanHtml 富文本消毒（含 Markdown 表格支持）', () => {
  it('保留合法表格结构与 colspan/rowspan，同时剥离危险脚本与内联事件', () => {
    const dirty = [
      '<h2>故障汇总</h2>',
      '<table onclick="alert(1)" style="width:999px">',
      '<thead><tr><th colspan="2" onclick="evil()">节点与状态</th><th>说明</th></tr></thead>',
      '<tbody><tr><td rowspan="2">node-01</td><td><strong>异常</strong></td><td><a href="https://example.com">监控</a><br><script>alert(1)</script></td></tr>',
      '<tr><td><code>mlx5_13</code></td><td><a href="javascript:alert(1)">bad</a></td></tr></tbody>',
      '</table>',
    ].join('');

    const cleaned = cleanHtml(dirty);
    assert.match(cleaned, /<table>/);
    assert.match(cleaned, /<thead><tr><th colspan="2">节点与状态<\/th><th>说明<\/th><\/tr><\/thead>/);
    assert.match(cleaned, /<td rowspan="2">node-01<\/td>/);
    assert.match(cleaned, /<td><strong>异常<\/strong><\/td>/);
    assert.match(cleaned, /<a href="https:\/\/example\.com" rel="noopener noreferrer" target="_blank">监控<\/a>/);
    assert.doesNotMatch(cleaned, /onclick|style=|<script>|javascript:/i);
  });
});

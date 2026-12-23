import { describe, expect, test } from 'bun:test';
import { canDeleteAttachment } from '../src/lib/attachments';
import en from '../src/i18n/locales/en';
import th from '../src/i18n/locales/th';
import zhCN from '../src/i18n/locales/zh-CN';
import zhTW from '../src/i18n/locales/zh-TW';

describe('附件删除权限判断与多语言文案', () => {
  test('仅当具备回复/上传权限且为上传者本人时允许显示删除入口', () => {
    expect(canDeleteAttachment({ id: 'u1' }, { uploaderId: 'u1' }, true)).toBe(true);
    expect(canDeleteAttachment({ id: 'u1' }, { uploaderId: 'u2' }, true)).toBe(false);
    expect(canDeleteAttachment({ id: 'u1' }, { uploaderId: 'u1' }, false)).toBe(false);
    expect(canDeleteAttachment({ id: 'u1' }, {}, true)).toBe(false);
    expect(canDeleteAttachment(null, { uploaderId: 'u1' }, true)).toBe(false);
  });

  test('四种语言均提供完整的附件删除确认与错误提示文案', () => {
    for (const locale of [zhCN, zhTW, en, th]) {
      expect(locale.ticketDetail.confirmDeleteAttachment).toContain('{{name}}');
      expect(locale.ticketDetail.errDeleteAttachment.length).toBeGreaterThan(0);
      expect(locale.ticketDetail.errUploadAttachment.length).toBeGreaterThan(0);
    }
  });
});

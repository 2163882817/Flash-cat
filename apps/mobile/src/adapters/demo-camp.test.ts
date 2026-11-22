import { describe, expect, it } from 'vitest';
import { initialState } from '../data';
import { decodeDemoDraft } from '../lib/demo-draft';
import { createDemoCampAdapter, DEMO_DRAFT_KEY, DEMO_STATE_KEY } from './demo-camp';
import type { DemoStorage } from './demo-camp';

function memoryStorage(entries: [string, string][] = []) {
  const values = new Map(entries);
  const storage: DemoStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); },
  };
  return { values, storage };
}

const draft = { ...decodeDemoDraft(null), type: 'question' as const, title: '已有问题草稿', body: '保留已有正文，不因接入适配器而清空。', pet: 'fire' as const, tags: '新手，养成', images: ['data:image/png;base64,AAAA'] };

describe('明确启用的本机演示适配器', () => {
  it('直接恢复旧键中的个人记录和草稿，读取不会改写已有数据', () => {
    const state = { ...initialState(), nickname: '旧营地玩家', favorites: ['post:existing'], liked: ['existing'], following: ['orange'], applications: [{ teamId: 'garden-visit', note: '之前保存的报名说明', createdAt: '2026-10-28T00:00:00Z' }] };
    const before: [string, string][] = [[DEMO_STATE_KEY, JSON.stringify(state)], [DEMO_DRAFT_KEY, JSON.stringify(draft)], ['unrelated', 'keep']];
    const { storage, values } = memoryStorage(before);
    const adapter = createDemoCampAdapter(() => storage);
    expect(adapter.mode).toBe('demo');
    expect(adapter.loadState()).toEqual({ ok: true, value: state });
    expect(adapter.loadDraft()).toEqual({ ok: true, value: draft });
    expect([...values]).toEqual(before);
  });

  it('重新创建适配器后仍能恢复已保存的状态与草稿', () => {
    const { storage } = memoryStorage();
    const first = createDemoCampAdapter(() => storage);
    const state = { ...initialState(), favorites: ['lumi:fire'], nickname: '刷新后的玩家' };
    expect(first.saveState(state)).toEqual({ ok: true });
    expect(first.saveDraft(draft)).toEqual({ ok: true });
    const reloaded = createDemoCampAdapter(() => storage);
    expect(reloaded.loadState().value).toEqual(state);
    expect(reloaded.loadDraft().value).toEqual(draft);
  });

  it('从关联提问入口打开时只覆盖指定字段，保留旧正文和配图', () => {
    const { storage } = memoryStorage([[DEMO_DRAFT_KEY, JSON.stringify(draft)]]);
    const adapter = createDemoCampAdapter(() => storage);
    expect(adapter.loadDraft({ type: 'guide', pet: 'jelly', title: '新的关联标题' }).value).toEqual({ ...draft, type: 'guide', pet: 'jelly', title: '新的关联标题' });
  });

  it('损坏缓存安全恢复；草稿类型和图片只接受原有白名单', () => {
    const { storage, values } = memoryStorage([[DEMO_STATE_KEY, '{broken'], [DEMO_DRAFT_KEY, '{broken']]);
    const adapter = createDemoCampAdapter(() => storage);
    expect(adapter.loadState().value).toEqual(initialState());
    expect(adapter.loadDraft().value).toEqual(decodeDemoDraft(null));
    values.set(DEMO_DRAFT_KEY, JSON.stringify({ type: 'toString', pet: 'invalid', title: 123, body: '字'.repeat(10001), tags: {}, images: ['https://example.invalid/image.png', 'data:image/svg+xml;base64,AAAA', ...Array(4).fill('data:image/webp;base64,AAAA')] }));
    expect(adapter.loadDraft().value).toMatchObject({ type: 'chat', pet: 'leaf', title: '', tags: '', images: Array(3).fill('data:image/webp;base64,AAAA') });
    expect(adapter.loadDraft().value.body).toHaveLength(10000);
    // Recovery does not replace damaged source bytes until a caller saves.
    expect(values.get(DEMO_STATE_KEY)).toBe('{broken');
  });

  it('浏览器拒绝获取存储时显式报告失败，而非内存保存成功', () => {
    const adapter = createDemoCampAdapter(() => { throw new Error('Storage access denied'); });
    expect(adapter.loadState()).toEqual({ ok: false, code: 'DEMO_READ_FAILED', value: initialState() });
    expect(adapter.loadDraft()).toEqual({ ok: false, code: 'DEMO_READ_FAILED', value: decodeDemoDraft(null) });
    expect(adapter.saveState(initialState())).toEqual({ ok: false, code: 'DEMO_WRITE_FAILED' });
    expect(adapter.saveDraft(draft)).toEqual({ ok: false, code: 'DEMO_WRITE_FAILED' });
    expect(adapter.clearDraft()).toEqual({ ok: false, code: 'DEMO_REMOVE_FAILED' });
  });

  it('getItem 失败也返回明确读取错误，不泄露底层异常', () => {
    const { storage } = memoryStorage();
    const adapter = createDemoCampAdapter(() => ({ ...storage, getItem: () => { throw new Error('private browser error'); } }));
    expect(adapter.loadState()).toEqual({ ok: false, code: 'DEMO_READ_FAILED', value: initialState() });
    expect(adapter.loadDraft({ pet: 'shark' })).toEqual({ ok: false, code: 'DEMO_READ_FAILED', value: { ...decodeDemoDraft(null), pet: 'shark' } });
  });

  it('配额不足时状态和草稿均报失败，已保存内容与其他键不变', () => {
    const before: [string, string][] = [[DEMO_STATE_KEY, JSON.stringify(initialState())], [DEMO_DRAFT_KEY, JSON.stringify(draft)], ['unrelated', 'keep']];
    const { storage, values } = memoryStorage(before);
    const adapter = createDemoCampAdapter(() => ({ ...storage, setItem: () => { throw new Error('QuotaExceededError'); } }));
    expect(adapter.saveState({ ...initialState(), nickname: '不应保存' })).toEqual({ ok: false, code: 'DEMO_WRITE_FAILED' });
    expect(adapter.saveDraft({ ...draft, body: '失败时保留原草稿' })).toEqual({ ok: false, code: 'DEMO_WRITE_FAILED' });
    expect([...values]).toEqual(before);
  });

  it('清理失败保留草稿；成功清理只移除本机草稿键', () => {
    const stateBytes = JSON.stringify(initialState());
    const { storage, values } = memoryStorage([[DEMO_STATE_KEY, stateBytes], [DEMO_DRAFT_KEY, JSON.stringify(draft)], ['unrelated', 'keep']]);
    const failing = createDemoCampAdapter(() => ({ ...storage, removeItem: () => { throw new Error('Remove denied'); } }));
    expect(failing.clearDraft()).toEqual({ ok: false, code: 'DEMO_REMOVE_FAILED' });
    expect(values.has(DEMO_DRAFT_KEY)).toBe(true);
    expect(createDemoCampAdapter(() => storage).clearDraft()).toEqual({ ok: true });
    expect(values.has(DEMO_DRAFT_KEY)).toBe(false);
    expect(values.get(DEMO_STATE_KEY)).toBe(stateBytes);
    expect(values.get('unrelated')).toBe('keep');
  });
});

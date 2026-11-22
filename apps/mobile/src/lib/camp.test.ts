import { describe, expect, it } from 'vitest';
import { asset, initialState, pets, petById, recruitments, seedPosts } from '../data';
import { applyToTeam, decodeState, knownPets, recruitmentStatus, searchPosts, toggleId, validatePost } from './camp';

describe('本地社区数据的边界', () => {
  it('损坏或不支持版本的缓存安全回落', () => {
    expect(decodeState('{broken')).toEqual(initialState());
    expect(decodeState(JSON.stringify({ version: 99, nickname: '不应读取' }))).toEqual(initialState());
    expect(decodeState(JSON.stringify({ version: 1, avatar: '../private', posts: [{ title: 3 }], favorites: ['a', 'a'] }))).toMatchObject({ avatar: 'leaf', posts: [], favorites: ['a'] });
  });
  it('收藏反复切换没有重复，也不修改原数组', () => {
    const before = ['pet:fire'];
    const next = toggleId(before, 'pet:jelly');
    expect(before).toEqual(['pet:fire']);
    expect(toggleId(next, 'pet:jelly')).toEqual(before);
  });
  it('搜索支持空白、中文正文和类型组合', () => {
    expect(searchPosts(seedPosts, '  水母贝贝  ', 'question').map(p => p.id)).toEqual(['jelly-question']);
    expect(searchPosts(seedPosts, '不存在的关键词')).toHaveLength(0);
    expect(searchPosts(seedPosts, '   ')).toHaveLength(seedPosts.length);
  });
  it('BWIKI新增噜咪的头像、收藏及帖子关联可持久化恢复', () => {
    const pet=pets.find(p=>p.id.startsWith('wiki-'))!;
    expect(pet).toBeDefined();expect(knownPets).toContain(pet.id);
    const post={...seedPosts[0],id:'wiki-local-post',authorId:'me',pet:pet.id};
    const saved={...initialState(),avatar:pet.id,favorites:[`pet:${pet.id}`],posts:[post]};
    const restored=decodeState(JSON.stringify(saved));
    expect(restored.avatar).toBe(pet.id);expect(restored.favorites).toEqual(saved.favorites);expect(restored.posts).toEqual([post]);
    expect(asset(pet.id)).toMatch(/^\/assets\/lumi\/wiki\/[a-f0-9]{64}\.png$/);
  });
  it('全量图鉴同步保留原有五个噜咪ID，旧缓存及社区内容关联继续有效', () => {
    for(const id of ['fire','leaf','jelly','capy','shark'] as const){
      expect(petById(id)?.id).toBe(id);
      expect(decodeState(JSON.stringify({...initialState(),avatar:id})).avatar).toBe(id);
      expect(asset(id)).toBe(`/assets/lumi/${id}.png`);
    }
  });
});

describe('报名意向的有效性', () => {
  const now = Date.parse('2026-10-27T04:00:00Z');
  it('拒绝已到期、满员和空说明的招募', () => {
    const state = initialState();
    expect(recruitmentStatus({ ...recruitments[0], expiresAt: new Date(now).toISOString() }, now)).toBe('expired');
    expect(applyToTeam(state, recruitments[2], '想一起玩', now).error).toBeTruthy();
    expect(applyToTeam(state, recruitments[0], '  ', now).error).toBeTruthy();
  });
  it('重复提交不会增加申请、通知或实际名额', () => {
    const team = recruitments[0];
    const before = team.joined;
    const first = applyToTeam(initialState(), team, '同服优先，想看看家园', now);
    const again = applyToTeam(first.state, team, '再点一次', now);
    expect(first.error).toBeUndefined();
    expect(again.state.applications).toHaveLength(1);
    expect(again.state.notifications).toHaveLength(2);
    expect(team.joined).toBe(before);
  });
  it('发布前阻止空标题、过短正文和超长标题', () => {
    expect(validatePost(' ', '足够长的一段正文内容')).toBeTruthy();
    expect(validatePost('合适的标题', '太短')).toBeTruthy();
    expect(validatePost('字'.repeat(61), '足够长的一段正文内容')).toBeTruthy();
    expect(validatePost('今天的冒险', '分享一段关于喜欢的噜咪的冒险记录。')).toBeNull();
  });
});

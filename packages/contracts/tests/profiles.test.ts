import { describe, expect, it } from 'vitest';
import {
  ContractValidationError, decodeBio, decodeCommunityProfileFields, decodeGameUid,
  decodeNickname, decodePrivateGameProfile, decodePrivateProfile, decodeProfileReviewPage,
  decodeProfileReviewStatus, decodeProfileRevision, decodeProfileUpdateInput, decodePublicProfile, toPublicProfile,
} from '@lumi/contracts';

const id = '123e4567-e89b-42d3-a456-426614174000';
const approved = { nickname: '营地玩家', bio: '已通过的简介', avatarMediaId: id, interestIds: [id] };
const model = (gameProfile: unknown = {}) => ({ userId: id, publishedProfile: approved, pendingProfile: { nickname: '待审昵称', bio: '待审简介' }, gameProfile });
const forbidden = () => { throw new Error('私人字段不应被读取'); };

describe('资料字段校验', () => {
  it('昵称按 Unicode 码点限制 2–20，去除两端空白但保留合法 emoji', () => {
    expect(decodeNickname('  营地  ')).toBe('营地');
    expect(decodeNickname('😀'.repeat(20))).toBe('😀'.repeat(20));
    for (const value of ['a', ' ', '😀'.repeat(21), '\uD800x', '甲\u0000乙', '甲\n乙', '甲\t乙', 123, null]) {
      expect(() => decodeNickname(value)).toThrow(ContractValidationError);
    }
  });

  it('简介允许空值和换行，最多 200 个码点，拒绝损坏 Unicode', () => {
    expect(decodeBio(undefined)).toBe('');
    expect(decodeBio('一行\n二行')).toBe('一行\n二行');
    expect(decodeBio('😀'.repeat(200))).toHaveLength(400);
    for (const value of ['😀'.repeat(201), '\uDC00', '正文\u0000文本', null]) expect(() => decodeBio(value)).toThrow(ContractValidationError);
  });

  it('UID 始终为最多 64 码点的自报字符串，保留前导零和原文', () => {
    expect(decodeGameUid('000123')).toBe('000123');
    expect(decodeGameUid(' ab-01 ')).toBe(' ab-01 ');
    expect(decodeGameUid('😀'.repeat(64))).toBe('😀'.repeat(64));
    for (const value of [undefined, null, '']) expect(decodeGameUid(value)).toBeNull();
    for (const value of [123, ' ', 'x'.repeat(65), '\uD800']) expect(() => decodeGameUid(value)).toThrow(ContractValidationError);
  });

  it('头像只接受媒体 ID，兴趣 ID 规范化去重，缺省使用安全默认值', () => {
    expect(decodeCommunityProfileFields({ nickname: '营地' })).toEqual({ nickname: '营地', avatarMediaId: null, bio: '', interestIds: [] });
    expect(decodeCommunityProfileFields({ ...approved, interestIds: [id, id.toUpperCase()] }).interestIds).toEqual([id]);
    expect(() => decodeCommunityProfileFields({ ...approved, avatarMediaId: 'https://example.com/avatar.png' })).toThrow(ContractValidationError);
    expect(() => decodeCommunityProfileFields({ ...approved, interestIds: ['arbitrary-tag'] })).toThrow(ContractValidationError);
  });

  it('角色资料与 UID 两个开关缺省均私有，非法开关不被当成同意', () => {
    expect(decodePrivateGameProfile({ uid: '000123' })).toMatchObject({ uid: '000123', visibility: 'PRIVATE', uidVisibility: 'PRIVATE' });
    for (const field of ['visibility', 'uidVisibility']) for (const value of [true, false, 'true', null, 'public']) {
      expect(() => decodePrivateGameProfile({ [field]: value })).toThrow(ContractValidationError);
    }
  });

  it('私人读取 DTO 保留本人 UID 和待审版本，但不混入账号凭据或管理权限', () => {
    const result = decodePrivateProfile({ ...model({ uid: '000123', session: 'synthetic-session' }), phone: 'synthetic-phone', device: 'synthetic-device', adminRole: 'ADMIN', favorites: [id] });
    expect(result.gameProfile?.uid).toBe('000123');
    expect(result.pendingProfile?.nickname).toBe('待审昵称');
    expect(Object.keys(result)).toEqual(['userId', 'publishedProfile', 'pendingProfile', 'gameProfile']);
    expect(result.gameProfile).not.toHaveProperty('session');
  });

  it('输出及嵌套数组冻结且不修改输入，错误信息不包含 UID 原文', () => {
    const input = model({ uid: '000123' });
    const result = decodePrivateProfile(input);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.publishedProfile)).toBe(true);
    expect(Object.isFrozen(result.publishedProfile?.interestIds)).toBe(true);
    expect(Object.isFrozen(result.gameProfile)).toBe(true);
    expect(Object.isFrozen(input)).toBe(false);
    const secret = 'synthetic-sensitive-uid'.repeat(4);
    try { decodeGameUid(secret); throw new Error('Expected rejection'); } catch (error) {
      expect(error).toBeInstanceOf(ContractValidationError);
      expect(String(error)).not.toContain(secret);
    }
  });
});

describe('服务端公开投影边界', () => {
  it('只公开已审核版本，完全不读取待审版本和账号字段', () => {
    const result = toPublicProfile({ ...model(), get pendingProfile() { return forbidden(); }, get phone() { return forbidden(); }, get device() { return forbidden(); } });
    expect(result).toEqual({ userId: id, ...approved, gameProfile: null });
    expect(result).not.toHaveProperty('pendingProfile');
  });

  it('尚无审核通过版本时返回 null，不使用待审版本补位', () => {
    expect(toPublicProfile({ ...model(), publishedProfile: null, get pendingProfile() { return forbidden(); }, get gameProfile() { return forbidden(); } })).toBeNull();
    expect(() => toPublicProfile({ userId: id, pendingProfile: approved })).toThrow(ContractValidationError);
  });

  it('角色资料缺省或显式私有时，即使 UID 开关公开也不读取角色或 UID', () => {
    for (const flag of [undefined, 'PRIVATE']) {
      const result = toPublicProfile(model({ visibility: flag, uidVisibility: 'PUBLIC', get uid() { return forbidden(); }, get roleName() { return forbidden(); } }));
      expect(result?.gameProfile).toBeNull();
    }
  });

  it('角色公开而 UID 缺省或私有时，保留公开角色并完全不读取 UID', () => {
    for (const flag of [undefined, 'PRIVATE']) {
      const result = toPublicProfile(model({ visibility: 'PUBLIC', uidVisibility: flag, roleName: '噜咪玩家', get uid() { return forbidden(); } }));
      expect(result?.gameProfile).toEqual({ visibility: 'PUBLIC', platformId: null, serverId: null, roleName: '噜咪玩家', verificationStatus: 'UNVERIFIED', uidVisibility: 'PRIVATE' });
    }
  });

  it('两个开关都公开才输出 publicUid，自报角色不获得官方认证', () => {
    const result = toPublicProfile(model({ visibility: 'PUBLIC', uidVisibility: 'PUBLIC', uid: '000123', verificationStatus: 'VERIFIED', adminRole: 'ADMIN' }));
    expect(result?.gameProfile).toMatchObject({ publicUid: '000123', uidVisibility: 'PUBLIC', verificationStatus: 'UNVERIFIED' });
    expect(result?.gameProfile).not.toHaveProperty('uid');
    expect(result?.gameProfile).not.toHaveProperty('adminRole');
  });

  it('允许公开但未填写 UID 时，不输出空 UID 或宣称已公开 UID', () => {
    expect(toPublicProfile(model({ visibility: 'PUBLIC', uidVisibility: 'PUBLIC' }))?.gameProfile).toMatchObject({ uidVisibility: 'PRIVATE' });
    expect(toPublicProfile(model({ visibility: 'PUBLIC', uidVisibility: 'PUBLIC' }))?.gameProfile).not.toHaveProperty('publicUid');
  });

  it('关闭任一开关后新投影立即移除对应值，不修改旧对象', () => {
    const game = { visibility: 'PUBLIC', uidVisibility: 'PUBLIC', uid: '000123' };
    const before = toPublicProfile(model(game));
    expect(toPublicProfile(model({ ...game, uidVisibility: 'PRIVATE' }))?.gameProfile).not.toHaveProperty('publicUid');
    expect(toPublicProfile(model({ ...game, visibility: 'PRIVATE' }))?.gameProfile).toBeNull();
    expect(before?.gameProfile).toHaveProperty('publicUid', '000123');
    expect(game.uid).toBe('000123');
  });
});

describe('公开响应解码', () => {
  it('删除根及角色内未定义字段，不从 raw uid 回填 publicUid', () => {
    const result = decodePublicProfile({ userId: id, ...approved, phone: 'synthetic-phone', pendingProfile: approved, gameProfile: { visibility: 'PUBLIC', verificationStatus: 'UNVERIFIED', uid: 'synthetic-private', publicUid: 'synthetic-hidden', device: 'synthetic-device' } });
    expect(Object.keys(result)).toEqual(['userId', 'nickname', 'avatarMediaId', 'bio', 'interestIds', 'gameProfile']);
    expect(result.gameProfile).not.toHaveProperty('uid');
    expect(result.gameProfile).not.toHaveProperty('publicUid');
    expect(result.gameProfile).not.toHaveProperty('device');
    expect(Object.isFrozen(result.gameProfile)).toBe(true);
  });

  it('公开 UID 必须来自显式 publicUid，拒绝未知认证状态', () => {
    const gameProfile = { visibility: 'PUBLIC', verificationStatus: 'UNVERIFIED', uidVisibility: 'PUBLIC', uid: '000123' };
    expect(() => decodePublicProfile({ userId: id, ...approved, gameProfile })).toThrow(ContractValidationError);
    expect(decodePublicProfile({ userId: id, ...approved, gameProfile: { ...gameProfile, publicUid: '000123' } }).gameProfile).toHaveProperty('publicUid', '000123');
    for (const verificationStatus of [undefined, 'VERIFIED', true]) {
      expect(() => decodePublicProfile({ userId: id, ...approved, gameProfile: { ...gameProfile, publicUid: '000123', verificationStatus } })).toThrow(ContractValidationError);
    }
  });

  it('私有角色响应不读取隐藏字段，私人 DTO 不能直接当作公开 DTO', () => {
    expect(decodePublicProfile({ userId: id, ...approved, gameProfile: { get uid() { return forbidden(); } } }).gameProfile).toBeNull();
    expect(() => decodePublicProfile(model())).toThrow(ContractValidationError);
  });
});

describe('资料修改审核契约（F08）', () => {
  const now = '2026-10-30T08:00:00.000Z';
  const revisionId = '123e4567-e89b-42d3-a456-426614174001';
  const submitted = { id: revisionId, userId: id, nickname: '新的昵称', avatarMediaId: null, bio: '新简介', interestIds: [], status: 'PENDING_REVIEW', misleading: false, rejectReason: null, createdAt: now, reviewedAt: null };

  it('更新请求接受可选头像媒体ID或恢复默认，拒绝无效头像及兴趣等额外字段', () => {
    expect(decodeProfileUpdateInput({ nickname: ' 新昵称 ', bio: '' })).toEqual({ nickname: '新昵称', bio: '' });
    expect(decodeProfileUpdateInput({ nickname: '新昵称', bio: '', avatarMediaId: null })).toEqual({ nickname: '新昵称', bio: '', avatarMediaId: null });
    expect(decodeProfileUpdateInput({ nickname: '新昵称', bio: '', avatarMediaId: id })).toEqual({ nickname: '新昵称', bio: '', avatarMediaId: id });
    for (const value of [{}, { nickname: '新昵称', bio: '', avatarMediaId: 'https://example.com/a.png' }, { nickname: '新昵称', bio: '', interestIds: [] }, { nickname: 'a', bio: '' }, { nickname: '新昵称', bio: 'x'.repeat(201) }, null]) {
      expect(() => decodeProfileUpdateInput(value)).toThrow(ContractValidationError);
    }
  });

  it('修订 DTO 校验状态、布尔标记、理由长度与时间，输出冻结', () => {
    const decoded = decodeProfileRevision(submitted);
    expect(decoded.status).toBe('PENDING_REVIEW');
    expect(Object.isFrozen(decoded)).toBe(true);
    expect(decoded.reviewedAt).toBeNull();
    expect(decodeProfileRevision({ ...submitted, status: 'REJECTED', misleading: true, rejectReason: '昵称易误导', reviewedAt: now }).rejectReason).toBe('昵称易误导');
    for (const value of [
      { ...submitted, status: 'PUBLISHED' }, { ...submitted, misleading: 'no' },
      { ...submitted, rejectReason: 'x'.repeat(501) }, { ...submitted, reviewedAt: 'not-a-time' },
      { ...submitted, nickname: 'a' }, { ...submitted, id: 'not-uuid' },
    ]) expect(() => decodeProfileRevision(value)).toThrow(ContractValidationError);
  });

  it('本人审核状态区分待审与被驳回，空状态合法', () => {
    expect(decodeProfileReviewStatus({ pending: null, rejected: null })).toEqual({ pending: null, rejected: null });
    const status = decodeProfileReviewStatus({ pending: { nickname: '待审昵称', avatarMediaId: null, bio: '', interestIds: [] }, rejected: { fields: approved, reason: '理由', reviewedAt: now } });
    expect(status.pending?.nickname).toBe('待审昵称');
    expect(status.rejected?.fields.nickname).toBe('营地玩家');
    for (const value of [{ pending: {} }, { rejected: { fields: approved, reason: '', reviewedAt: now } }, { pending: null, rejected: { fields: approved, reason: 'r' } }]) {
      expect(() => decodeProfileReviewStatus(value)).toThrow(ContractValidationError);
    }
  });

  it('后台队列页校验条目、游标一致性与误导标记布尔', () => {
    const page = { items: [{ id: revisionId, userId: id, submitted: { nickname: '新昵称', avatarMediaId: null, bio: '', interestIds: [] }, misleading: true, currentPublic: approved, createdAt: now }], hasMore: true, nextCursor: 'cursor-token' };
    const decoded = decodeProfileReviewPage(page);
    expect(decoded.items[0].misleading).toBe(true);
    expect(decoded.items[0].currentPublic?.bio).toBe('已通过的简介');
    expect(() => decodeProfileReviewPage({ ...page, nextCursor: null })).toThrow(ContractValidationError);
    expect(() => decodeProfileReviewPage({ ...page, items: [{ ...page.items[0], misleading: 1 }] })).toThrow(ContractValidationError);
  });
});

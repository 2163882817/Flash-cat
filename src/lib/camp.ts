import { initialState, seedPosts } from '../data';
import type { CampState, Post, PostType, Recruitment } from '../data';

export const STORAGE_KEY = 'lumi-camp:v1';
export const DRAFT_KEY = 'lumi-camp:draft:v1';
export const knownPets = ['fire', 'leaf', 'jelly', 'capy', 'shark'] as const;
const types: PostType[] = ['guide', 'question', 'pet', 'home', 'chat'];
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === 'string');

export function toggleId(items: string[], id: string): string[] {
  return items.includes(id) ? items.filter(i => i !== id) : [...items, id];
}

function validPost(value: unknown): value is Post {
  if (!value || typeof value !== 'object') return false;
  const p = value as Post;
  return typeof p.id === 'string' && typeof p.title === 'string' && p.title.length <= 60 &&
    typeof p.body === 'string' && p.body.length <= 30000 && typeof p.author === 'string' &&
    p.authorId === 'me' && knownPets.includes(p.pet) && types.includes(p.type) && strings(p.tags) &&
    Number.isFinite(p.likes) && typeof p.createdAt === 'string' &&
    (p.images === undefined || (strings(p.images) && p.images.length <= 3 && p.images.every(s => /^data:image\/(jpeg|png|webp);base64,/.test(s))));
}

export function decodeState(raw: string | null): CampState {
  const fallback = initialState();
  if (!raw) return fallback;
  try {
    const p = JSON.parse(raw) as Partial<CampState>;
    if (!p || p.version !== 1) return fallback;
    return {
      ...fallback,
      nickname: typeof p.nickname === 'string' && p.nickname.trim() ? p.nickname.trim().slice(0, 20) : fallback.nickname,
      avatar: knownPets.includes(p.avatar!) ? p.avatar! : fallback.avatar,
      favorites: strings(p.favorites) ? [...new Set(p.favorites)] : [],
      liked: strings(p.liked) ? [...new Set(p.liked)] : [],
      following: strings(p.following) ? [...new Set(p.following)] : [],
      posts: Array.isArray(p.posts) ? p.posts.filter(validPost).slice(0, 100) : [],
      comments: Array.isArray(p.comments) ? p.comments.filter(c => c && typeof c.id === 'string' && typeof c.postId === 'string' && typeof c.body === 'string' && c.body.length <= 2000 && typeof c.author === 'string' && typeof c.createdAt === 'string').slice(0, 1000) : [],
      applications: Array.isArray(p.applications) ? p.applications.filter(a => a && typeof a.teamId === 'string' && typeof a.note === 'string' && a.note.length <= 300 && typeof a.createdAt === 'string').filter((a, i, all) => all.findIndex(b => b.teamId === a.teamId) === i) : [],
      notifications: Array.isArray(p.notifications) ? p.notifications.filter(n => n && typeof n.id === 'string' && typeof n.title === 'string' && typeof n.body === 'string' && typeof n.href === 'string' && n.href.startsWith('/') && !n.href.startsWith('//') && typeof n.read === 'boolean').slice(0, 100) : fallback.notifications,
    };
  } catch { return fallback; }
}

export function allPosts(state: CampState): Post[] { return [...state.posts, ...seedPosts]; }

export function searchPosts(posts: Post[], query: string, type = 'all'): Post[] {
  const q = query.trim().toLocaleLowerCase();
  return posts.filter(p => (type === 'all' || p.type === type) && (!q || `${p.title} ${p.body} ${p.tags.join(' ')} ${p.author}`.toLocaleLowerCase().includes(q)));
}

export function recruitmentStatus(team: Recruitment, now = Date.now()): 'open' | 'full' | 'expired' {
  if (new Date(team.expiresAt).getTime() <= now) return 'expired';
  return team.joined >= team.capacity ? 'full' : 'open';
}

export function applyToTeam(state: CampState, team: Recruitment, note: string, now = Date.now()): { state: CampState; error?: string } {
  if (state.applications.some(a => a.teamId === team.id)) return { state, error: '你已提交过这条报名意向' };
  if (recruitmentStatus(team, now) !== 'open') return { state, error: '这条招募已满员或已结束' };
  if (!note.trim() || note.trim().length > 300) return { state, error: '请填写 1—300 字的报名说明' };
  const createdAt = new Date(now).toISOString();
  return { state: { ...state, applications: [...state.applications, { teamId: team.id, note: note.trim(), createdAt }], notifications: [
    { id: `application:${team.id}:${now}`, title: '报名意向已保存', body: `「${team.title}」的报名说明已保存在当前设备。`, href: `/recruitments/${team.id}`, createdAt, read: false }, ...state.notifications,
  ] } };
}

export function validatePost(title: string, body: string): string | null {
  if (title.trim().length < 2 || title.trim().length > 60) return '标题需要 2—60 字';
  if (body.trim().length < 10 || body.trim().length > 10000) return '正文需要 10—10,000 字';
  return null;
}

export function dateLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '营地分享';
  return date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' });
}

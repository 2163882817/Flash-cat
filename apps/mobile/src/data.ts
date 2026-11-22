import {entries,sourceUrl,catalogRevision,checkedAt} from './catalog/wiki-catalog.json';
import type {WikiCatalog,WikiRecord} from './catalog/wiki-types';
export type PetId = 'fire' | 'leaf' | 'jelly' | 'capy' | 'shark' | `wiki-${string}`;
export type PostType = 'guide' | 'question' | 'pet' | 'home' | 'chat';
export type FeedTab = 'recommended' | 'latest' | 'following';

export interface Pet extends Omit<WikiRecord,'id'> {
  id: PetId; name: string; attribute: string; color: string; description: string; interests: string[]; source: string;
}
export interface Post {
  id: string; type: PostType; title: string; body: string; author: string; authorId: string;
  pet: PetId; createdAt: string; tags: string[]; likes: number; images?: string[]; version?: string;
}
export interface Comment { id: string; postId: string; author: string; body: string; createdAt: string; }
export interface Lineup { id: string; title: string; category: string; pets: PetId[]; author: string; description: string; conditions: string; tags: string[]; }
export interface Recruitment {
  id: string; title: string; category: string; pet: PetId; host: string; region: string; time: string;
  joined: number; capacity: number; expiresAt: string; description: string;
}
export interface CampNotification { id: string; title: string; body: string; href: string; createdAt: string; read: boolean; }
export interface Application { teamId: string; note: string; createdAt: string; }
export interface CampState {
  version: 1; nickname: string; avatar: PetId; favorites: string[]; liked: string[]; following: string[];
  posts: Post[]; comments: Comment[]; applications: Application[]; notifications: CampNotification[];
}

export const asset = (id: PetId | 'hero' | 'logo') => {
  if(id==='hero'||id==='logo')return `/assets/lumi/${id}.png`;
  return id.startsWith('wiki-')?(petById(id)?.portrait?.path??petById(id)?.thumbnail?.path??''):`/assets/lumi/${id}.png`;
};
export const postTypes: Record<PostType, string> = { guide: '攻略', question: '提问', pet: '晒宠', home: '家园', chat: '闲聊' };
export const wikiCatalog={entries,sourceUrl,catalogRevision,checkedAt} as unknown as Pick<WikiCatalog,'entries'|'sourceUrl'|'catalogRevision'|'checkedAt'>;
export const lumiAttributes=['普','水','火','草','电','土','飞','冰','龙','光','暗','格斗','超能','精灵','钢','王','神'];
const petColors:Record<string,string>={'火':'#f8e5dd','草':'#e5eddb','水':'#e0efed','普':'#eee6d8','电':'#f2edcf','冰':'#e2edf5','暗':'#e8e3ef'};
export const pets:Pet[]=wikiCatalog.entries.map(p=>({...p,id:p.id as PetId,attribute:p.attributes.join(' / '),color:petColors[p.attributes[0]]??'#e8e9f1',description:p.acquisition?`获取途径：${p.acquisition}`:'BWIKI暂未提供获取途径。',interests:[p.type,...(p.stage?[`${p.stage}阶`]:[])].filter((value):value is string=>!!value),source:p.sourceUrl}));
export const featuredPets=pets.filter(p=>['fire','leaf','jelly','capy','shark'].includes(p.id));
export const petById = (id: PetId) => pets.find(p => p.id === id)!;

export const seedPosts: Post[] = [
  { id: 'first-partner', type: 'guide', title: '开荒先养谁？一起聊聊培养顺序', author: '橘子汽水', authorId: 'orange', pet: 'fire', createdAt: '2026-10-27T03:10:00Z', tags: ['新手', '养成', '阵容'], likes: 24, version: '经验交流', body: '小火喵、小叶鼠、水母贝贝，你最先培养了谁？欢迎带上自己的阵容聊聊。\n\n我习惯先明确自己想推进的玩法，再看看手里已经有的伙伴。只看一张强度表，很容易忽略自己的培养条件。\n\n分享配队时，把玩法、伙伴、培养进度和遇到的难题一起写出来，大家才更容易给出有用的建议。不同阶段的选择都值得讨论，没有唯一的标准答案。\n\n你的第一位冒险伙伴是谁？也来留下自己的培养心得吧。' },
  { id: 'little-garden', type: 'home', title: '我的小叶鼠终于有专属花园了', author: '风吹过营地', authorId: 'wind', pet: 'leaf', createdAt: '2026-10-27T01:30:00Z', tags: ['家园', '布局', '生活'], likes: 18, body: '留一块草地，放几盆小花。没有固定答案的布置，也能收获很多快乐。\n\n最近在整理家园的一角，想让建筑之间多一点留白，把最喜欢的伙伴放在能常常看见的地方。\n\n比起一次布置完整，我更喜欢一点点调整。你们会先考虑生产安排，还是先照顾自己喜欢的风景？欢迎在评论里交换想法。' },
  { id: 'jelly-question', type: 'question', title: '水母贝贝和谁一起上场？想听听搭配思路', author: '海盐小岛', authorId: 'island', pet: 'jelly', createdAt: '2026-10-26T13:20:00Z', tags: ['阵容', '提问', '水母贝贝'], likes: 8, body: '很喜欢水母贝贝的样子，想围绕它试试自己的配队。\n\n比起直接照抄成型阵容，更想知道大家选择伙伴时会先考虑什么，以及手里的培养资源该怎样安排。\n\n欢迎分享使用场景、培养条件和可以替换的伙伴，一起讨论不同的思路。' },
  { id: 'my-maosha', type: 'pet', title: '从第一次遇见猫鲨，到现在一直带着它', author: '林间小糖果', authorId: 'forest', pet: 'shark', createdAt: '2026-10-26T08:40:00Z', tags: ['晒宠', '猫鲨', '冒险'], likes: 32, body: '有些伙伴不是因为数值才喜欢，而是因为第一眼就觉得：就是你了。\n\n整理冒险记录的时候才发现，猫鲨已经陪我走了好久。每次打开图鉴，都会想起第一次遇到它时的心情。\n\n你有没有一只无论怎样配队，都舍不得放下的噜咪？' },
  { id: 'slow-day', type: 'chat', title: '今天不赶进度，来营地坐一会儿', author: '午后的云', authorId: 'cloud', pet: 'capy', createdAt: '2026-10-25T06:20:00Z', tags: ['休闲', '同好', '日常'], likes: 15, body: '偶尔把目标放一放，单纯看看伙伴、整理家园，也是一种玩法。\n\n想认识一些同样不赶进度的朋友，有空就聊聊今天遇到了什么有趣的事。\n\n欢迎来坐一会儿，也欢迎只是安静地路过。' },
];

export const lineups: Lineup[] = [
  { id: 'beginner', title: '从熟悉的伙伴开始', category: '新手开荒', pets: ['fire', 'leaf', 'jelly'], author: '橘子汽水', tags: ['新手', '低投入参考'], description: '先围绕已经拥有的伙伴，整理自己的培养顺序，再逐步尝试替换。', conditions: '这是核心伙伴的讨论示例，并非完整游戏阵容。选择时请结合实际玩法、版本与自身养成进度。' },
  { id: 'water', title: '和水母贝贝一起冒险', category: '日常推图', pets: ['jelly', 'shark', 'leaf'], author: '海盐小岛', tags: ['水系伙伴', '思路交流'], description: '喜欢的伙伴也值得成为配队的起点。交换不同场景下的搭配与操作体验。', conditions: '不提供实测胜率与固定强度结论。欢迎在关联提问里补充自己的玩法条件。' },
  { id: 'favorite', title: '把喜欢的噜咪放在一起', category: '休闲收集', pets: ['capy', 'leaf', 'shark'], author: '午后的云', tags: ['休闲', '收集党'], description: '为陪伴而记录的伙伴清单，适合寻找同好，也适合收藏自己的冒险故事。', conditions: '偏重收集与分享，不作为竞技或通关保证。' },
];

export const recruitments: Recruitment[] = [
  { id: 'garden-visit', title: '家园互访，来串门呀', category: '家园互访', pet: 'capy', host: '风吹过营地', region: '同服优先', time: '时间可以商量', joined: 2, capacity: 4, expiresAt: '2027-01-01T00:00:00Z', description: '一起看看大家怎样安排噜咪的小家。没有战力要求，分享喜欢的角落，认识慢慢玩游戏的朋友。请先在申请中说明平台和区服，再约定互访方式。' },
  { id: 'new-friends', title: '新手同路人，一起交流养成', category: '新手搭子', pet: 'fire', host: '橘子汽水', region: '平台与区服协商', time: '晚间比较活跃', joined: 1, capacity: 5, expiresAt: '2027-01-01T00:00:00Z', description: '不着急追赶进度，遇到问题一起聊。欢迎分享已有伙伴和培养方向，也请友善对待每一种玩法。' },
  { id: 'collector', title: '收集控的小小分享会', category: '收集同好', pet: 'jelly', host: '海盐小岛', region: '社区内交流', time: '周末闲聊', joined: 3, capacity: 3, expiresAt: '2027-01-01T00:00:00Z', description: '交换图鉴记录，聊聊自己最喜欢的伙伴。这一组暂时满员，可以先看看其他招募。' },
];

export const seedComments: Comment[] = [
  { id: 'comment-1', postId: 'first-partner', author: '海盐小岛', body: '我也是先从喜欢的伙伴开始！把使用场景说清楚，比只问强不强更容易得到建议。', createdAt: '2026-10-27T04:00:00Z' },
  { id: 'comment-2', postId: 'little-garden', author: '午后的云', body: '喜欢这种慢慢布置的感觉，给伙伴留一点散步的地方。', createdAt: '2026-10-27T04:10:00Z' },
];

export function initialState(): CampState {
  return { version: 1, nickname: '营地冒险家', avatar: 'leaf', favorites: [], liked: [], following: [], posts: [], comments: [], applications: [], notifications: [
    { id: 'welcome', title: '欢迎来到噜咪营地', body: '从喜欢的伙伴出发，找到资料、经验和同好。也别忘了看看营地公约。', href: '/about', createdAt: '2026-10-27T00:00:00Z', read: false },
  ] };
}

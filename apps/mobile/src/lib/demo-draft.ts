import { postTypes } from '../data';
import type { PetId, PostType } from '../data';
import { knownPets } from './camp';

// This is the existing local demo format, not the future cloud draft contract.
export interface DemoDraft {
  type: PostType;
  title: string;
  body: string;
  pet: PetId;
  tags: string;
  images: string[];
}

export type DemoDraftOptions = Partial<Pick<DemoDraft, 'type' | 'title' | 'pet'>>;

export function decodeDemoDraft(raw: string | null, options: DemoDraftOptions = {}): DemoDraft {
  let draft: Partial<DemoDraft> = {};
  try {
    const saved: unknown = JSON.parse(raw ?? 'null');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) draft = saved;
  } catch { /* Invalid local drafts must not block opening the editor. */ }
  return {
    type: options.type ?? (typeof draft.type === 'string' && Object.hasOwn(postTypes, draft.type) ? draft.type : 'chat'),
    title: options.title ?? (typeof draft.title === 'string' ? draft.title.slice(0, 60) : ''),
    body: typeof draft.body === 'string' ? draft.body.slice(0, 10000) : '',
    pet: options.pet ?? (knownPets.includes(draft.pet!) ? draft.pet! : 'leaf'),
    tags: typeof draft.tags === 'string' ? draft.tags.slice(0, 80) : '',
    images: Array.isArray(draft.images) ? draft.images.filter((x): x is string => typeof x === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(x)).slice(0, 3) : [],
  };
}

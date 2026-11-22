import { createContext, useContext } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { CampState, PetId, Post, PostType } from './data';
import type { DemoCampAdapter } from './adapters/demo-camp';

export interface ComposerOptions { type?: PostType; pet?: PetId; title?: string; }
export interface CampContextValue {
  persistence: DemoCampAdapter;
  state: CampState;
  setState: Dispatch<SetStateAction<CampState>>;
  posts: Post[];
  notify: (message: string) => void;
  compose: (options?: ComposerOptions) => void;
  apply: (teamId: string) => void;
  editProfile: () => void;
  favorite: (key: string) => void;
  like: (postId: string) => void;
  follow: (authorId: string) => void;
}
export const CampContext = createContext<CampContextValue | null>(null);
export function useCamp() {
  const value = useContext(CampContext);
  if (!value) throw new Error('Camp provider is missing');
  return value;
}

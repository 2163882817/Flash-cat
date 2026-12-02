import type {QuestionRevisionDraft} from '../lib/question-revision-draft';
import type { CampState } from '../data';
import { decodeState } from '../lib/camp';
import { decodeDemoDraft } from '../lib/demo-draft';
import type { DemoDraft, DemoDraftOptions } from '../lib/demo-draft';
import type {QuestionDraft} from '../lib/question-draft';

// Keep these legacy keys so existing browser data remains readable.
export const DEMO_STATE_KEY = 'lumi-camp:v1';
export const DEMO_DRAFT_KEY = 'lumi-camp:draft:v1';

export type DemoStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type StorageFailure = { ok: false; code: 'DEMO_READ_FAILED' | 'DEMO_WRITE_FAILED' | 'DEMO_REMOVE_FAILED' };
export type DemoWriteResult = { ok: true } | StorageFailure;
export type DemoReadResult<T> = ({ ok: true } | StorageFailure) & { value: T };

// Synchronous browser persistence only. A remote API must use its own request
// contract and must never silently fall back to this demo adapter.
export interface DemoCampAdapter {
  loadRevisionDraft?(postId:string):DemoReadResult<QuestionRevisionDraft|null>;
  saveRevisionDraft?(draft:QuestionRevisionDraft):DemoWriteResult;
  clearRevisionDraft?(postId:string):DemoWriteResult;
  loadPostDraft?():DemoReadResult<QuestionDraft>;
  savePostDraft?(draft:QuestionDraft):DemoWriteResult;
  clearPostDraft?():DemoWriteResult;
  loadQuestionDraft?():DemoReadResult<QuestionDraft>;
  saveQuestionDraft?(draft:QuestionDraft):DemoWriteResult;
  clearQuestionDraft?():DemoWriteResult;
  readonly mode: 'demo' | 'account-local';
  readonly scopeKey?: string;
  isActive?(): boolean;
  onDeactivate?(save: () => void): () => void;
  hasGuestDraft?(): boolean;
  importGuestDraft?(): DemoReadResult<DemoDraft>;
  loadState(): DemoReadResult<CampState>;
  saveState(state: CampState): DemoWriteResult;
  loadDraft(options?: DemoDraftOptions): DemoReadResult<DemoDraft>;
  saveDraft(draft: DemoDraft): DemoWriteResult;
  clearDraft(): DemoWriteResult;
}

export function createDemoCampAdapter(getStorage: () => DemoStorage): DemoCampAdapter {
  function load<T>(key: string, decode: (raw: string | null) => T): DemoReadResult<T> {
    try { return { ok: true, value: decode(getStorage().getItem(key)) }; }
    catch { return { ok: false, code: 'DEMO_READ_FAILED', value: decode(null) }; }
  }

  function save(key: string, value: unknown): DemoWriteResult {
    try { getStorage().setItem(key, JSON.stringify(value)); return { ok: true }; }
    catch { return { ok: false, code: 'DEMO_WRITE_FAILED' }; }
  }

  return {
    mode: 'demo',
    loadState: () => load(DEMO_STATE_KEY, decodeState),
    saveState: state => save(DEMO_STATE_KEY, state),
    loadDraft: (options = {}) => load(DEMO_DRAFT_KEY, raw => decodeDemoDraft(raw, options)),
    saveDraft: draft => save(DEMO_DRAFT_KEY, draft),
    clearDraft() {
      try { getStorage().removeItem(DEMO_DRAFT_KEY); return { ok: true }; }
      catch { return { ok: false, code: 'DEMO_REMOVE_FAILED' }; }
    },
  };
}

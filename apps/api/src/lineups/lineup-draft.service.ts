import {HttpException} from '@nestjs/common';
import {ContractValidationError, decodeGameplayRulesetDefinition, decodeIfMatch, decodeLineupDraftWrite, decodeObjectId, decodeRulesetSlotSelections} from '@lumi/contracts';
import type {LineupDraftSummary, LineupDraftWrite, LineupEditorRule, SavedLineupDraft} from '@lumi/contracts';
import {GameplayRulesetError, validateCurrentRulesetSlots} from '@lumi/database';
import type {DatabaseSqlClient} from '@lumi/database';
import {publicCatalogFrom, publicQuestionFrom} from '@lumi/server-domain/public-visibility';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import {lineupReviewSelect, lineupSubmission} from './lineup-review-rows.js';
import type {LineupReviewRow} from './lineup-review-rows.js';
import {readLineupAttribution} from './lineup-attribution.js';
import type {LineupOriginRow} from './lineup-attribution.js';
import {PublicLineupService} from './public-lineup.js';

type DraftRow = LineupOriginRow & {
  id: string;
  version: number;
  payload: LineupDraftWrite;
  catalog_publications: Record<string, string>;
  updated_at: string | Date;
};

const fields = 'id,version,payload,catalog_publications,updated_at,source_revision_id,original_revision_id';
const readDraft = `SELECT ${fields} FROM lineup_drafts WHERE owner_id=$1 AND id=$2`;
const fail = (status: number): never => { throw new HttpException('阵容草稿请求未完成', status); };

function draftId(value: unknown) {
  try { return decodeObjectId(value); } catch { return fail(404); }
}

async function dto(tx: DatabaseSqlClient, row: DraftRow, owner: string): Promise<SavedLineupDraft> {
  return {
    id: row.id, version: row.version, payload: row.payload,
    catalogPublications: row.catalog_publications, updatedAt: new Date(row.updated_at).toISOString(),
    ...await readLineupAttribution(tx, row, owner),
  };
}

export class LineupDraftService {
  constructor(private readonly db: AuthDatabase, private readonly auth: EmailAuthService) {}

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  async #owner<T>(cookie: string | undefined, expected: unknown, run: (tx: DatabaseSqlClient, owner: string) => Promise<T>, sourceLineup?: string) {
    let owner: string;
    try { owner = decodeObjectId(expected); } catch { return fail(400); }
    const raw = this.auth.readCookie(cookie, 'lumi_session');
    const initial = await this.auth.session(raw);
    if (!initial) return fail(401);
    if (initial.id !== owner) return fail(412);
    const source = sourceLineup ? await this.db.query('SELECT author_id FROM lineups WHERE id=$1', [sourceLineup]) : null;
    const author = (source?.rows[0] as {author_id: string} | undefined)?.author_id;
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [author ? [owner, author] : [owner]]);
      const current = await this.auth.session(raw, tx, true);
      if (!current) return fail(401);
      if (current.id !== owner) return fail(412);
      return run(tx, owner);
    });
  }

  editorOptions(cookie: string | undefined, expected: unknown) {
    return this.#owner(cookie, expected, async (tx) => {
      const result = await tx.query(`SELECT DISTINCT ON (gameplay_id) id,version,definition
        FROM gameplay_rulesets ORDER BY gameplay_id,version DESC`, []);
      const rules = (result.rows as {id: string; version: number; definition: unknown}[]).map(row =>
        ({...row, definition: decodeGameplayRulesetDefinition(row.definition)}));
      const entries = new Set<string>();
      for (const {definition} of rules) {
        for (const slot of definition.slots) {
          for (const character of slot.allowedCharacters) {
            if (character.formId === null) entries.add(character.entryId);
          }
        }
      }
      const published = entries.size ? await tx.query(`SELECT e.id,s.payload->>'name' AS name
        ${publicCatalogFrom} WHERE e.id=ANY($1::uuid[])`, [[...entries]]) : {rows: []};
      const names = new Map((published.rows as {id: string; name: string}[]).map(row => [row.id, row.name]));

      const items: LineupEditorRule[] = rules.map(({id, version, definition}) => ({
        id, version, gameplayId: definition.gameplayId, gameVersion: definition.gameVersion,
        buildFields: definition.buildFields,
        slots: definition.slots.map(({key, label, required, allowedCharacters}) => ({
          key, label, required,
          characters: allowedCharacters.flatMap(({entryId, formId}) => {
            const name = formId === null ? names.get(entryId) : undefined;
            return name ? [{entryId, name}] : [];
          }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
        })),
      }));
      return {items};
    });
  }

  list(cookie: string | undefined, expected: unknown) {
    return this.#owner(cookie, expected, async (tx, owner) => {
      const result = await tx.query(`SELECT id,version,ruleset_id AS "rulesetId",payload->>'title' AS title,
        payload->>'gameplayId' AS "gameplayId",updated_at FROM lineup_drafts WHERE owner_id=$1 ORDER BY updated_at DESC,id`, [owner]);
      return {items: (result.rows as (Omit<LineupDraftSummary, 'updatedAt'> & {updated_at: Date | string})[]).map(({updated_at, ...row}) =>
          ({...row, updatedAt: new Date(updated_at).toISOString()}))};
    });
  }

  read(cookie: string | undefined, expected: unknown, value: unknown) {
    const id = draftId(value);
    return this.#owner(cookie, expected, async (tx, owner) => {
      const result = await tx.query(readDraft, [owner, id]);
      return result.rows.length ? dto(tx, result.rows[0] as DraftRow, owner) : fail(404);
    });
  }

  save(cookie: string | undefined, expected: unknown, value: unknown, body: unknown, ifMatch: unknown, ifNoneMatch: unknown) {
    const id = draftId(value);
    let input: LineupDraftWrite;
    let base: number;
    let forkOf: string | undefined;
    try {
      base = ifNoneMatch === '*' && ifMatch === undefined ? 0 : ifNoneMatch === undefined ? decodeIfMatch(ifMatch) : NaN;
      if (!Number.isSafeInteger(base) || base >= 2147483646) return fail(400);
      if (body && typeof body === 'object' && Object.hasOwn(body, 'forkOf')) {
        if (base !== 0 || Array.isArray(body)) return fail(400);
        const {forkOf: from, ...payload} = body as Record<string, unknown>;
        forkOf = decodeObjectId(from);
        input = decodeLineupDraftWrite(payload);
      } else input = decodeLineupDraftWrite(body);
    } catch { return fail(400); }

    return this.#owner(cookie, expected, async (tx, owner) => {
      const existing = await tx.query(readDraft, [owner, id]);
      const current = existing.rows[0] as DraftRow | undefined;
      if (base > 0 && !current) return fail(404);
      if (current && current.version !== base) return fail(409);
      if (!current) await this.#checkNew(tx, owner, id);
      const parent = forkOf ? (await tx.query(readDraft, [owner, forkOf])).rows[0] as DraftRow | undefined : undefined;
      if (forkOf && !parent?.source_revision_id) return fail(404);

      const catalog = await this.#validate(tx, owner, input);
      const payload = JSON.stringify(input);
      const publications = JSON.stringify(catalog);
      const result = base === 0
        ? await tx.query(`INSERT INTO lineup_drafts(id,owner_id,ruleset_id,payload,catalog_publications,source_revision_id,original_revision_id)
            VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING ${fields}`,
          [id, owner, input.rulesetId, payload, publications, parent?.source_revision_id ?? null, parent?.original_revision_id ?? null])
        : await tx.query(`UPDATE lineup_drafts SET ruleset_id=$3,payload=$4,catalog_publications=$5,version=version+1,updated_at=clock_timestamp()
            WHERE id=$1 AND owner_id=$2 AND version=$6 RETURNING ${fields}`, [id, owner, input.rulesetId, payload, publications, base]);
      return result.rows.length ? dto(tx, result.rows[0] as DraftRow, owner) : fail(base === 0 ? 404 : 409);
    });
  }

  async #checkNew(tx: DatabaseSqlClient, owner: string, id: string) {
    const used = await tx.query('SELECT author_id FROM lineups WHERE id=$1', [id]);
    if (used.rows.length) return fail((used.rows[0] as {author_id: string}).author_id === owner ? 409 : 404);
    const count = await tx.query('SELECT count(*)::int AS count FROM lineup_drafts WHERE owner_id=$1', [owner]);
    if ((count.rows[0] as {count: number}).count >= 100) return fail(429);
  }

  copy(cookie: string | undefined, expected: unknown, value: unknown, body: unknown) {
    const id = draftId(value);
    let lineup: string, revision: string;
    try {
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2) return fail(400);
      const input = body as Record<string, unknown>;
      lineup = decodeObjectId(input.lineupId);
      revision = decodeObjectId(input.revisionId);
    } catch { return fail(400); }

    return this.#owner(cookie, expected, async (tx, owner) => {
      const existing = (await tx.query(readDraft, [owner, id])).rows[0] as DraftRow | undefined;
      if (existing) {
        const prior = await tx.query('SELECT id FROM lineup_revisions WHERE id=$1 AND lineup_id=$2', [existing.source_revision_id, lineup]);
        return existing.source_revision_id === revision && prior.rows.length ? dto(tx, existing, owner) : fail(409);
      }
      await this.#checkNew(tx, owner, id);
      const found = await tx.query(`${lineupReviewSelect} WHERE l.id=$1 AND r.id=$2 AND d.state='APPROVED'
        AND NOT EXISTS(SELECT 1 FROM lineup_revision_hides h WHERE h.revision_id=r.id)
        AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$3 AND b.blocked_id=l.author_id)
          OR (b.blocked_id=$3 AND b.blocker_id=l.author_id))`, [lineup, revision, owner]);
      const source = found.rows[0] as LineupReviewRow | undefined;
      if (!source) return fail(404);
      const visible = await new PublicLineupService(tx).read(lineup, {revision});
      const pins = Object.fromEntries([...visible.slots, ...visible.alternatives].flatMap(slot => slot.character
        ? [[slot.character.entryId, slot.character.publicationId]] : []));
      const payload = decodeLineupDraftWrite(source.payload);
      const slots = payload.slots.filter(slot => Object.hasOwn(pins, slot.entryId));
      const keys = new Set(slots.map(slot => slot.slotKey));
      const alternatives = payload.alternatives.filter(slot => keys.has(slot.slotKey) && Object.hasOwn(pins, slot.entryId));
      let relatedPostId = visible.relatedPost?.id ?? null;
      if (relatedPostId) {
        const blocked = await tx.query(`SELECT 1 FROM posts p JOIN blocks b
          ON (b.blocker_id=$2 AND b.blocked_id=p.author_id) OR (b.blocked_id=$2 AND b.blocker_id=p.author_id)
          WHERE p.id=$1 LIMIT 1`, [relatedPostId, owner]);
        if (blocked.rows.length) relatedPostId = null;
      }
      const used = Object.fromEntries([...slots, ...alternatives].map(slot => [slot.entryId, pins[slot.entryId]]));
      const result = await tx.query(`INSERT INTO lineup_drafts(id,owner_id,ruleset_id,payload,catalog_publications,source_revision_id,original_revision_id)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING ${fields}`,
      [id, owner, payload.rulesetId, JSON.stringify({...payload, slots, alternatives, relatedPostId}), JSON.stringify(used),
        revision, source.original_revision_id ?? revision]);
      return result.rows.length ? dto(tx, result.rows[0] as DraftRow, owner) : fail(404);
    }, lineup);
  }

  submission(cookie: string | undefined, expected: unknown, value: unknown) {
    const id = draftId(value);
    return this.#owner(cookie, expected, async (tx, owner) => {
      const result = await tx.query(lineupReviewSelect + ' WHERE l.id=$1 AND l.author_id=$2 ORDER BY r.revision_no DESC LIMIT 1', [id, owner]);
      return result.rows.length ? lineupSubmission(result.rows[0] as LineupReviewRow) : fail(404);
    });
  }

  submit(cookie: string | undefined, expected: unknown, value: unknown, ifMatch: unknown) {
    const id = draftId(value);
    let version: number;
    try { version = decodeIfMatch(ifMatch); } catch { return fail(400); }
    if (version > 2147483646) return fail(400);
    return this.#owner(cookie, expected, async (tx, owner) => {
      const history = await tx.query(lineupReviewSelect +
        ' WHERE l.id=$1 AND l.author_id=$2 AND r.draft_version=$3', [id, owner, version]);
      if (history.rows.length) return lineupSubmission(history.rows[0] as LineupReviewRow);

      const existing = await tx.query(readDraft, [owner, id]);
      const draft = existing.rows[0] as DraftRow | undefined;
      if (!draft) return fail(404);
      if (draft.version !== version) return fail(409);
      const latest = await tx.query(lineupReviewSelect +
        ' WHERE l.id=$1 AND l.author_id=$2 ORDER BY r.revision_no DESC LIMIT 1', [id, owner]);
      const last = latest.rows[0] as LineupReviewRow | undefined;
      if (last && (!last.state || last.draft_version >= version)) return fail(409);

      const input = decodeLineupDraftWrite(draft.payload);
      const liveCatalog = await this.#validate(tx, owner, input);
      if (Object.keys(liveCatalog).length !== Object.keys(draft.catalog_publications).length ||
          Object.entries(liveCatalog).some(([entryId, publication]) => draft.catalog_publications[entryId] !== publication)) return fail(409);

      if (!last) await tx.query('INSERT INTO lineups(id,author_id) VALUES($1,$2)', [id, owner]);
      const result = await tx.query(`INSERT INTO lineup_revisions(lineup_id,revision_no,draft_version,ruleset_id,payload,catalog_publications,source_revision_id,original_revision_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [id, (last?.revision_no ?? 0) + 1, version, input.rulesetId, JSON.stringify(input), JSON.stringify(draft.catalog_publications),
        draft.source_revision_id, draft.original_revision_id]);
      return lineupSubmission({...result.rows[0] as LineupReviewRow, state: null, reason: null});
    });
  }

  async #validate(tx: DatabaseSqlClient, owner: string, input: LineupDraftWrite) {
    const withoutNotes = ({slotKey, entryId, formId, build}: LineupDraftWrite['slots'][number]) => ({slotKey, entryId, formId, build});
    try {
      const {ruleset, slots} = await validateCurrentRulesetSlots(tx, {...input, slots: input.slots.map(withoutNotes)});
      if (input.gameVersion !== ruleset.definition.gameVersion) return fail(422);
      for (const alternative of input.alternatives) {
        if (!slots.some(slot => slot.slotKey === alternative.slotKey)) return fail(422);
        decodeRulesetSlotSelections(ruleset.definition, slots.map(slot =>
          slot.slotKey === alternative.slotKey ? withoutNotes(alternative) : slot));
      }
    } catch (error) {
      if (error instanceof GameplayRulesetError) return fail(409);
      if (error instanceof ContractValidationError) return fail(422);
      throw error;
    }

    const selections = [...input.slots, ...input.alternatives];
    // The public catalog has no verified entry-to-form IDs yet.
    if (selections.some(slot => slot.formId !== null)) return fail(422);
    const entries = [...new Set(selections.map(slot => slot.entryId))];
    const result = await tx.query(`SELECT e.id,p.id AS publication_id ${publicCatalogFrom} WHERE e.id=ANY($1::uuid[])`, [entries]);
    if (result.rows.length !== entries.length) return fail(422);

    if (input.relatedPostId) {
      const post = await tx.query(`SELECT p.id ${publicQuestionFrom} AND p.id=$1
        AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$2 AND b.blocked_id=p.author_id)
          OR (b.blocker_id=p.author_id AND b.blocked_id=$2)) LIMIT 1`, [input.relatedPostId, owner]);
      if (!post.rows.length) return fail(422);
    }
    return Object.fromEntries((result.rows as {id: string; publication_id: string}[]).map(row => [row.id, row.publication_id]));
  }

  remove(cookie: string | undefined, expected: unknown, value: unknown, ifMatch: unknown) {
    const id = draftId(value);
    let base: number;
    try { base = decodeIfMatch(ifMatch); } catch { return fail(400); }
    return this.#owner(cookie, expected, async (tx, owner) => {
      const existing = await tx.query(readDraft, [owner, id]);
      const current = existing.rows[0] as DraftRow | undefined;
      if (!current) return fail(404);
      if (current.version !== base) return fail(409);
      await tx.query('DELETE FROM lineup_drafts WHERE owner_id=$1 AND id=$2', [owner, id]);
      return {deleted: true};
    });
  }
}

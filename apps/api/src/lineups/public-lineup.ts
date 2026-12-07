import {Controller, Get, HttpException, Inject, Module, Param, Query} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import {decodeGameplayRulesetDefinition, decodeLineupDraftWrite, decodeObjectId} from '@lumi/contracts';
import type {LineupDraftWrite, PublicLineupDetail, PublicLineupPage, PublicLineupSlot, PublicLineupSummary} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {readLineupAttribution} from './lineup-attribution.js';
import type {LineupOriginRow} from './lineup-attribution.js';
import {publicQuestionFrom, approvedLineupFrom as approved, publicLineupRoots as roots,
  currentPublicLineup as current} from '@lumi/server-domain/public-visibility';

type SummaryRow = {
  lineup_id: string; id: string; revision_no: number; title: string; gameplay_id: string;
  game_version: string | null; published_at: Date | string;
};
type DetailRow = SummaryRow & LineupOriginRow & {
  payload: unknown; catalog_publications: Record<string, string>;
  current_revision_id: string; definition: unknown; ruleset_version: number;
};
type Character = NonNullable<PublicLineupSlot['character']>;
const size = 20;
const fail = (status: 400 | 404): never => { throw new HttpException('阵容或修订暂不可用', status); };
const uuid = (value: unknown, status: 400 | 404) => {
  try { return decodeObjectId(value); } catch { return fail(status); }
};

const fields = (alias: 'r' | 'head') => `${alias}.lineup_id,${alias}.id,${alias}.revision_no,
  ${alias}.payload->>'title' AS title,${alias}.payload->>'gameplayId' AS gameplay_id,${alias}.payload->>'gameVersion' AS game_version`;

function summary(row: SummaryRow): PublicLineupSummary {
  return {id: row.lineup_id, revisionId: row.id, revision: row.revision_no, title: row.title,
    gameplayId: row.gameplay_id, gameVersion: row.game_version, publishedAt: new Date(row.published_at).toISOString()};
}

export {roots as publicLineupRoots, current as currentPublicLineup, fields as publicLineupFields,
  summary as publicLineupSummary};
export type {SummaryRow as PublicLineupSummaryRow};

function page(rows: SummaryRow[], cursor: (row: SummaryRow) => string): PublicLineupPage {
  const items = rows.slice(0, size);
  return {items: items.map(summary), nextCursor: rows.length > size ? cursor(items.at(-1)!) : null};
}

export class PublicLineupService {
  constructor(private readonly db: DatabaseSqlClient) {}

  async list(query: Record<string, unknown> = {}) {
    if (Object.keys(query).some(key => key !== 'after')) return fail(400);
    const after = query.after === undefined ? null : uuid(query.after, 400);
    const result = await this.db.query(`SELECT ${fields('head')},head.published_at ${roots} ${current}
      WHERE ($1::uuid IS NULL OR l.id>$1) ORDER BY l.id LIMIT $2`, [after, size + 1]);
    return page(result.rows as SummaryRow[], row => row.lineup_id);
  }

  async history(value: unknown, query: Record<string, unknown> = {}) {
    const id = uuid(value, 404);
    if (Object.keys(query).some(key => key !== 'before')) return fail(400);
    const raw = query.before;
    if (raw !== undefined && (typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw) || Number(raw) > 2147483647)) return fail(400);
    const result = await this.db.query(`SELECT versions.* ${roots} ${current}
      LEFT JOIN LATERAL (SELECT ${fields('r')},d.decided_at AS published_at ${approved}
        WHERE r.lineup_id=l.id AND ($2::int IS NULL OR r.revision_no<$2)
        ORDER BY r.revision_no DESC LIMIT $3) versions ON true
      WHERE l.id=$1 ORDER BY versions.revision_no DESC`, [id, raw === undefined ? null : Number(raw), size + 1]);
    if (!result.rows.length) return fail(404);
    return page((result.rows as SummaryRow[]).filter(row => row.id !== null), row => String(row.revision_no));
  }

  async read(value: unknown, query: Record<string, unknown> = {}): Promise<PublicLineupDetail> {
    const id = uuid(value, 404);
    if (Object.keys(query).some(key => key !== 'revision')) return fail(400);
    const revision = query.revision === undefined ? null : uuid(query.revision, 404);
    const result = await this.db.query(`SELECT ${fields('r')},d.decided_at AS published_at,r.payload,r.catalog_publications,
        r.source_revision_id,r.original_revision_id,
        head.id AS current_revision_id,g.version AS ruleset_version,g.definition
      ${roots} ${current}
      JOIN lineup_revisions r ON r.lineup_id=l.id AND r.id=COALESCE($2::uuid,head.id)
      JOIN lineup_review_decisions d ON d.revision_id=r.id AND d.state='APPROVED'
      AND NOT EXISTS(SELECT 1 FROM lineup_revision_hides h WHERE h.revision_id=r.id)
      JOIN gameplay_rulesets g ON g.id=r.ruleset_id WHERE l.id=$1`, [id, revision]);
    const row = result.rows[0] as DetailRow | undefined;
    if (!row) return fail(404);
    const rules = decodeGameplayRulesetDefinition(row.definition);
    const draft = decodeLineupDraftWrite(row.payload);
    const characters = await this.#characters(row.catalog_publications);
    const slot = (key: string, label: string, selection: LineupDraftWrite['slots'][number] | undefined): PublicLineupSlot => {
      const character = selection ? characters.get(selection.entryId) ?? null : null;
      const unavailable = Boolean(selection && !character);
      return {key, label, character, unavailable,
        build: selection && !unavailable ? rules.buildFields.flatMap(field => {
          const value = selection.build[field.key];
          return value === undefined ? [] : [{label: field.label, value}];
        }) : [],
        notes: unavailable ? '' : selection?.notes ?? ''};
    };
    const selections = new Map(draft.slots.map(selection => [selection.slotKey, selection]));
    const labels = new Map(rules.slots.map(spec => [spec.key, spec.label]));
    const linked = draft.relatedPostId ? await this.db.query(`SELECT p.id,r.title ${publicQuestionFrom} AND p.id=$1`, [draft.relatedPostId]) : null;
    const relatedPost = (linked?.rows[0] as PublicLineupDetail['relatedPost'] | undefined) ?? null;
    return {...summary(row), ...await readLineupAttribution(this.db, row),
      currentRevisionId: row.current_revision_id, rulesetVersion: row.ruleset_version,
      conditions: {season: draft.season, stage: draft.stage, investment: draft.investment,
        investmentNotes: draft.investmentNotes, limitations: draft.limitations, testingNotes: draft.testingNotes},
      strategy: draft.strategy, sequence: draft.sequence,
      slots: rules.slots.map(spec => slot(spec.key, spec.label, selections.get(spec.key))),
      alternatives: draft.alternatives.map(selection => slot(selection.slotKey, labels.get(selection.slotKey) ?? selection.slotKey, selection)),
      relatedPost, relatedPostUnavailable: Boolean(draft.relatedPostId && !relatedPost)};
  }

  async #characters(pinned: Record<string, string>) {
    const result = new Map<string, Character>();
    const ids = Object.keys(pinned);
    if (!ids.length) return result;
    // A pinned publication stays readable only while reachable from the currently public head.
    const found = await this.db.query(`WITH RECURSIVE chain(entry_id,id,previous_publication_id,submission_id) AS (
      SELECT p.entry_id,p.id,p.previous_publication_id,p.submission_id
        FROM catalog_entries e JOIN catalog_publications p ON p.id=e.published_publication_id AND p.entry_id=e.id
        WHERE e.id=ANY($1::uuid[])
      UNION
      SELECT p.entry_id,p.id,p.previous_publication_id,p.submission_id FROM chain c
        JOIN catalog_publications p ON p.id=c.previous_publication_id AND p.entry_id=c.entry_id
        WHERE c.id::text IS DISTINCT FROM $2::jsonb->>c.entry_id::text
    )
    SELECT c.entry_id,c.id,s.payload->>'name' AS name FROM chain c
      JOIN catalog_edit_submissions s ON s.id=c.submission_id AND s.entry_id=c.entry_id
      WHERE c.id::text=$2::jsonb->>c.entry_id::text`, [ids, JSON.stringify(pinned)]);
    for (const row of found.rows as {entry_id: string; id: string; name: string}[]) {
      result.set(row.entry_id, {entryId: row.entry_id, publicationId: row.id, name: row.name});
    }
    return result;
  }
}

@Controller('lineups')
class PublicLineupController {
  constructor(@Inject(PublicLineupService) private readonly service: PublicLineupService) {}
  @Get()
  list(@Query() query: Record<string, unknown>) { return this.service.list(query); }

  @Get(':id/history')
  history(@Param('id') id: string, @Query() query: Record<string, unknown>) { return this.service.history(id, query); }

  @Get(':id')
  read(@Param('id') id: string, @Query() query: Record<string, unknown>) { return this.service.read(id, query); }
}

@Module({})
export class PublicLineupModule {
  static configure(service?: PublicLineupService): DynamicModule {
    return service ? {module: PublicLineupModule, controllers: [PublicLineupController],
      providers: [{provide: PublicLineupService, useValue: service}]} : {module: PublicLineupModule};
  }
}

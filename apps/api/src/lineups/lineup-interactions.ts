import {Body, Controller, Get, HttpException, Inject, Module, Param, Put, Query, Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {decodeLineupBookmarkInput, decodeObjectId} from '@lumi/contracts';
import type {LineupBookmarkPage, LineupBookmarkState, LineupHelpfulState, LineupInteractionState} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import {currentPublicLineup, publicLineupFields, publicLineupRoots, publicLineupSummary} from './public-lineup.js';
import type {PublicLineupSummaryRow} from './public-lineup.js';

type Row = {bookmarked: boolean; bookmark_version: number; helpful: boolean};
type Target = {id: string; author: string};
const fail = (status: number): never => { throw new HttpException('阵容互动请求未完成', status); };
const uuid = (value: unknown, status = 400) => {
  try { return decodeObjectId(value); } catch { return fail(status); }
};
const bookmarkState = (row?: Row): LineupBookmarkState =>
  ({active: row?.bookmarked ?? false, version: row?.bookmark_version ?? 0});

export class LineupInteractionService {
  constructor(private readonly db: AuthDatabase, private readonly auth: EmailAuthService) {}

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  async #account<T>(cookie: string | undefined, expected: unknown, target: string | null,
    run: (tx: DatabaseSqlClient, owner: string) => Promise<T>) {
    const owner = uuid(expected);
    const raw = this.auth.readCookie(cookie, 'lumi_session');
    const initial = await this.auth.session(raw);
    if (!initial) return fail(401);
    if (initial.id !== owner) return fail(412);
    const hint = target ? await this.db.query('SELECT author_id FROM lineups WHERE id=$1', [target]) : {rows: []};
    const author = (hint.rows[0] as {author_id: string} | undefined)?.author_id;
    return this.db.transaction(async tx => {
      const users = [...new Set(author ? [owner, author] : [owner])].sort();
      await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [users]);
      const current = await this.auth.session(raw, tx, true);
      if (!current) return fail(401);
      if (current.id !== owner) return fail(412);
      return run(tx, owner);
    });
  }

  async #target(tx: DatabaseSqlClient, id: string, owner?: string): Promise<Target> {
    const result = await tx.query(`SELECT l.author_id, EXISTS(SELECT 1 FROM blocks b
      WHERE (b.blocker_id=$2 AND b.blocked_id=l.author_id) OR (b.blocked_id=$2 AND b.blocker_id=l.author_id)) AS blocked
      ${publicLineupRoots} ${currentPublicLineup} WHERE l.id=$1`, [id, owner ?? null]);
    const row = result.rows[0] as {author_id: string; blocked: boolean} | undefined;
    if (!row) return fail(404);
    if (row.blocked) return fail(403);
    return {id, author: row.author_id};
  }

  async #own(tx: DatabaseSqlClient, id: string, owner: string) {
    const result = await tx.query('SELECT bookmarked,bookmark_version,helpful FROM lineup_interactions WHERE owner_id=$1 AND lineup_id=$2', [owner, id]);
    return result.rows[0] as Row | undefined;
  }

  async #helpful(tx: DatabaseSqlClient, target: Target, owner?: string, marked = false): Promise<LineupHelpfulState> {
    const result = await tx.query(`SELECT count(*)::int AS count FROM lineup_interactions i JOIN users u ON u.id=i.owner_id
      WHERE i.lineup_id=$1 AND i.helpful AND i.owner_id<>$2 AND u.status='ACTIVE' AND u.deleted_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=i.owner_id AND b.blocked_id=$2)
       OR (b.blocker_id=$2 AND b.blocked_id=i.owner_id))`, [target.id, target.author]);
    return {count: (result.rows[0] as {count: number}).count, marked, canMark: !!owner && owner !== target.author && !marked};
  }

  async read(value: unknown, cookie?: string, expected?: unknown): Promise<LineupInteractionState> {
    const id = uuid(value, 404);
    if (expected === undefined) {
      const target = await this.#target(this.db, id);
      return {bookmark: bookmarkState(), helpful: await this.#helpful(this.db, target)};
    }
    return this.#account(cookie, expected, id, async (tx, owner) => {
      const target = await this.#target(tx, id, owner);
      const own = await this.#own(tx, id, owner);
      return {bookmark: bookmarkState(own), helpful: await this.#helpful(tx, target, owner, own?.helpful)};
    });
  }

  async bookmark(value: unknown, cookie: string | undefined, expected: unknown, body: unknown) {
    const id = uuid(value, 404);
    let input: ReturnType<typeof decodeLineupBookmarkInput>;
    try { input = decodeLineupBookmarkInput(body); } catch { return fail(400); }
    return this.#account(cookie, expected, id, async (tx, owner) => {
      const state = bookmarkState(await this.#own(tx, id, owner));
      // A private placeholder can always be removed by its owner.
      if (input.active || state.version === 0) await this.#target(tx, id, owner);
      if (state.active === input.active && (input.expectedVersion === state.version || input.expectedVersion === state.version - 1)) return state;
      if (input.expectedVersion !== state.version || state.version === 2147483647) return fail(409);
      const result = await tx.query(`INSERT INTO lineup_interactions(owner_id,lineup_id,bookmarked,bookmark_version)
        VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,lineup_id) DO UPDATE
        SET bookmarked=EXCLUDED.bookmarked,bookmark_version=EXCLUDED.bookmark_version RETURNING bookmarked,bookmark_version,helpful`,
      [owner, id, input.active, state.version + 1]);
      return bookmarkState(result.rows[0] as Row);
    });
  }

  markHelpful(value: unknown, cookie: string | undefined, expected: unknown) {
    const id = uuid(value, 404);
    return this.#account(cookie, expected, id, async (tx, owner) => {
      const target = await this.#target(tx, id, owner);
      if (owner === target.author) return fail(403);
      await tx.query(`INSERT INTO lineup_interactions(owner_id,lineup_id,helpful) VALUES($1,$2,true)
        ON CONFLICT(owner_id,lineup_id) DO UPDATE SET helpful=true WHERE NOT lineup_interactions.helpful`, [owner, id]);
      return this.#helpful(tx, target, owner, true);
    });
  }

  list(cookie: string | undefined, expected: unknown, query: Record<string, unknown> = {}): Promise<LineupBookmarkPage> {
    if (Object.keys(query).some(key => key !== 'after')) return fail(400);
    const after = query.after === undefined ? null : uuid(query.after);
    return this.#account(cookie, expected, null, async (tx, owner) => {
      const result = await tx.query(`SELECT i.lineup_id AS saved_id,i.bookmark_version,visible.*
        FROM lineup_interactions i LEFT JOIN LATERAL (
          SELECT ${publicLineupFields('head')},head.published_at ${publicLineupRoots} ${currentPublicLineup}
          WHERE l.id=i.lineup_id AND NOT EXISTS(SELECT 1 FROM blocks b
            WHERE (b.blocker_id=$1 AND b.blocked_id=l.author_id) OR (b.blocked_id=$1 AND b.blocker_id=l.author_id))
        ) visible ON true
        WHERE i.owner_id=$1 AND i.bookmarked AND ($2::uuid IS NULL OR i.lineup_id>$2)
        ORDER BY i.lineup_id LIMIT 21`, [owner, after]);
      const rows = (result.rows as (PublicLineupSummaryRow & {saved_id: string; bookmark_version: number})[]).slice(0, 20);
      return {items: rows.map(row => ({id: row.saved_id, version: row.bookmark_version,
        lineup: row.id ? publicLineupSummary(row) : null})), nextCursor: result.rows.length > 20 ? rows.at(-1)!.saved_id : null};
    });
  }
}

@Controller('lineups')
class LineupInteractionController {
  constructor(@Inject(LineupInteractionService) private readonly service: LineupInteractionService) {}

  @Get(':id/interactions')
  read(@Param('id') id: string, @Req() request: FastifyRequest) {
    return this.service.read(id, request.headers.cookie, request.headers['x-expected-account']);
  }

  @Put(':id/bookmark')
  bookmark(@Param('id') id: string, @Req() request: FastifyRequest, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.bookmark(id, headers.cookie, headers['x-expected-account'], body);
  }

  @Put(':id/helpful')
  helpful(@Param('id') id: string, @Req() request: FastifyRequest) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.markHelpful(id, headers.cookie, headers['x-expected-account']);
  }
}

@Controller('me/lineup-bookmarks')
class LineupBookmarksController {
  constructor(@Inject(LineupInteractionService) private readonly service: LineupInteractionService) {}

  @Get()
  list(@Req() request: FastifyRequest, @Query() query: Record<string, unknown>) {
    return this.service.list(request.headers.cookie, request.headers['x-expected-account'], query);
  }
}

@Module({})
export class LineupInteractionModule {
  static configure(service?: LineupInteractionService): DynamicModule {
    return service ? {module: LineupInteractionModule, controllers: [LineupInteractionController, LineupBookmarksController],
      providers: [{provide: LineupInteractionService, useValue: service}]} : {module: LineupInteractionModule};
  }
}

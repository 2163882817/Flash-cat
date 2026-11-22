import {Body, Controller, Get, HttpCode, HttpException, Inject, Module, Param, Post, Query, Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {decodeLineupReviewDecision, decodeObjectId} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {lineupReviewFrom, lineupReviewItem, lineupReviewSelect, lineupSubmission} from '../lineups/lineup-review-rows.js';
import type {LineupReviewRow} from '../lineups/lineup-review-rows.js';
import {readLineupAttribution} from '../lineups/lineup-attribution.js';
import {adminLoginName, audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail = (status: number): never => { throw new HttpException('阵容审核请求未完成', status); };
const activeAuthor = `JOIN users u ON u.id=l.author_id WHERE u.status='ACTIVE' AND u.deleted_at IS NULL`;

function uuid(value: unknown, status: 400 | 404) {
  try { return decodeObjectId(value); } catch { return fail(status); }
}

export class AdminLineupReviewService {
  constructor(private readonly db: AuthDatabase, private readonly auth: AdminAuthService) {}

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  async #identity(tx: DatabaseSqlClient, adminId: string, expected: string) {
    const result = await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1', [adminId]);
    if ((result.rows[0] as {login_name: string} | undefined)?.login_name !== expected) return fail(412);
  }

  list(cookie: string | undefined, expected: unknown, after?: unknown) {
    const raw = this.auth.readCookie(cookie);
    const login = adminLoginName(expected);
    const cursor = after === undefined ? null : uuid(after, 400);
    return this.auth.withPermission(raw, 'REVIEW_POSTS', [], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      const result = await tx.query(`SELECT r.id,r.lineup_id,l.author_id,r.revision_no,r.draft_version,r.submitted_at,
        r.payload->>'title' AS title,d.state,d.reason ${lineupReviewFrom} ${activeAuthor}
        AND d.revision_id IS NULL AND ($1::uuid IS NULL OR r.id>$1) ORDER BY r.id LIMIT 21`, [cursor]);
      const rows = (result.rows as (LineupReviewRow & {title: string})[]).slice(0, 20);
      return {items: rows.map(row => ({...lineupSubmission(row), title: row.title, authorId: row.author_id})),
        nextCursor: result.rows.length > 20 ? rows.at(-1)!.id : null};
    });
  }

  read(cookie: string | undefined, expected: unknown, value: unknown) {
    const raw = this.auth.readCookie(cookie);
    const login = adminLoginName(expected);
    const id = uuid(value, 404);
    return this.auth.withPermission(raw, 'REVIEW_POSTS', [], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      const result = await tx.query(lineupReviewSelect + ' ' + activeAuthor + ' AND r.id=$1', [id]);
      if (!result.rows.length) return fail(404);
      const item = lineupReviewItem(result.rows[0] as LineupReviewRow);
      const names = await tx.query(`SELECT p.entry_id,s.payload->>'name' AS name
        FROM catalog_publications p JOIN catalog_edit_submissions s ON s.id=p.submission_id AND s.entry_id=p.entry_id
        WHERE p.id=ANY($1::uuid[])`, [Object.values(item.catalogPublications)]);
      return {...item, ...await readLineupAttribution(tx, result.rows[0] as LineupReviewRow),
        catalogNames: Object.fromEntries((names.rows as {entry_id: string; name: string}[])
        .map(row => [row.entry_id, row.name]))};
    });
  }

  async decide(cookie: string | undefined, expected: unknown, value: unknown, body: unknown, requestId?: string) {
    const raw = this.auth.readCookie(cookie);
    await this.auth.requirePermission(raw, 'REVIEW_POSTS', undefined, requestId);
    const login = adminLoginName(expected);
    const id = uuid(value, 404);
    let input: ReturnType<typeof decodeLineupReviewDecision>;
    try { input = decodeLineupReviewDecision(body); } catch { return fail(400); }
    const source = await this.db.query('SELECT l.author_id FROM lineup_revisions r JOIN lineups l ON l.id=r.lineup_id WHERE r.id=$1', [id]);
    const author = (source.rows[0] as {author_id: string} | undefined)?.author_id;
    return this.auth.withPermission(raw, 'REVIEW_POSTS', author ? [author] : [], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      if (permit.userId === author) return fail(403);
      const result = await tx.query(lineupReviewSelect + ' ' + activeAuthor + ' AND r.id=$1', [id]);
      const row = result.rows[0] as LineupReviewRow | undefined;
      if (!row) return fail(404);
      const state = input.action === 'approve' ? 'APPROVED' : 'REJECTED';
      if (row.state) return row.state === state && row.admin_id === permit.adminId && row.reason === input.reason
        ? lineupReviewItem(row) : fail(409);
      await tx.query('INSERT INTO lineup_review_decisions(revision_id,admin_id,state,reason) VALUES($1,$2,$3,$4)',
        [id, permit.adminId, state, input.reason]);
      await audit(tx, permit.adminId, permit.userId, 'LINEUP_REVIEWED', 'SUCCESS', `阵容修订 ${id} ${state}`,
        requestId, {pendingReview: true}, {pendingReview: false, approved: state === 'APPROVED'});
      return lineupReviewItem({...row, state, reason: input.reason});
    }, requestId);
  }
}

@Controller('lineup-reviews')
class LineupReviewController {
  constructor(@Inject(AdminLineupReviewService) private readonly service: AdminLineupReviewService) {}

  @Get()
  list(@Req() request: FastifyRequest, @Query() query: Record<string, unknown>) {
    if (Object.keys(query).some(key => key !== 'after')) return fail(400);
    return this.service.list(request.headers.cookie, request.headers['x-expected-admin'], query.after);
  }

  @Get(':id')
  read(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.service.read(request.headers.cookie, request.headers['x-expected-admin'], id);
  }

  @Post(':id/decision')
  @HttpCode(200)
  decide(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.decide(headers.cookie, headers['x-expected-admin'], id, body, request.id);
  }
}

@Module({})
export class AdminLineupReviewModule {
  static configure(service?: AdminLineupReviewService): DynamicModule {
    return service ? {
      module: AdminLineupReviewModule, controllers: [LineupReviewController],
      providers: [{provide: AdminLineupReviewService, useValue: service}],
    } : {module: AdminLineupReviewModule};
  }
}

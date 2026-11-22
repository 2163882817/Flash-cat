import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { BadRequestException, HttpException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { decodeObjectId } from '@lumi/contracts';

// Synthetic fixtures only; these strings are not an official reserved number range.
// This channel has no network provider and must never be connected to real SMS.
export const SMS_TEST_FIXTURES = Object.freeze([
  '19900000001', '19900000002', '19900000003', '19900000004', '19900000005',
]);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_SOURCES = 512;
const SOURCE_RULES = Object.freeze([[MINUTE, 10], [HOUR, 20], [DAY, 40]] as const);

export class SmsRateLimitException extends HttpException {
  constructor(readonly retryAfterSeconds: number) { super('请求过于频繁', 429); }
}

interface TestDelivery {
  readonly fixturePhone: string;
  readonly challengeId: string;
  readonly code: string;
  readonly expiresAt: string;
}

interface PendingChallenge {
  readonly challengeId: string;
  readonly expiresAt: number;
  readonly digest: Buffer;
  failures: number;
}

function retryAt(events: readonly number[], now: number, rules: readonly (readonly [number, number])[]) {
  let next = now;
  for (const [window, limit] of rules) {
    const active = events.filter(at => at > now - window);
    if (active.length >= limit) next = Math.max(next, active[active.length - limit] + window);
  }
  return next;
}

export class IsolatedSmsService {
  readonly #sourceKey = randomBytes(32);
  readonly #verificationKey = randomBytes(32);
  readonly #sources = new Map<string, number[]>();
  readonly #phones = new Map<string, number[]>();
  readonly #outbox = new Map<string, TestDelivery>();
  readonly #challenges = new Map<string, PendingChallenge>();
  #lastNow = 0;

  constructor(private readonly clock: () => number = Date.now) {}

  #now() {
    const value = this.clock();
    if (!Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000 - DAY) throw new ServiceUnavailableException();
    // A backwards wall-clock adjustment cannot clear a cooldown or quota.
    return this.#lastNow = Math.max(this.#lastNow, value);
  }

  #prune(now: number) {
    for (const [source, events] of this.#sources) {
      const active = events.filter(at => at > now - DAY);
      if (active.length) this.#sources.set(source, active);
      else this.#sources.delete(source);
    }
    for (const [phone, events] of this.#phones) {
      const active = events.filter(at => at > now - DAY);
      if (active.length) this.#phones.set(phone, active);
      else this.#phones.delete(phone);
    }
    for (const [phone, challenge] of this.#challenges) {
      if (challenge.expiresAt <= now) this.#retire(phone);
    }
  }

  #retire(phone: string) {
    this.#challenges.delete(phone);
    this.#outbox.delete(phone);
  }

  #digest(phone: string, challengeId: string, code: string) {
    return createHmac('sha256', this.#verificationKey).update(JSON.stringify([phone, challengeId, code])).digest();
  }

  #consumeSource(sourceIp: string, now: number) {
    if (typeof sourceIp !== 'string' || !sourceIp || sourceIp.length > 64) throw new ServiceUnavailableException();
    const source = createHmac('sha256', this.#sourceKey).update(sourceIp).digest('hex');
    const events = this.#sources.get(source) ?? [];
    if (!events.length && this.#sources.size >= MAX_SOURCES) throw new ServiceUnavailableException();
    const next = retryAt(events, now, SOURCE_RULES);
    if (next > now) throw new SmsRateLimitException(Math.ceil((next - now) / SECOND));
    events.push(now);
    this.#sources.set(source, events);
  }

  request(body: unknown, sourceIp: string) {
    const now = this.#now();
    this.#prune(now);
    // Parsed requests consume the source budget even when the phone/body or cooldown is invalid.
    this.#consumeSource(sourceIp, now);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !Object.hasOwn(body, 'phone')) throw new BadRequestException();
    const phone = (body as Record<string, unknown>).phone;
    if (typeof phone !== 'string' || phone.length !== 11 || !/^1[3-9][0-9]{9}$/.test(phone) ||
      !SMS_TEST_FIXTURES.includes(phone)) throw new BadRequestException();
    const events = this.#phones.get(phone) ?? [];
    const next = Math.max(events.length ? events[events.length - 1] + MINUTE : now,
      retryAt(events, now, [[HOUR, 5], [DAY, 10]]));
    if (next > now) throw new SmsRateLimitException(Math.ceil((next - now) / SECOND));

    const challengeId = randomUUID();
    const expiresAt = new Date(now + 5 * MINUTE).toISOString();
    const delivery = Object.freeze({ fixturePhone: phone, challengeId,
      code: randomInt(0, 1_000_000).toString().padStart(6, '0'), expiresAt });
    const challenge = { challengeId, expiresAt: now + 5 * MINUTE,
      digest: this.#digest(phone, challengeId, delivery.code), failures: 0 };
    // One current in-process test delivery per fixture. A resend replaces the previous delivery.
    this.#outbox.set(phone, delivery);
    this.#challenges.set(phone, challenge);
    events.push(now);
    this.#phones.set(phone, events);
    return Object.freeze({ channel: 'ISOLATED_TEST' as const, status: 'TEST_QUEUED' as const,
      challengeId, expiresAt, resendAfterSeconds: 60 });
  }

  verify(body: unknown, sourceIp: string) {
    const now = this.#now();
    this.#prune(now);
    // Request and verify share the direct-source budget; changing endpoints is no bypass.
    this.#consumeSource(sourceIp, now);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 3 ||
      !['phone', 'challengeId', 'code'].every(key => Object.hasOwn(body, key))) throw new BadRequestException();
    const { phone, challengeId: rawId, code } = body as Record<string, unknown>;
    if (typeof phone !== 'string' || !SMS_TEST_FIXTURES.includes(phone) || typeof code !== 'string' ||
      code.length !== 6 || !/^[0-9]{6}$/.test(code) || typeof rawId !== 'string' || rawId.length !== 36) throw new BadRequestException();
    let challengeId: string;
    try { challengeId = decodeObjectId(rawId); } catch { throw new BadRequestException(); }
    const challenge = this.#challenges.get(phone);
    // A wrong/old ID or another phone must not burn attempts on the current challenge.
    if (!challenge || challenge.challengeId !== challengeId) throw new UnprocessableEntityException();
    if (!timingSafeEqual(challenge.digest, this.#digest(phone, challengeId, code))) {
      challenge.failures++;
      if (challenge.failures >= 5) this.#retire(phone);
      throw new UnprocessableEntityException();
    }
    // Synchronous comparison + deletion makes consumption atomic in this single instance.
    this.#retire(phone);
    return Object.freeze({ channel: 'ISOLATED_TEST' as const, status: 'TEST_VERIFIED' as const });
  }

  // Test harness access only. No controller, log sink or CLI prints this delivery/code.
  readTestDelivery(fixturePhone: string): Readonly<TestDelivery> | undefined {
    this.#prune(this.#now());
    return this.#outbox.get(fixturePhone);
  }
}

import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { IsolatedSmsService, SmsRateLimitException } from './isolated-sms.js';

@Controller('auth/sms')
export class IsolatedSmsController {
  constructor(@Inject(IsolatedSmsService) private readonly sms: IsolatedSmsService) {}

  @Post('request')
  @HttpCode(202)
  request(@Body() body: unknown, @Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    try { return this.sms.request(body, request.ip); }
    catch (error) {
      if (error instanceof SmsRateLimitException) reply.header('Retry-After', error.retryAfterSeconds);
      throw error;
    }
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Body() body: unknown, @Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    try { return this.sms.verify(body, request.ip); }
    catch (error) {
      if (error instanceof SmsRateLimitException) reply.header('Retry-After', error.retryAfterSeconds);
      throw error;
    }
  }
}

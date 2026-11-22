import { Catch, HttpException } from '@nestjs/common';
import type { ArgumentsHost, CallHandler, ExceptionFilter, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { map } from 'rxjs';
import { decodeRequestId } from '@lumi/contracts';

export function responseHeaders(reply: FastifyReply, requestId: string) {
  reply.header('X-Request-Id', decodeRequestId(requestId));
  reply.header('Cache-Control', 'private, no-store');
  reply.header('X-Content-Type-Options', 'nosniff');
}

export class EnvelopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const reply = context.switchToHttp().getResponse<FastifyReply>();
    return next.handle().pipe(map(data => reply.statusCode === 204 ? data : ({ data, requestId: decodeRequestId(request.id) })));
  }
}

const errors: Record<number, readonly [string, string]> = {
  400: ['INVALID_ARGUMENT', '请求参数无效'], 401: ['UNAUTHENTICATED', '请先登录'],
  403: ['FORBIDDEN', '无权执行此操作'], 404: ['NOT_FOUND', '内容不存在或不可用'],
  409: ['REVISION_CONFLICT', '当前状态已变化'], 413: ['PAYLOAD_TOO_LARGE', '请求内容过大'],
  412: ['ACCOUNT_CHANGED', '登录账号已变化，请重新确认账号'],
  415: ['UNSUPPORTED_MEDIA_TYPE', '请求内容格式不支持'], 422: ['VALIDATION_FAILED', '请求未通过校验'],
  429: ['RATE_LIMITED', '请求过于频繁'], 500: ['INTERNAL_ERROR', '服务暂时无法完成请求'],
  503: ['DEPENDENCY_UNAVAILABLE', '依赖服务暂不可用'],
};
@Catch()
export class SafeExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const request = host.switchToHttp().getRequest<FastifyRequest>();
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    let status = error instanceof HttpException ? error.getStatus() :
      error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) : 500;
    if (!Number.isInteger(status) || status < 400 || status > 599) status = 500;
    const [code, message] = errors[status] ?? (status < 500 ? ['REQUEST_REJECTED', '请求无法处理'] : errors[500]);
    responseHeaders(reply, request.id);
    reply.status(status).send({ code, message, requestId: decodeRequestId(request.id) });
  }
}

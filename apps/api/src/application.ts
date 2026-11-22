import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { DynamicModule, Type } from '@nestjs/common';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { EnvelopeInterceptor, SafeExceptionFilter, responseHeaders } from './http-boundary.js';
import {MAX_UPLOAD_BYTES} from '@lumi/contracts';

export interface RequestSummary {
  readonly requestId: string;
  readonly method: string;
  readonly route: string;
  readonly statusCode: number;
  readonly elapsedMs: number;
}
export async function createApiApplication(rootModule: Type<unknown> | DynamicModule = AppModule.configure({ channel: 'disabled' }), report?: (summary: RequestSummary) => void,prefix:'api/v1'|'api/admin/v1'='api/v1') {
  const adapter = new FastifyAdapter({
    logger: false, trustProxy: false, requestIdHeader: false, genReqId: () => randomUUID(),
    bodyLimit: 16 * 1024, requestTimeout: 10000, connectionTimeout: 10000,
  });
  adapter.getInstance().addContentTypeParser('application/octet-stream',{parseAs:'buffer'},(request,body,done)=>{
    if(request.method!=='PUT'||!['/api/v1/question-images/:id/bytes','/api/v1/comment-images/:id/bytes','/api/v1/avatar-images/:id/bytes'].includes(request.routeOptions.url??'')){
      done(Object.assign(new Error('Unsupported request content type'),{statusCode:415}));return;
    }
    done(null,body);
  });
  adapter.getInstance().addHook('onRoute',route=>{if(route.method==='PUT'&&['/api/v1/question-images/:id/bytes','/api/v1/comment-images/:id/bytes','/api/v1/avatar-images/:id/bytes'].includes(route.url))route.bodyLimit=MAX_UPLOAD_BYTES;});
  adapter.getInstance().addHook('onRoute',route=>{if(route.method==='POST'&&route.url==='/api/v1/questions')route.bodyLimit=64*1024;if(route.method==='POST'&&['/api/v1/posts','/api/v1/me/posts/:id/revisions','/api/v1/me/questions/:id/revisions'].includes(route.url))route.bodyLimit=512*1024;});
  adapter.getInstance().addHook('onRoute',route=>{if(route.method==='PUT'&&route.url==='/api/v1/me/drafts/:id')route.bodyLimit=1024*1024;});
  adapter.getInstance().addHook('onRequest', async (request, reply) => { responseHeaders(reply, request.id); });
  adapter.getInstance().addHook('onResponse', async (request, reply) => {
    const summary = Object.freeze({ requestId: request.id,
      method: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(request.method) ? request.method : 'OTHER',
      route: request.routeOptions.url ?? 'unmatched', statusCode: reply.statusCode,
      elapsedMs: Math.max(0, Math.round(reply.elapsedTime)),
    });
    try { report?.(summary); } catch { /* A completed response must not be rewritten by a log sink failure. */ }
  });
  const app = await NestFactory.create<NestFastifyApplication>(rootModule, adapter, { logger: false, abortOnError: false });
  app.setGlobalPrefix(prefix);
  app.useGlobalInterceptors(new EnvelopeInterceptor());
  app.useGlobalFilters(new SafeExceptionFilter());
  await app.init();
  await adapter.getInstance().ready();
  return app;
}

import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { EmailAuthService } from './email-auth.js';

@Controller('auth')
export class EmailAuthController {
  constructor(@Inject(EmailAuthService) private readonly auth:EmailAuthService){}
  private guard(request:FastifyRequest){this.auth.authorize(request.headers.origin,request.headers['x-csrf-token'],request.headers.cookie);}
  @Get('config')
  config(@Res({passthrough:true}) reply:FastifyReply){const config=this.auth.configuration();reply.header('Set-Cookie',this.auth.cookie('lumi_csrf',config.csrfToken,3600));return config;}
  @Post('email/request') @HttpCode(202)
  async request(@Body() body:unknown,@Req() request:FastifyRequest,@Res({passthrough:true}) reply:FastifyReply){
    this.guard(request);try{return await this.auth.request(body,request.ip);}catch(error){if(error instanceof Error&&'getStatus' in error&&(error as {getStatus():number}).getStatus()===429)reply.header('Retry-After','60');throw error;}
  }
  @Post('email/register') @HttpCode(201)
  async register(@Body() body:unknown,@Req() request:FastifyRequest,@Res({passthrough:true}) reply:FastifyReply){this.guard(request);const result=await this.auth.authenticate(body,'REGISTER',request.ip);reply.header('Set-Cookie',this.auth.cookie('lumi_session',result.credential.reveal(),2_592_000));return {user:result.user};}
  @Post('email/login') @HttpCode(200)
  async login(@Body() body:unknown,@Req() request:FastifyRequest,@Res({passthrough:true}) reply:FastifyReply){this.guard(request);const result=await this.auth.authenticate(body,'LOGIN',request.ip);reply.header('Set-Cookie',this.auth.cookie('lumi_session',result.credential.reveal(),2_592_000));return {user:result.user};}
  @Get('session')
  async session(@Req() request:FastifyRequest){return {user:await this.auth.session(this.auth.readCookie(request.headers.cookie,'lumi_session'))};}
  @Post('deletion/request') @HttpCode(202)
  async deletionCode(@Body()body:unknown,@Req()request:FastifyRequest){this.guard(request);return this.auth.requestDeletionCode(body,this.auth.readCookie(request.headers.cookie,'lumi_session'),request.ip);}
  @Post('deletion/submit') @HttpCode(200)
  async deletion(@Body()body:unknown,@Req()request:FastifyRequest,@Res({passthrough:true})reply:FastifyReply){
    this.guard(request);const result=await this.auth.submitDeletion(body,this.auth.readCookie(request.headers.cookie,'lumi_session'),request.ip);
    reply.header('Set-Cookie',this.auth.cookie('lumi_session','',0));return result;
  }
  @Post('deletion/restore/request') @HttpCode(202)
  async restoreCode(@Body()body:unknown,@Req()request:FastifyRequest){this.guard(request);return this.auth.requestRestoreCode(body,request.ip);}
  @Post('deletion/restore') @HttpCode(200)
  async restore(@Body()body:unknown,@Req()request:FastifyRequest){this.guard(request);return this.auth.restoreDeletion(body,request.ip);}
  @Post('refresh') @HttpCode(200)
  async refresh(@Body() body:unknown,@Req() request:FastifyRequest,@Res({passthrough:true}) reply:FastifyReply){
    this.guard(request);
    const result=await this.auth.refresh(body,this.auth.readCookie(request.headers.cookie,'lumi_session'));
    reply.header('Set-Cookie',this.auth.cookie('lumi_session',result.credential.reveal(),result.maxAge));
    return {user:result.user,expiresAt:result.expiresAt};
  }
  @Post('logout') @HttpCode(200)
  async logout(@Req() request:FastifyRequest,@Res({passthrough:true}) reply:FastifyReply){this.guard(request);await this.auth.logout(this.auth.readCookie(request.headers.cookie,'lumi_session'));reply.header('Set-Cookie',this.auth.cookie('lumi_session','',0));return {user:null};}
}

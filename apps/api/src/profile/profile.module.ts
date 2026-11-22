import {Body,Controller,Get,Inject,Module,Param,Put,Req,Res} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyReply,FastifyRequest} from 'fastify';
import {ProfileService} from './profile.service.js';

@Controller()
export class ProfileController{
  constructor(@Inject(ProfileService)private readonly profiles:ProfileService){}
  @Get('me/profile')
  own(@Req() request:FastifyRequest){return this.profiles.readOwn(request.headers.cookie);}
  @Get('me/profile/review')
  review(@Req() request:FastifyRequest){return this.profiles.readReviewStatus(request.headers.cookie);}
  @Put('me/profile')
  update(@Req() request:FastifyRequest,@Body() body:unknown){
    this.profiles.guard(request.headers.origin,request.headers['x-csrf-token'],request.headers.cookie);
    return this.profiles.updateOwn(request.headers.cookie,body,request.headers['x-expected-account']);
  }
  @Get('users/:userId/avatar/:mediaId')
  async avatar(@Param('userId')userId:string,@Param('mediaId')mediaId:string,@Res()reply:FastifyReply){
    const bytes=await this.profiles.publicAvatar(userId,mediaId);
    return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);
  }
  @Get('users/:userId')
  public(@Param('userId')userId:string){return this.profiles.readPublic(userId);}
}
@Module({})
export class ProfileModule{
  static configure(service?:ProfileService):DynamicModule{
    return service?{module:ProfileModule,controllers:[ProfileController],providers:[{provide:ProfileService,useValue:service}]}:{module:ProfileModule};
  }
}

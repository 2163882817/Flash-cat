import {LineupInteractionService} from './lineups/lineup-interactions.js';
import {PublicLineupService} from './lineups/public-lineup.js';
import {AdminLineupReviewService} from './admin/admin-lineup-review.js';
import {LineupDraftService} from './lineups/lineup-draft.service.js';
import {AvatarMediaService} from './media/avatar-media.service.js';
import {NotificationService} from './notifications/notification.service.js';
import {PublicSearchService} from './search/public-search.js';
import {MeiliSearchSource,readSearchConfig} from './search/search-source.js';
import {CommentMediaService} from './media/comment-media.service.js';
import {BookmarkService} from './questions/bookmarks.service.js';
import {HelpfulService} from './questions/helpful.service.js';
import {PostLikeService} from './questions/likes.service.js';
import {QuestionResolutionService} from './questions/resolution.service.js';
import {CommentReportService} from './reports/comment-report.service.js';
import {AdminCommentReportService} from './admin/admin-comment-reports.js';
import {LineupReportService} from './reports/lineup-report.service.js';
import {AdminLineupReportService} from './admin/admin-lineup-reports.js';
import {ProfileReportService} from './reports/profile-report.service.js';
import {DataExportService} from './privacy/data-export.service.js';
import {AdminProfileReportService} from './admin/admin-profile-reports.js';
import {AdminUserService} from './admin/admin-users.js';
import {createEmailProtector} from './identity/email-protection.js';
import type {EmailProtector} from './identity/email-protection.js';
import {AdminRecommendationService} from './admin/admin-recommendation.js';
import {PostDraftService} from './drafts/post-draft.service.js';
import {PostReportService} from './reports/post-report.service.js';
import {AdminReportService} from './admin/admin-report.service.js';
import {PublicQuestionService} from './questions/public-question.service.js';
import {startWorker} from '../../worker/src/outbox.mjs';
import {startSearchIndexer} from '../../worker/src/search-indexer.mjs';
import {MeiliSearchWriter,readSearchWriterConfig} from '../../worker/src/search-writer.mjs';
import {createApiApplication} from './application.js';
import {readApiConfig} from './config.js';
import {AppModule} from './app.module.js';
import {readEmailChannelConfig,readAuthSettings,createSmtpSender} from './identity/email-config.js';
import {createAuthDatabase} from './identity/auth-database.js';
import type {AuthDatabase,EmailSender} from './identity/auth-types.js';
import {EmailAuthService} from './identity/email-auth.js';
import {ProfileService} from './profile/profile.service.js';
import {BlockService} from './relationships/block.service.js';
import {QuestionService} from './questions/question.service.js';
import {QuestionMediaService} from './media/question-media.service.js';
import {readAdminConfig} from './admin/admin-config.js';
import {adminEnvironment} from './admin/admin-environment.js';
import {AdminAuthService} from './admin/admin-service.js';
import {AdminProfileReviewService} from './admin/admin-profile-review.js';
import {AdminPostReviewService} from './admin/admin-post-review.js';
import {AdminModule} from './admin/admin-module.js';

async function bootstrap(){
  if(process.env.NODE_ENV!=='test')try{process.loadEnvFile(new URL('../.env',import.meta.url));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw Error('API环境配置读取失败');}
  const config=readApiConfig(process.env),email=readEmailChannelConfig(process.env),admin=readAdminConfig(await adminEnvironment(process.env));
  let worker:ReturnType<typeof startWorker>|undefined;
  let searchIndexer:ReturnType<typeof startSearchIndexer>|undefined;
  let db:AuthDatabase|undefined,service:EmailAuthService|undefined,sender:EmailSender|undefined;
  let app:Awaited<ReturnType<typeof createApiApplication>>|undefined,adminApp:typeof app,closing:Promise<void>|undefined;
  const close=()=>closing??=(async()=>{try{await searchIndexer?.close();await worker?.close();await adminApp?.close();}finally{try{await app?.close();}finally{if(service)await service.onModuleDestroy();else{await sender?.close?.();await db?.close();}}}})();
  try{
    let notifications:NotificationService|undefined,bookmarks:BookmarkService|undefined,drafts:PostDraftService|undefined,follows:FollowService|undefined,comments:CommentService|undefined,commentReports:CommentReportService|undefined,lineupReports:LineupReportService|undefined,profileReports:ProfileReportService|undefined,emailProtector:EmailProtector|undefined;
    let catalogCorrections:CatalogCorrectionService|undefined,catalogBookmarks:CatalogBookmarkService|undefined;
    let publicSearch:PublicSearchService|undefined;
    const searchConfig=readSearchConfig(process.env);
    const searchWriterConfig=readSearchWriterConfig(process.env);
    let publicQuestions:PublicQuestionService|undefined,reports:PostReportService|undefined,adminReports:AdminReportService|undefined;
    let profiles:ProfileService|undefined,blocks:BlockService|undefined,questions:QuestionService|undefined,media:QuestionMediaService|undefined,adminService:AdminAuthService|undefined,reviewService:AdminProfileReviewService|undefined,postReviews:AdminPostReviewService|undefined;
    if(email.channel!=='disabled'||admin.settings){
      const driver=process.env.AUTH_DATABASE_DRIVER;if(driver!=='pglite'&&driver!=='postgres')throw Error('身份数据库未配置');
      db=await createAuthDatabase({driver,environment:process.env.NODE_ENV??'development',dataDir:process.env.AUTH_DATA_DIR,url:process.env.DATABASE_URL});
      if(email.channel!=='disabled'){
        if(email.channel!=='smtp')throw Error('隔离通道仅供注入测试发件器使用');
        const settings=readAuthSettings(process.env,email);sender=await createSmtpSender(process.env);
        emailProtector=createEmailProtector({namespace:settings.namespace,activeEncryptionKeyId:'v1',encryptionKeys:[{id:'v1',secret:settings.encryptionKey}],lookupKey:{id:'v1',secret:settings.lookupKey}});
        service=new EmailAuthService(db,sender,settings);if(['development','test'].includes(process.env.NODE_ENV??'development')){catalogCorrections=new CatalogCorrectionService(db,service,settings.sourceKey,settings.namespace);catalogBookmarks=new CatalogBookmarkService(db,service,settings.sourceKey,settings.namespace);}profiles=new ProfileService(db,service);blocks=new BlockService(db,service,settings.sourceKey,settings.namespace);
        if(['development','test'].includes(process.env.NODE_ENV??'development')){drafts=new PostDraftService(db,service,settings.sourceKey,settings.namespace);reports=new PostReportService(db,service,settings.sourceKey,settings.namespace);questions=new QuestionService(db,service,settings.sourceKey,settings.namespace);publicQuestions=new PublicQuestionService(db,settings.sourceKey,settings.namespace);comments=new CommentService(db,service,publicQuestions,settings.sourceKey,settings.namespace);commentReports=new CommentReportService(db,service,publicQuestions,settings.sourceKey,settings.namespace);lineupReports=new LineupReportService(db,service,settings.sourceKey,settings.namespace);profileReports=new ProfileReportService(db,service,settings.sourceKey,settings.namespace);media=new QuestionMediaService(db,service);bookmarks=new BookmarkService(db,service,publicQuestions,settings.sourceKey,settings.namespace);notifications=new NotificationService(db,service,settings.sourceKey,settings.namespace);}
        if(publicQuestions)publicSearch=new PublicSearchService(db,publicQuestions,new PublicCatalogService(db,settings.sourceKey,settings.namespace),settings.sourceKey,settings.namespace,searchConfig?new MeiliSearchSource(searchConfig):undefined);
      }
      if(admin.settings){await db.query('SELECT id FROM admin_accounts LIMIT 0',[]);adminService=new AdminAuthService(db,admin.settings);await db.query('SELECT id FROM profile_revisions LIMIT 0',[]);reviewService=new AdminProfileReviewService(db,adminService);}
      if(adminService&&admin.settings&&['development','test'].includes(process.env.NODE_ENV??'development')){await db.query('SELECT id FROM post_review_cases LIMIT 0',[]);postReviews=new AdminPostReviewService(db,adminService);adminReports=new AdminReportService(db,adminService,admin.settings.signingKey,admin.settings.namespace);}
    }
    if(db&&service&&publicQuestions)follows=new FollowService(db,service,publicQuestions);
    const report=(summary:unknown)=>console.log(JSON.stringify(summary));
    app=await createApiApplication(AppModule.configure(email,service,profiles,blocks,questions,media,publicQuestions,reports,drafts,follows,comments,commentReports,db&&service&&publicQuestions?new QuestionResolutionService(db,service,publicQuestions):undefined,db&&service&&publicQuestions?new PostLikeService(db,service,publicQuestions):undefined,db&&service&&publicQuestions?new HelpfulService(db,service,publicQuestions):undefined,bookmarks,db&&service&&publicQuestions?new CommentMediaService(db,service):undefined,notifications,db&&service?new AvatarMediaService(db,service):undefined,db&&service&&publicQuestions?new ClientInteractionService(db,service,publicQuestions):undefined,db&&['development','test'].includes(process.env.NODE_ENV??'development')?new PublicCatalogService(db,admin.settings?.signingKey,admin.settings?.namespace):undefined,catalogCorrections,catalogBookmarks,publicSearch,db&&service&&drafts?new LineupDraftService(db,service):undefined,db&&publicQuestions?new PublicLineupService(db):undefined,db&&service&&publicQuestions?new LineupInteractionService(db,service):undefined,db?new CommunityEventService(db):undefined,db&&service?new CommunityEventSubscriptionService(db,service):undefined,lineupReports,profileReports,db&&service?new DataExportService(db,service):undefined),report);
    if(adminService)adminApp=await createApiApplication(AdminModule.configure(adminService,reviewService,postReviews,adminReports,db&&publicQuestions?new AdminRecommendationService(db,adminService,publicQuestions):undefined,db&&publicQuestions&&admin.settings?new AdminCommentService(db,adminService,publicQuestions,admin.settings.signingKey,admin.settings.namespace):undefined,db&&publicQuestions&&admin.settings?new AdminCommentReportService(db,adminService,admin.settings.signingKey,admin.settings.namespace):undefined,db&&publicQuestions&&admin.settings?new AdminCommentAppealService(db,adminService,admin.settings.signingKey,admin.settings.namespace):undefined,db&&admin.settings&&['development','test'].includes(process.env.NODE_ENV??'development')?new AdminCatalogService(adminService,admin.settings.signingKey,admin.settings.namespace):undefined,db&&admin.settings&&['development','test'].includes(process.env.NODE_ENV??'development')?new AdminCatalogReviewService(adminService,admin.settings.signingKey,admin.settings.namespace):undefined,db&&admin.settings&&['development','test'].includes(process.env.NODE_ENV??'development')?new AdminCatalogCorrectionService(adminService,admin.settings.signingKey,admin.settings.namespace):undefined,db&&postReviews?new AdminLineupReviewService(db,adminService):undefined,db&&postReviews&&admin.settings?new AdminLineupReportService(db,adminService,admin.settings.signingKey,admin.settings.namespace):undefined,db&&postReviews&&admin.settings?new AdminProfileReportService(db,adminService,admin.settings.signingKey,admin.settings.namespace):undefined,db&&admin.settings?new AdminUserService(db,adminService,admin.settings.signingKey,admin.settings.namespace,emailProtector):undefined),report,'api/admin/v1');
    if(db&&(postReviews||publicQuestions))worker=startWorker(db,report);
    if(searchWriterConfig){if(!db||!publicSearch)throw Error('SEARCH_INDEXING_REQUIRES_DEVELOPMENT_PUBLIC_API');searchIndexer=startSearchIndexer(db,new MeiliSearchWriter(searchWriterConfig),report);}
    await app.listen(config.port,config.host);if(adminApp)await adminApp.listen(admin.port,'127.0.0.1');
    process.once('SIGINT',()=>void close().catch(()=>{process.exitCode=1;}));process.once('SIGTERM',()=>void close().catch(()=>{process.exitCode=1;}));
    console.log('身份API工程入口：http://'+config.host+':'+config.port+'/api/v1/health/live');
    if(email.channel==='smtp')console.log('邮箱注册登录已启用，验证码通过配置的SMTP服务发送。');
    if(adminApp)console.log('独立后台API：http://127.0.0.1:'+admin.port+'/api/admin/v1/health/live');
  }catch(error){await close();throw error;}
}
bootstrap().catch(()=>{console.error('API启动失败，请检查配置、迁移或端口。');process.exitCode=1;});
import {FollowService} from './relationships/follow.service.js';
import {CommentService} from './comments/comment.service.js';
import {CommunityEventSubscriptionService} from './events/event-subscriptions.js';
import {CommunityEventService} from './events/community-events.js';
import {AdminCommentService} from './admin/admin-comments.js';

import {AdminCommentAppealService} from './admin/admin-comment-appeals.js';

import {ClientInteractionService} from './analytics/client-interaction.service.js';

import {AdminCatalogService} from './admin/admin-catalog.js';

import {AdminCatalogReviewService} from './admin/admin-catalog-reviews.js';

import {PublicCatalogService} from './catalog/public-catalog.js';

import {CatalogCorrectionService} from './catalog/catalog-corrections.js';

import {AdminCatalogCorrectionService} from './admin/admin-catalog-corrections.js';

import {CatalogBookmarkService} from './catalog/catalog-bookmarks.js';

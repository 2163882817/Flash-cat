import {LineupInteractionModule} from './lineups/lineup-interactions.js';
import type {LineupInteractionService} from './lineups/lineup-interactions.js';
import {PublicLineupModule} from './lineups/public-lineup.js';
import type {PublicLineupService} from './lineups/public-lineup.js';
import {LineupDraftModule} from './lineups/lineup-draft.module.js';
import type {LineupDraftService} from './lineups/lineup-draft.service.js';
import {AvatarMediaModule} from './media/avatar-media.module.js';
import {PublicSearchModule,PublicSearchService} from './search/public-search.js';
import type {AvatarMediaService} from './media/avatar-media.service.js';
import {NotificationModule} from './notifications/notification.module.js';
import type {NotificationService} from './notifications/notification.service.js';
import {CommentMediaModule} from './media/comment-media.module.js';
import type {CommentMediaService} from './media/comment-media.service.js';
import {BookmarkModule} from './questions/bookmarks.module.js';
import type {BookmarkService} from './questions/bookmarks.service.js';
import {HelpfulModule} from './questions/helpful.module.js';
import type {HelpfulService} from './questions/helpful.service.js';
import {LikeModule} from './questions/likes.module.js';
import type {PostLikeService} from './questions/likes.service.js';
import {ResolutionModule} from './questions/resolution.module.js';
import type {QuestionResolutionService} from './questions/resolution.service.js';
import {PostDraftModule} from './drafts/post-draft.module.js';
import type {PostDraftService} from './drafts/post-draft.service.js';
import {PostReportModule} from './reports/post-report.module.js';
import type {PostReportService} from './reports/post-report.service.js';
import {PublicQuestionModule} from './questions/public-question.module.js';
import type {PublicQuestionService} from './questions/public-question.service.js';
import type {CommunityEventSubscriptionService} from './events/event-subscriptions.js';
import {CommunityEventModule,CommunityEventService} from './events/community-events.js';
import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { HealthController, HealthService } from './health.js';
import { IdentityModule } from './identity/identity.module.js';
import type { EmailChannelConfig } from './identity/auth-types.js';
import type { EmailAuthService } from './identity/email-auth.js';
import {ProfileModule} from './profile/profile.module.js';
import type {ProfileService} from './profile/profile.service.js';
import {BlockModule} from './relationships/block.module.js';
import type {BlockService} from './relationships/block.service.js';
import {QuestionModule} from './questions/question.module.js';
import type {QuestionService} from './questions/question.service.js';
import {QuestionMediaModule} from './media/question-media.module.js';
import type {QuestionMediaService} from './media/question-media.service.js';

@Module({ controllers: [HealthController], providers: [HealthService] })
export class AppModule {
  static configure(email: EmailChannelConfig,service?:EmailAuthService,profiles?:ProfileService,blocks?:BlockService,questions?:QuestionService,media?:QuestionMediaService,publicQuestions?:PublicQuestionService,reports?:PostReportService,drafts?:PostDraftService,follows?:FollowService,comments?:CommentService,commentReports?:CommentReportService,resolution?:QuestionResolutionService,likes?:PostLikeService,helpful?:HelpfulService,bookmarks?:BookmarkService,commentMedia?:CommentMediaService,notifications?:NotificationService,avatarMedia?:AvatarMediaService,clientInteractions?:ClientInteractionService,publicCatalog?:PublicCatalogService,corrections?:CatalogCorrectionService,catalogBookmarks?:CatalogBookmarkService,publicSearch?:PublicSearchService,lineupDrafts?:LineupDraftService,publicLineups?:PublicLineupService,lineupInteractions?:LineupInteractionService,events?:CommunityEventService,eventSubscriptions?:CommunityEventSubscriptionService,lineupReports?:LineupReportService,profileReports?:ProfileReportService,dataExports?:DataExportService): DynamicModule {
    return { module: AppModule, imports: [CommunityEventModule.configure(events,eventSubscriptions),LineupInteractionModule.configure(lineupInteractions),PublicLineupModule.configure(publicLineups),LineupDraftModule.configure(lineupDrafts),LineupReportModule.configure(lineupReports),ProfileReportModule.configure(profileReports),PrivacyModule.configure(dataExports),PublicSearchModule.configure(publicSearch),CatalogBookmarkModule.configure(catalogBookmarks),CatalogCorrectionModule.configure(corrections),PublicCatalogModule.configure(publicCatalog),IdentityModule.configure(email,service),ProfileModule.configure(profiles),BlockModule.configure(blocks),QuestionModule.configure(questions),QuestionMediaModule.configure(media),PublicQuestionModule.configure(publicQuestions),PostReportModule.configure(reports),PostDraftModule.configure(drafts),FollowModule.configure(follows),CommentModule.configure(comments),CommentReportModule.configure(commentReports),ResolutionModule.configure(resolution),LikeModule.configure(likes),HelpfulModule.configure(helpful),BookmarkModule.configure(bookmarks),CommentMediaModule.configure(commentMedia),NotificationModule.configure(notifications),AvatarMediaModule.configure(avatarMedia),ClientInteractionModule.configure(clientInteractions)] };
  }
}
import {FollowModule} from './relationships/follow.module.js';
import type {FollowService} from './relationships/follow.service.js';
import {CommentModule} from './comments/comment.module.js';
import type {CommentService} from './comments/comment.service.js';
import {CommentReportModule} from './reports/comment-report.module.js';
import type {CommentReportService} from './reports/comment-report.service.js';
import {LineupReportModule} from './reports/lineup-report.module.js';
import type {LineupReportService} from './reports/lineup-report.service.js';
import {ProfileReportModule} from './reports/profile-report.module.js';
import type {ProfileReportService} from './reports/profile-report.service.js';
import {PrivacyModule} from './privacy/privacy.module.js';
import type {DataExportService} from './privacy/data-export.service.js';

import {ClientInteractionModule} from './analytics/client-interaction.module.js';
import type {ClientInteractionService} from './analytics/client-interaction.service.js';

import {PublicCatalogModule,PublicCatalogService} from './catalog/public-catalog.js';

import {CatalogCorrectionModule,CatalogCorrectionService} from './catalog/catalog-corrections.js';

import {CatalogBookmarkModule,CatalogBookmarkService} from './catalog/catalog-bookmarks.js';

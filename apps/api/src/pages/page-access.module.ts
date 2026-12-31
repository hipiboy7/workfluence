import { Global, Module } from '@nestjs/common';
import { PageAccessService } from './page-access.service';

/** 전역: 페이지·첨부·댓글·라벨·휴지통·공개 API가 같은 창구로 판정한다 (P23 D.1). `PagesModule`에 두면 첨부와 서로를 가져오게 된다 */
@Global()
@Module({ providers: [PageAccessService], exports: [PageAccessService] })
export class PageAccessModule {}

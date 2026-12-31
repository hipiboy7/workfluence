import { Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { pageRestrictionDto, type PageRestrictionView } from '@workfluence/shared';
import type { Request } from 'express';
import { AuthGuard, CurrentUser, type SessionUser } from '../auth/auth.guard';
import { metaOf } from '../common/request-meta';
import { UuidPipe } from '../common/uuid.pipe';
import { ZodPipe } from '../common/zod.pipe';
import { PageRestrictionService } from './page-restriction.service';
import { PageRestrictionUseCases } from './page-restriction.usecases';

/** 페이지 제한 API (P23_설계서_Restrict D.2). 공개 API에는 없다 — 거는 길은 화면뿐이다 (A.1-6) */
@Controller('api/pages/:id/restriction')
@UseGuards(AuthGuard)
export class PageRestrictionController {
  constructor(
    private readonly svc: PageRestrictionService,
    private readonly uc: PageRestrictionUseCases,
  ) {}

  @Get()
  get(@Param('id', UuidPipe) id: string, @CurrentUser() me: SessionUser): Promise<PageRestrictionView> {
    return this.svc.get(id, me);
  }

  @Put()
  set(
    @Param('id', UuidPipe) id: string,
    @Body(new ZodPipe(pageRestrictionDto)) dto: ReturnType<typeof pageRestrictionDto.parse>,
    @CurrentUser() me: SessionUser,
    @Req() req: Request,
  ): Promise<PageRestrictionView> {
    return this.uc.set(id, dto, me, metaOf(req));
  }
}

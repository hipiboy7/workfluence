import { BadRequestException, Controller, Delete, Get, Module, Param, Post, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, MulterModule } from '@nestjs/platform-express';
import type { AttachmentView } from '@workfluence/shared';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { AuthGuard, CurrentUser, type SessionUser } from '../auth/auth.guard';
import { metaOf } from '../common/request-meta';
import { UuidPipe } from '../common/uuid.pipe';
import { APP_ENV, type AppEnvToken } from '../config/config.module';
import { AttachmentsService, contentDisposition, type UploadedFileLike } from './attachments.service';
import { AttachmentUseCases } from './attachments.usecases';
import { mbToBytes } from './domain/upload';
import { LocalDiskStorage } from './storage/local.storage';
import { PassThroughScanner, SCANNER, STORAGE } from './storage/storage.provider';

@Controller('api')
@UseGuards(AuthGuard)
export class AttachmentsController {
  constructor(
    private readonly svc: AttachmentsService,
    private readonly uc: AttachmentUseCases,
  ) {}

  @Get('pages/:pageId/attachments')
  list(@Param('pageId', UuidPipe) pageId: string, @CurrentUser() me: SessionUser): Promise<AttachmentView[]> {
    return this.svc.list(pageId, me);
  }

  @Post('pages/:pageId/attachments')
  @UseInterceptors(FileInterceptor('file'))
  upload(
    @Param('pageId', UuidPipe) pageId: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() me: SessionUser,
    @Req() req: Request,
  ): Promise<AttachmentView> {
    if (!file) throw new BadRequestException('파일이 없다 (필드 이름은 file)');
    return this.uc.upload(pageId, file, me, metaOf(req));
  }

  /** 다운로드 — 감사는 유스케이스가 남긴다 (FR-419) */
  @Get('attachments/:id')
  async download(@Param('id', UuidPipe) id: string, @CurrentUser() me: SessionUser, @Req() req: Request, @Res() res: Response): Promise<void> {
    const { row, data } = await this.uc.download(id, me, metaOf(req));
    res.setHeader('Content-Type', row.mime);
    res.setHeader('Content-Length', String(data.length));
    res.setHeader('Content-Disposition', contentDisposition(row.filename));
    // 브라우저가 내용을 보고 형식을 짐작해 **실행하지 않게** 한다 (FR-417)
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.end(data);
  }

  /**
   * 본문의 그림을 화면에 보인다 (P22 FR-2510). **다운로드로 감사하지 않는다** — 페이지를 읽을 때마다 그림 수만큼 쌓여 진짜 다운로드가 묻힌다. 그래서 그림
   * 형식만 준다
   */
  @Get('attachments/:id/image')
  async image(@Param('id', UuidPipe) id: string, @CurrentUser() me: SessionUser, @Res() res: Response): Promise<void> {
    const { row, size, data } = await this.svc.image(id, me);
    // 여는 사이 받는 쪽이 이미 끊었다 — `pipeline`은 이때 파일을 닫지 않고 다른 오류를 던진다 (좁은 재점검)
    if (res.destroyed) {
      data.destroy();
      return;
    }
    res.setHeader('Content-Type', row.mime);
    res.setHeader('Content-Length', String(size));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    // 받는 쪽이 끊으면 읽던 파일도 닫힌다. 그것은 우리 쪽 실패가 아니다
    await pipeline(data, res).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw e;
    });
  }

  @Delete('attachments/:id')
  async remove(@Param('id', UuidPipe) id: string, @CurrentUser() me: SessionUser, @Req() req: Request): Promise<{ ok: true }> {
    await this.uc.remove(id, me, metaOf(req));
    return { ok: true };
  }
}

@Module({
  imports: [
    // 크기 상한을 **multer에도** 준다. 여기서 막지 않으면 상한을 넘는 파일이 일단 메모리에
    // 다 올라온 뒤에야 413이 난다. 판정(FR-415)은 도메인이 하고, 이것은 그 앞의 방벽이다
    MulterModule.registerAsync({
      inject: [APP_ENV],
      useFactory: (env: AppEnvToken) => ({
        limits: { fileSize: mbToBytes(env.WF_UPLOAD_MAX_MB), files: 1 },
        // **한글 파일명이 깨진다.** multer 기본값은 latin1이라 `보고서.txt`가 `ë³´ê³ ì<...>`로 들어온다.
        // 조용히 잘못되는 유형이다 — 업로드는 성공하고 목록에도 나오는데 이름만 읽을 수 없다 (T-018)
        defParamCharset: 'utf8',
      }),
    }),
  ],
  providers: [
    AttachmentsService,
    AttachmentUseCases,
    { provide: STORAGE, useClass: LocalDiskStorage },
    { provide: SCANNER, useClass: PassThroughScanner },
  ],
  controllers: [AttachmentsController],
  // 공개 API(v1)의 업로드도 같은 multer 설정(크기 상한·한글 파일명)을 쓴다 — 설정을 두 번 쓰지 않게 모듈째 내보낸다
  exports: [AttachmentsService, AttachmentUseCases, MulterModule],
})
export class AttachmentsModule {}

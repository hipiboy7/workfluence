import type { AttachmentsService } from '../attachments/attachments.service';

/** 그림을 담지 않는 대역 — 내보내기의 그림이 아닌 것을 보는 시험이 쓴다 (P22 FR-2550). 그림은 `attachments.integration.spec.ts`가 실제 서비스로 본다 */
export const NO_IMAGES = { embed: async () => new Map<string, string>() } as unknown as AttachmentsService;

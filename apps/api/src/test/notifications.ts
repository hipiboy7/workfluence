import { InAppChannel, NotificationsService } from '../notifications/notifications.service';
import { PageAccessService } from '../pages/page-access.service';
import { SpacesService } from '../spaces/spaces.service';
import type { TestDb } from './db';

/** 앱과 같은 배선의 알림 — 앱 안 알림함과 실제 페이지 판정 */
export const testNotifications = (db: TestDb): NotificationsService => new NotificationsService(db, new InAppChannel(), new PageAccessService(db, new SpacesService(db)));

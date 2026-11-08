import { Role } from '../../common/enums/shared.enums';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

describe('NotificationsController (GEN-01)', () => {
  const current: AuthenticatedUser = {
    id: '64b000000000000000000001',
    role: Role.TRAVELER,
    sessionId: 's1',
  };
  let service: Record<string, jest.Mock>;
  let controller: NotificationsController;

  beforeEach(() => {
    service = {
      listForUser: jest
        .fn()
        .mockResolvedValue({ items: [], page: 2, limit: 10, total: 0 }),
      unreadCount: jest.fn().mockResolvedValue(5),
      markRead: jest.fn().mockResolvedValue({ id: 'n1' }),
      markAllRead: jest.fn().mockResolvedValue({ updated: 2 }),
    };
    controller = new NotificationsController(
      service as unknown as NotificationsService,
    );
  });

  it('lists the current user’s notifications with the query options', async () => {
    await controller.list({ page: 2, limit: 10, unread: true }, current);

    expect(service.listForUser).toHaveBeenCalledWith(current.id, {
      page: 2,
      limit: 10,
      unreadOnly: true,
    });
  });

  it('wraps the unread count in { count }', async () => {
    await expect(controller.unreadCount(current)).resolves.toEqual({
      count: 5,
    });
    expect(service.unreadCount).toHaveBeenCalledWith(current.id);
  });

  it('marks one notification read for the current user only', async () => {
    await controller.markRead('n1', current);

    expect(service.markRead).toHaveBeenCalledWith(current.id, 'n1');
  });

  it('marks all of the current user’s notifications read', async () => {
    await expect(controller.markAllRead(current)).resolves.toEqual({
      updated: 2,
    });
    expect(service.markAllRead).toHaveBeenCalledWith(current.id);
  });
});

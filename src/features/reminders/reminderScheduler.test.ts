import { expect, it, vi } from 'vitest';
import { replaceReminders } from './reminderScheduler';

const device = vi.hoisted(() => ({
    userId: 'alice' as string | null,
    checkPermissions: vi.fn(async () => ({ display: 'granted' })),
    getPending: vi.fn(),
    cancel: vi.fn(),
    schedule: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: device }));
vi.mock('../../store/useLabStore', () => ({ useLabStore: { getState: () => ({ sessionUserId: device.userId }) } }));

it('cancels pending inventory reminders after a sign-out during scheduling, preserving tool timers', async () => {
    const planned = [{ key: 'expiry', title: 'Expiry', body: 'Private name', at: Date.now() + 60_000 }];
    let finish!: () => void;
    device.schedule.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    device.getPending.mockResolvedValueOnce({ notifications: [] }).mockResolvedValueOnce({
        notifications: [{ id: 1, extra: { burilReminder: true } }, { id: 2, extra: { tool: true } }],
    });
    const scheduling = replaceReminders(planned, 'alice');
    await vi.waitFor(() => expect(device.schedule).toHaveBeenCalledOnce());
    device.userId = null;
    const cleanup = replaceReminders([], null);
    device.userId = 'bob';
    finish();
    await Promise.all([scheduling, cleanup]);
    expect(device.cancel).toHaveBeenCalledExactlyOnceWith({ notifications: [{ id: 1 }] });
    expect(await replaceReminders(planned, 'alice')).toBe(0);
    expect(device.schedule).toHaveBeenCalledOnce();
});

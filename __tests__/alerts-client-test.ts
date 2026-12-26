import { createAlertClient } from '@/lib/alerts/alerts';
test('the alert client sends all three switches and reads the saved settings', async () => {
  const request = jest.fn().mockResolvedValue({ hermes: true, failed: false, missed: true, finished: [], autoStart: false });
  const client = createAlertClient({ request }, 'phone');
  expect(await client.saveAlertSettings({ hermes: true, failed: false, missed: true })).toEqual({ hermes: true, failed: false, missed: true, finished: [], autoStart: false });
  expect(request).toHaveBeenCalledWith('PUT', '/v1/alerts?deviceId=phone', { hermes: true, failed: false, missed: true });
});

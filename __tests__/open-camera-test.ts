/** Android has an intent for the camera; elsewhere the screen says to open it. */
import { Linking, Platform } from 'react-native';

import { openCamera } from '@/lib/onboarding/open-camera';

const send = jest.spyOn(Linking, 'sendIntent');
const before = Platform.OS;
afterEach(() => {
  Platform.OS = before;
  send.mockReset();
});

test('Android opens the still camera', async () => {
  Platform.OS = 'android';
  send.mockResolvedValue(undefined);
  expect(await openCamera()).toBe(true);
  expect(send).toHaveBeenCalledWith('android.media.action.STILL_IMAGE_CAMERA');
});

test('a phone that refuses the intent says so', async () => {
  Platform.OS = 'android';
  send.mockRejectedValue(new Error('no activity'));
  expect(await openCamera()).toBe(false);
});

test.each(['ios', 'web'] as const)('%s has no way to open it', async (os) => {
  Platform.OS = os;
  expect(await openCamera()).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

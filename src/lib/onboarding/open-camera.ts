import { Linking, Platform } from 'react-native';

/**
 * Opens the phone's own camera, so it can read the PC's QR code. Only Android
 * has a way to ask for it; false means the screen says to open it by hand.
 */
export async function openCamera(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    await Linking.sendIntent('android.media.action.STILL_IMAGE_CAMERA');
    return true;
  } catch {
    return false;
  }
}

import { Redirect } from 'expo-router';

/** Old Runs links open Routines. The page itself is gone. */
export default function RunsRedirect() {
  return <Redirect href="/routines" />;
}

import { Redirect } from 'expo-router';

/** Retired destination: legacy links land on the Chat surface. */
export default function HomeRedirect() {
  return <Redirect href="/chat" />;
}

import { Redirect } from 'expo-router';

// Leftover Expo template route (still registered in app/_layout.tsx). Nothing
// links here; send any stray deep link home. Delete this file together with
// the <Stack.Screen name="modal"> line in app/_layout.tsx.
export default function ModalRedirect() {
  return <Redirect href="/" />;
}

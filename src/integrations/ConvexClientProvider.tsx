import { useConvexMutation } from "@convex-dev/react-query";
import { useMutation } from "@tanstack/react-query";
import { api } from "convex/_generated/api";
import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import { getAuth } from "firebase/auth";
import posthog from "posthog-js";
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import { useAuthState } from "react-firebase-hooks/auth";
import { app } from "src/integrations/firebase";

type Props = {
  children?: ReactNode;
  client: ConvexReactClient;
};

const auth = getAuth(app);

export function useAuthFromFirebase() {
  const [user, loading] = useAuthState(auth);

  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      if (!user) return null;
      return await user.getIdToken(forceRefreshToken);
    },
    [user],
  );

  return useMemo(
    () => ({
      isLoading: loading,
      isAuthenticated: !!user,
      fetchAccessToken,
    }),
    [loading, user, fetchAccessToken],
  );
}

export function ConvexClientProvider({ children, client }: Props) {
  return (
    <ConvexProviderWithAuth client={client} useAuth={useAuthFromFirebase}>
      <CreateUserOnLoad>{children}</CreateUserOnLoad>
    </ConvexProviderWithAuth>
  );
}

function CreateUserOnLoad({ children }: { children: ReactNode }) {
  const [user] = useAuthState(auth);

  const { mutateAsync: createUser } = useMutation({
    mutationFn: useConvexMutation(api.user.mutations.createUser),
  });

  useEffect(() => {
    if (user) {
      createUser({});
    }
  }, [user, createUser]);

  // Sync PostHog identity with the Firebase auth state (an external system).
  // This sits above PostHogProvider in the tree, so use the posthog-js singleton
  // the provider initialises, and skip when it is not loaded (token missing).
  const identifiedUid = useRef<string | null>(null);
  const uid = user?.uid;
  const email = user?.email;
  const displayName = user?.displayName;
  const signedOut = user === null;
  useEffect(() => {
    if (!posthog.__loaded) return;
    if (uid) {
      if (identifiedUid.current && identifiedUid.current !== uid) {
        posthog.reset();
      }
      posthog.identify(uid, {
        ...(email ? { email } : {}),
        ...(displayName ? { name: displayName } : {}),
      });
      identifiedUid.current = uid;
    } else if (signedOut && identifiedUid.current) {
      // Logged out: leave the identified session so the next user starts clean.
      posthog.reset();
      identifiedUid.current = null;
    }
  }, [uid, email, displayName, signedOut]);

  return children;
}

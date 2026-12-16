import { Link } from "@tanstack/react-router";
import { useConvexAuth } from "convex/react";
import { signOut } from "firebase/auth";
import { ButtonVariant } from "src/components/Button";
import { LittleButton } from "src/components/LittleButton";
import { ReleaseNotes } from "src/components/ReleaseNotes";
import { FeedbackDialog } from "src/components/root/editor/FeedbackDialog";
import { useCapture } from "src/hooks";
import { getAuth } from "src/integrations/firebase";
import { PdfManagerPopup } from "./PdfManagerPopup";

const auth = getAuth();

export function StatusFooter() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const capture = useCapture();

  return (
    <div className="bg-secondary/50 flex w-full items-center">
      <div>
        {isLoading ? null : isAuthenticated ? (
          <LittleButton
            variant={ButtonVariant.Special}
            onClick={() => {
              capture("user_logged_out");
              void signOut(auth);
            }}
          >
            Log out
          </LittleButton>
        ) : (
          <Link to="/login">
            <LittleButton variant={ButtonVariant.Special}>Log in</LittleButton>
          </Link>
        )}
      </div>
      <div className="flex-1" />
      <FeedbackDialog />
      <ReleaseNotes />
      <PdfManagerPopup />
    </div>
  );
}

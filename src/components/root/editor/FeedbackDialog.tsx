import { api } from "convex/_generated/api";
import { useMutation } from "convex/react";
import { MessageCircle } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "src/components";
import { ButtonVariant } from "src/components/Button";
import { LittleButton } from "src/components/LittleButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "src/components/ui/dialog";
import { Input } from "src/components/ui/input";
import { Label } from "src/components/ui/label";
import { Textarea } from "src/components/ui/textarea";
import { useFormState } from "src/hooks";
import { capture, captureClientException } from "src/lib/analytics";

const MAX_FEEDBACK_LENGTH = 3000;

export function FeedbackDialog() {
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);

  const submitFeedback = useMutation(api.feedback.mutations.submitFeedback);

  const ref = useRef<HTMLFormElement>(null);

  const [charsRemaining, setCharsRemaining] = useState(MAX_FEEDBACK_LENGTH);
  const [isSent, setIsSent] = useState(false);

  const resetForm = () => {
    ref.current?.reset();
    setIsSent(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setIsFeedbackOpen(nextOpen);
    if (!nextOpen) {
      resetForm();
    }
  };

  const {
    msg: error,
    handleSubmit,
    isPending,
  } = useFormState(async (e) => {
    setIsSent(false);
    const formData = new FormData(e.target);

    const contactInfo = formData.get("contact-info")?.toString();
    const feedback = formData.get("feedback-message")?.toString();

    const trimmedFeedback = feedback?.trim();
    if (!trimmedFeedback) {
      return "Please add your feedback before sending.";
    }

    // outside the try: the React Compiler can't compile optional chaining in it
    const hasContactInfo = Boolean(contactInfo?.trim());
    try {
      await submitFeedback({
        feedback: trimmedFeedback,
        contactInfo,
      });
      capture("feedback_submitted", {
        has_contact_info: hasContactInfo,
        feedback_length: trimmedFeedback.length,
      });
      setIsSent(true);
      e.target.reset();
      setCharsRemaining(MAX_FEEDBACK_LENGTH);
    } catch (error) {
      captureClientException(error, { action: "submit_feedback" });
      return "Failed to send feedback. Please try again.";
    }
  });

  return (
    <>
      <LittleButton onClick={() => setIsFeedbackOpen(true)}>
        <MessageCircle className="h-3 w-3" />
        <span className="hidden md:block">Feedback</span>
      </LittleButton>
      <Dialog open={isFeedbackOpen} onOpenChange={handleOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share feedback</DialogTitle>
            <DialogDescription className="text-left">
              Tell me what feature you would like to see and what should be
              improved. Your feedback is anonymized unless you provide a contact
              info.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="contact-info">Contact info (optional)</Label>
              <Input
                id="contact-info"
                name="contact-info"
                placeholder="name@example.com or 514-586-1268"
                onChange={() => {
                  if (isSent) {
                    setIsSent(false);
                  }
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="feedback-message">Feedback</Label>
              <Textarea
                id="feedback-message"
                name="feedback-message"
                maxLength={MAX_FEEDBACK_LENGTH}
                onChange={(event) => {
                  if (isSent) {
                    setIsSent(false);
                  }
                  setCharsRemaining(
                    MAX_FEEDBACK_LENGTH - event.target.value.length,
                  );
                }}
                placeholder="Share your feedback..."
                className="min-h-32"
              />
              <p className="text-muted-foreground text-xs">
                {charsRemaining} characters remaining
              </p>
            </div>
            {error && <p className="text-destructive text-sm">{error}</p>}
            {isSent && (
              <p className="text-sm text-green-600">
                Feedback sent. Thank you.
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant={ButtonVariant.Basic}
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={ButtonVariant.Special}
                disabled={isPending}
              >
                {isPending ? "Sending..." : "Send feedback"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

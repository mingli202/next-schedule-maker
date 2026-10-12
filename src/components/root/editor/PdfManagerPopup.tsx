import { Link } from "@tanstack/react-router";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { UploadErrorResponse, UploadResponse } from "convex/types";
import { LoaderCircle, Trash } from "lucide-react";
import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Button, { ButtonVariant } from "src/components/Button";
import { LittleButton } from "src/components/LittleButton";
import { SectionsDiffPopup } from "src/components/ReleaseNotes/SectionsDiffPopup";
import { Checkbox } from "src/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "src/components/ui/dialog";
import { Label } from "src/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "src/components/ui/select";
import { Textarea } from "src/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "src/components/ui/tooltip";
import { useFormState, useUserUploads } from "src/hooks";
import { useAuthFromFirebase } from "src/integrations/ConvexClientProvider";
import {
  type DataSourceSelection,
  OFFICIAL_SOURCE_KEY,
  type SectionsSource,
  toSourceKey,
  useDataSourceStore,
  userUploadToSource,
} from "src/lib/store/data-source";
import {
  useLatestOfficialSource,
  useSectionStore,
  useSectionsSource,
} from "src/lib/store/section";
import { cn, formatTimestampFull, parseTimestamp } from "src/lib/utils";

export function PdfManagerPopup() {
  const [open, setOpen] = useState(false);
  const store = useSectionStore();

  const current = useSectionsSource();
  const official = useLatestOfficialSource();
  const userUploads = useUserUploads() ?? [];
  const setSelection = useDataSourceStore((s) => s.setSelection);
  const deleteUserUpload = useMutation(api.uploads.mutations.deleteUserUpload);

  const { isAuthenticated } = useConvexAuth();
  const isAdmin =
    useQuery(api.user.queries.getUserRole, isAuthenticated ? {} : "skip") ===
    "admin";

  const [comparison, setComparison] = useState<{
    from: SectionsSource;
    to: SectionsSource;
  } | null>(null);
  const [isComparisonOpen, setIsComparisonOpen] = useState(false);
  const [pendingUploadId, setPendingUploadId] =
    useState<Id<"userUploads"> | null>(null);

  const selectSource = (next: DataSourceSelection) => {
    if (toSourceKey(next) === current?.key) {
      return;
    }

    let nextSource: SectionsSource | null;
    if (next.type === "official") {
      nextSource = official;
    } else {
      const upload = userUploads.find(
        (u) => u.userUploadId === next.userUploadId,
      );
      nextSource = upload ? userUploadToSource(upload) : null;
    }
    if (!nextSource) {
      return;
    }

    setSelection(next);
    setOpen(false);
    if (current) {
      setComparison({ from: current, to: nextSource });
      setIsComparisonOpen(true);
    }
  };

  // select a fresh upload once it shows up in the user's uploads
  useEffect(() => {
    if (
      pendingUploadId &&
      userUploads.some((u) => u.userUploadId === pendingUploadId)
    ) {
      selectSource({ type: "upload", userUploadId: pendingUploadId });
      setPendingUploadId(null);
    }
  });

  const handleDelete = async () => {
    if (!current?.key.startsWith("upload:")) {
      return;
    }
    if (!window.confirm(`Delete ${current.displayName}?`)) {
      return;
    }
    await deleteUserUpload({
      userUploadId: current.id as Id<"userUploads">,
    });
    setSelection({ type: "official" });
  };

  return (
    <>
      <LittleButton onClick={() => setOpen(true)}>
        {store.semester}
        <span className="hidden md:block"> ({store.filename})</span>
      </LittleButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Data source</DialogTitle>
            <DialogDescription>
              Set the source of the data used for the sections.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="flex w-full gap-2">
              <Select
                value={
                  current && current.key !== OFFICIAL_SOURCE_KEY
                    ? current.id
                    : "official"
                }
                onValueChange={(value) =>
                  selectSource(
                    value === "official"
                      ? { type: "official" }
                      : {
                          type: "upload",
                          userUploadId: value as Id<"userUploads">,
                        },
                  )
                }
              >
                <SelectTrigger className="min-w-0 flex-1">
                  <SelectValue className="truncate" />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectGroup>
                    {official && (
                      <SelectItem value="official" className="group">
                        <div className="flex flex-col gap-1">
                          Official
                          <div className="text-muted-foreground group-focus:text-accent-foreground/65 flex justify-between gap-2">
                            <p className="truncate">{official.displayName}</p>
                            <p>{official.semester}</p>
                          </div>
                        </div>
                      </SelectItem>
                    )}
                    {userUploads.map((item) => (
                      <SelectItem
                        key={item.userUploadId}
                        value={item.userUploadId}
                        className="group"
                      >
                        <div className="flex flex-col gap-1">
                          {item.displayName}
                          <div className="text-muted-foreground group-focus:text-accent-foreground/65 flex justify-between">
                            <p>{item.semester}</p>

                            <Tooltip>
                              <TooltipTrigger asChild>
                                <p>{parseTimestamp(item.userUploadTime)}</p>
                              </TooltipTrigger>
                              <TooltipContent>
                                {formatTimestampFull(item.userUploadTime)}
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                variant={ButtonVariant.Basic}
                title="Delete this upload"
                disabled={!current?.key.startsWith("upload:")}
                onClick={handleDelete}
              >
                <Trash className="h-4 w-4" />
              </Button>
            </div>
            {isAuthenticated ? (
              <UploadPdf isAdmin={isAdmin} onUploaded={setPendingUploadId} />
            ) : (
              <p>
                <Link to="/login" className="underline">
                  Log in
                </Link>{" "}
                to upload your own PDF
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {comparison && (
        <SectionsDiffPopup
          open={isComparisonOpen}
          onClose={() => setIsComparisonOpen(false)}
          title="Data source changed"
          subtitle={`${comparison.from.displayName} → ${comparison.to.displayName}`}
          from={comparison.from}
          to={comparison.to}
        />
      )}
    </>
  );
}

type UploadPdfProps = {
  isAdmin: boolean;
  onUploaded: (userUploadId: Id<"userUploads">) => void;
};
function UploadPdf({ isAdmin, onUploaded }: UploadPdfProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | undefined>();
  const [isOfficial, setIsOfficial] = useState(false);
  const [commentsText, setCommentsText] = useState("");
  const { fetchAccessToken } = useAuthFromFirebase();

  const {
    msg: res,
    handleSubmit,
    isPending,
    reset,
  } = useFormState(async () => {
    if (!file) {
      return { type: "error", msg: "Select a pdf to parse" } as const;
    }

    const formData = new FormData();
    formData.set("file", file);
    if (isOfficial) {
      formData.set(
        "official",
        JSON.stringify({
          comments: commentsText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      );
    }

    const token = await fetchAccessToken({ forceRefreshToken: false });
    if (!token) {
      return { type: "error", msg: "Log in to upload a pdf" } as const;
    }

    let res: Response;
    try {
      res = await fetch(
        `${import.meta.env.VITE_CONVEX_SITE_URL}/sections/parse-pdf`,
        {
          method: "POST",
          body: formData,
          headers: { Authorization: `Bearer ${token}` },
        },
      );
    } catch {
      return { type: "error", msg: "Network error, try again" } as const;
    }

    const body: unknown = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        type: "error",
        msg:
          UploadErrorResponse.safeParse(body).data?.error ??
          `Upload failed (${res.status})`,
      } as const;
    }

    const parsed = UploadResponse.safeParse(body);
    if (!parsed.success) {
      return { type: "error", msg: "Unexpected server response" } as const;
    }

    setFile(undefined);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    setCommentsText("");
    setIsOfficial(false);

    if (parsed.data.type === "user") {
      onUploaded(parsed.data.userUploadId as Id<"userUploads">);
      return { type: "success", msg: "Upload successful" } as const;
    }
    return { type: "success", msg: "Published as the official data" } as const;
  });

  const handleFileInput = useCallback(
    (e: ChangeEvent<HTMLInputElement, HTMLInputElement>) => {
      reset();
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }
      setFile(file);
    },
    [reset],
  );

  return (
    <form className="flex w-full flex-col gap-2" onSubmit={handleSubmit}>
      <p>Upload a pdf to parse</p>
      <div className="flex w-full gap-2">
        <Label
          htmlFor="pdf-upload"
          className="border-border hover:border-primary/50 flex-1 rounded-md border-2 border-dashed p-4 transition hover:cursor-pointer"
        >
          {isPending ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : file ? (
            <span className="truncate">{file.name}</span>
          ) : (
            "Select PDF"
          )}
          <input
            type="file"
            accept="application/pdf"
            className="hidden"
            name="file"
            id="pdf-upload"
            onChange={handleFileInput}
            ref={fileInputRef}
          />
        </Label>
        <Button
          type="submit"
          variant={ButtonVariant.Basic}
          disabled={isPending}
        >
          Submit
        </Button>
      </div>
      {isAdmin && (
        <div className="flex items-center gap-2">
          <Checkbox
            id="publish-official"
            checked={isOfficial}
            onCheckedChange={(checked) => setIsOfficial(checked === true)}
          />
          <Label htmlFor="publish-official">Publish as official data</Label>
        </div>
      )}
      {isAdmin && isOfficial && (
        <Textarea
          value={commentsText}
          onChange={(e) => setCommentsText(e.target.value)}
          placeholder="Release notes, one per line"
        />
      )}
      {res && (
        <p
          className={cn(
            res.type === "error" ? "text-destructive" : "text-green-600",
          )}
        >
          {res.msg}
        </p>
      )}
    </form>
  );
}

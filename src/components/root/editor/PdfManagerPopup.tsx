import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { UploadErrorResponse, UploadResponse } from "convex/types";
import {
  CircleAlert,
  CircleCheck,
  Database,
  FileText,
  LoaderCircle,
  Trash,
  Upload,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "src/components/ui/select";
import { Separator } from "src/components/ui/separator";
import { Textarea } from "src/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "src/components/ui/tooltip";
import { useFormState, useUserUploads } from "src/hooks";
import { capture, captureClientException } from "src/lib/analytics";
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

/**
 * Shows the current semester. Admins can click it to manage the data source
 * and upload pdfs. Other users who still have uploads (from before uploads
 * were admin only) can switch between them and the official data or delete
 * them; everyone else only sees the label.
 * */
export function PdfManagerPopup() {
  const store = useSectionStore();
  const { isAuthenticated } = useConvexAuth();
  const isAdmin =
    useQuery(api.user.queries.getUserRole, isAuthenticated ? {} : "skip") ===
    "admin";
  const hasUploads = (useUserUploads()?.length ?? 0) > 0;

  const label = (
    <>
      {store.semester}
      <span className="hidden md:block"> ({store.filename})</span>
    </>
  );

  if (!isAdmin && !hasUploads) {
    return (
      <span className="flex items-center gap-1 px-2 py-1 text-xs">{label}</span>
    );
  }

  return <PdfManagerDialog label={label} canUpload={isAdmin} />;
}

function PdfManagerDialog({
  label,
  canUpload,
}: {
  label: ReactNode;
  canUpload: boolean;
}) {
  const [open, setOpen] = useState(false);

  const current = useSectionsSource();
  const official = useLatestOfficialSource();
  const userUploads = useUserUploads() ?? [];
  const setSelection = useDataSourceStore((s) => s.setSelection);
  const deleteUserUpload = useMutation(api.uploads.mutations.deleteUserUpload);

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

    capture("data_source_changed", {
      source_type: next.type,
      from_semester: current?.semester,
      to_semester: nextSource.semester,
    });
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
    // the server captures user_upload_deleted once it succeeded
    await deleteUserUpload({
      userUploadId: current.id as Id<"userUploads">,
    });
    setSelection({ type: "official" });
  };

  return (
    <>
      <LittleButton
        onClick={() => {
          capture("pdf_manager_opened", {
            current_source_type: current?.key.startsWith("upload:")
              ? "upload"
              : "official",
          });
          setOpen(true);
        }}
      >
        {label}
      </LittleButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-6 sm:max-w-xl">
          <DialogHeader className="flex-row items-center gap-3 text-left">
            <div className="bg-muted grid size-10 shrink-0 place-content-center rounded-xl">
              <Database className="size-5" />
            </div>
            <div className="flex flex-col gap-1">
              <DialogTitle className="font-heading text-xl">
                Data source
              </DialogTitle>
              <DialogDescription>
                Choose which data the sections come from
                {canUpload && ", or parse a new PDF"}.
              </DialogDescription>
            </div>
          </DialogHeader>

          <section className="flex flex-col gap-3">
            <SectionLabel>Active source</SectionLabel>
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
                className="border-border hover:text-destructive grid size-9 shrink-0 place-content-center rounded-md border p-0 disabled:opacity-30"
              >
                <Trash className="size-4" />
              </Button>
            </div>
          </section>

          {canUpload && (
            <>
              <Separator />
              <UploadPdf onUploaded={setPendingUploadId} />
            </>
          )}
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

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
      {children}
    </h3>
  );
}

function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type UploadPdfProps = {
  onUploaded: (userUploadId: Id<"userUploads">) => void;
};
function UploadPdf({ onUploaded }: UploadPdfProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | undefined>();
  const [fileError, setFileError] = useState<string | undefined>();
  const [isDragging, setIsDragging] = useState(false);
  const [isOfficial, setIsOfficial] = useState(false);
  const [updateRatings, setUpdateRatings] = useState(false);
  const [commentsText, setCommentsText] = useState("");
  const { fetchAccessToken } = useAuthFromFirebase();

  // declared before the submit handler that uses it, the React Compiler
  // skips components using a function before its declaration
  function clearFile() {
    setFile(undefined);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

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

    if (updateRatings) {
      formData.set("updateRatings", "true");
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
    } catch (error) {
      captureClientException(error, { action: "upload_pdf" });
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
      captureClientException(parsed.error, { action: "upload_pdf" });
      return { type: "error", msg: "Unexpected server response" } as const;
    }

    capture("pdf_uploaded", {
      is_official: parsed.data.type !== "user",
      update_ratings: updateRatings,
      file_size_kb: Math.round(file.size / 1024),
    });

    clearFile();
    setCommentsText("");
    setIsOfficial(false);
    setUpdateRatings(false);

    if (parsed.data.type === "user") {
      onUploaded(parsed.data.userUploadId as Id<"userUploads">);
      return { type: "success", msg: "Upload successful" } as const;
    }
    return { type: "success", msg: "Published as the official data" } as const;
  });

  function selectFile(next: File | undefined) {
    reset();
    setFileError(undefined);
    if (!next) {
      return;
    }
    if (next.type !== "application/pdf") {
      setFileError(`${next.name} is not a pdf`);
      return;
    }
    setFile(next);
  }

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) =>
    selectFile(e.target.files?.[0]);

  const handleDragOver = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    selectFile(e.dataTransfer.files[0]);
  };

  const status = fileError ? ({ type: "error", msg: fileError } as const) : res;

  return (
    <form className="flex w-full flex-col gap-3" onSubmit={handleSubmit}>
      <SectionLabel>Upload a PDF</SectionLabel>

      <input
        type="file"
        accept="application/pdf"
        className="hidden"
        name="file"
        id="pdf-upload"
        onChange={handleFileInput}
        ref={fileInputRef}
      />

      {file ? (
        <div className="bg-muted/40 flex items-center gap-3 rounded-xl border p-3">
          <div className="bg-background grid size-10 shrink-0 place-content-center rounded-lg border">
            <FileText className="text-muted-foreground size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{file.name}</p>
            <p className="text-muted-foreground text-xs">
              {formatFileSize(file.size)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              reset();
              clearFile();
            }}
            disabled={isPending}
            aria-label="Remove file"
            className="text-muted-foreground hover:bg-foreground/10 hover:text-foreground rounded-md p-1.5 transition-colors hover:cursor-pointer disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <label
          htmlFor="pdf-upload"
          onDragOver={handleDragOver}
          onDragLeave={(e) => {
            // moving onto a child also fires dragleave on the label
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsDragging(false);
            }
          }}
          onDrop={handleDrop}
          className={cn(
            "group flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors",
            isDragging
              ? "border-primary bg-primary/5"
              : "border-border hover:border-primary/40 hover:bg-muted/40",
          )}
        >
          <div
            className={cn(
              "bg-muted grid size-12 place-content-center rounded-full transition-transform duration-200 group-hover:-translate-y-0.5",
              isDragging && "-translate-y-1 scale-110",
            )}
          >
            <Upload className="size-5" />
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              {isDragging ? (
                "Release to select"
              ) : (
                <>
                  Drop a PDF here, or{" "}
                  <span className="underline underline-offset-4">browse</span>
                </>
              )}
            </p>
            <p className="text-muted-foreground text-xs">
              The sections will be parsed from the PDF
            </p>
          </div>
        </label>
      )}

      <label
        htmlFor="publish-official"
        className={cn(
          "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
          isOfficial ? "border-primary/50 bg-primary/5" : "hover:bg-muted/40",
        )}
      >
        <Checkbox
          id="publish-official"
          className="mt-0.5"
          checked={isOfficial}
          onCheckedChange={(checked) => setIsOfficial(checked === true)}
        />
        <div className="flex flex-col gap-1">
          <p className="text-sm leading-none font-medium">
            Publish as official data
          </p>
          <p className="text-muted-foreground text-xs">
            Replaces the default data for every user
          </p>
        </div>
      </label>

      <label
        htmlFor="update-ratings"
        className={cn(
          "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
          updateRatings
            ? "border-primary/50 bg-primary/5"
            : "hover:bg-muted/40",
        )}
      >
        <Checkbox
          id="update-ratings"
          className="mt-0.5"
          checked={updateRatings}
          onCheckedChange={(checked) => setUpdateRatings(checked === true)}
        />
        <div className="flex flex-col gap-1">
          <p className="text-sm leading-none font-medium">Update ratings</p>
          <p className="text-muted-foreground text-xs">
            Scrapes the ratings of the teachers in this pdf before saving, even
            if it was already uploaded, then of every other known teacher in the
            background. Can take a few minutes
          </p>
        </div>
      </label>

      {isOfficial && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="release-notes" className="text-sm font-medium">
            Release notes
          </label>
          <Textarea
            id="release-notes"
            value={commentsText}
            onChange={(e) => setCommentsText(e.target.value)}
            placeholder="One note per line"
          />
        </div>
      )}

      <div className="mt-1 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          {status && (
            <p
              role="status"
              className={cn(
                "flex items-center gap-1.5 text-sm",
                status.type === "error"
                  ? "text-destructive"
                  : "text-green-600 dark:text-green-400",
              )}
            >
              {status.type === "error" ? (
                <CircleAlert className="size-4 shrink-0" />
              ) : (
                <CircleCheck className="size-4 shrink-0" />
              )}
              <span className="truncate">{status.msg}</span>
            </p>
          )}
        </div>
        <Button
          type="submit"
          variant={ButtonVariant.Special}
          disabled={!file}
          isPending={isPending}
          pendingElement={
            <span className="flex items-center gap-2">
              <LoaderCircle className="size-4 animate-spin" />
              {updateRatings ? "Scraping ratings…" : "Parsing…"}
            </span>
          }
          className="px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {isOfficial ? "Publish" : "Upload"}
        </Button>
      </div>
    </form>
  );
}

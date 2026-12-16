import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { BottomMenu } from "src/components/root/editor/settings/BottomMenu";
import { SettingCard } from "src/components/root/editor/settings/SettingCard";
import { capture } from "src/lib/analytics";
import { usePreviewStore } from "src/lib/store/preview";

export const Route = createFileRoute("/editor/settings")({
  component: RouteComponent,
});

function RouteComponent() {
  const navigate = useNavigate({ from: "/editor/settings" });
  const router = useRouter();
  // read when toggled instead of subscribing to the search params
  const captureToggle = (
    setting: "live_search" | "show_preview" | "exclude_invalid",
  ) => {
    const s = router.state.location.search;
    const wasEnabled = {
      live_search: s.activeSearch !== undefined,
      show_preview: s.preview !== undefined,
      exclude_invalid: s.excludeInvalid !== undefined,
    }[setting];
    capture("setting_toggled", { setting, enabled: !wasEnabled });
  };

  return (
    <div className="relative flex h-full w-full flex-col gap-4 rounded-md p-2">
      <h1 className="font-heading shrink-0 text-xl">Options</h1>
      <SettingCard
        title="Live search"
        desc="Results are displayed as you type."
        param="activeSearch"
        onToggle={() => {
          captureToggle("live_search");
          navigate({
            search: (prev) => ({
              ...prev,
              activeSearch: prev.activeSearch ? undefined : true,
            }),
          });
        }}
      />
      <SettingCard
        title="Show preview"
        desc="Preview where the class would be in the schedule when hovering above it. You can also toggle the preview by clicking the eye icon."
        param="preview"
        onToggle={() => {
          captureToggle("show_preview");
          // on or off, it starts with nothing previewed
          usePreviewStore.getState().setPreviewedSectionId(null);
          navigate({
            search: (prev) => ({
              ...prev,
              preview: prev.preview ? undefined : true,
            }),
          });
        }}
      />
      <SettingCard
        title="Exclude invalid sections"
        desc="Exclude classes from search result that you can't take because either it conflicts with another class or you already have a class for the course."
        param="excludeInvalid"
        onToggle={() => {
          captureToggle("exclude_invalid");
          navigate({
            search: (prev) => ({
              ...prev,
              excludeInvalid: prev.excludeInvalid ? undefined : true,
            }),
          });
        }}
      />
      <div className="basis-full bg-transparent max-md:hidden" />
      <BottomMenu />
    </div>
  );
}

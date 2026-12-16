import {
  createFileRoute,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { BottomMenu } from "src/components/root/editor/settings/BottomMenu";
import { SettingCard } from "src/components/root/editor/settings/SettingCard";
import { useCapture } from "src/hooks";

export const Route = createFileRoute("/editor/settings")({
  component: RouteComponent,
});

function RouteComponent() {
  const navigate = useNavigate({ from: "/editor/settings" });
  const capture = useCapture();
  const settings = useSearch({
    from: "/editor/settings",
    select: (s) => ({
      live_search: s.activeSearch !== undefined,
      show_preview: s.previewSectionId !== undefined,
      exclude_invalid: s.excludeInvalid !== undefined,
    }),
  });
  const captureToggle = (setting: keyof typeof settings) =>
    capture("setting_toggled", { setting, enabled: !settings[setting] });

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
        param="previewSectionId"
        onToggle={() => {
          captureToggle("show_preview");
          navigate({
            search: (prev) => ({
              ...prev,
              previewSectionId: prev.previewSectionId ? undefined : "none",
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

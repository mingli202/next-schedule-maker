import { Outlet } from "@tanstack/react-router";
import { type ComponentProps, Suspense } from "react";
import { PageLoading } from "src/components";
import { cn } from "src/lib/utils";
import { MenuNavBar } from "./MenuNavBar";

type Props = ComponentProps<"div">;

export function SidePane({ className, ...props }: Props) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-2 overflow-hidden max-md:order-2 md:h-full",
        className,
      )}
      {...props}
    >
      <MenuNavBar />
      {/* a tab that suspends, e.g. on a query that isn't cached, only hides
          the tab: without it the router's root boundary hides the whole page */}
      <Suspense fallback={<PageLoading />}>
        <Outlet />
      </Suspense>
    </div>
  );
}

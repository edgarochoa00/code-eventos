import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { Spinner } from "@/components/ui";
import { ProjectView } from "./project-view";

export function generateStaticParams() {
  return [{ id: "__shell__", pid: "__shell__" }];
}

export default function ProjectPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <AppShell>
        <ProjectView />
      </AppShell>
    </Suspense>
  );
}

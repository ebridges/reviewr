import type { ReactNode } from "react";
import { Header, StepBar } from "./components/Header";
import { WorkspaceFrame } from "./components/WorkspacePanel";
import type { PRView } from "./api";
import { usePR, useRoute, type Route } from "./lib";
import { CI } from "./pages/CI";
import { Fix } from "./pages/Fix";
import { Merge } from "./pages/Merge";
import { Overview } from "./pages/Overview";
import { Plan } from "./pages/Plan";
import { PRList } from "./pages/PRList";
import { Respond } from "./pages/Respond";
import { Settings } from "./pages/Settings";
import { Triage } from "./pages/Triage";

export default function App() {
  const route = useRoute();
  if (!route.ref) {
    return (
      <div className="app">
        <Header route={route} />
        {route.page === "settings" ? <Settings section={route.arg} /> : <PRList />}
      </div>
    );
  }
  return <PRPages route={route} />;
}

function PRPages({ route }: { route: Route }) {
  const ref = route.ref!;
  // The PR's pages load from GitHub whether or not the repo has a clone yet; the
  // workspace drawer at the right sets it up (clone, checkout, installs).
  const pr = usePR(ref);

  // The step bar, then the page, with the workspace drawer at the right.
  const frame = (body: ReactNode, view?: PRView) => (
    <div className="app pr-app">
      <Header route={route} view={view} />
      <WorkspaceFrame prRef={ref} stepBar={(end) => <StepBar route={route} view={view} end={end} />}>
        {body}
      </WorkspaceFrame>
    </div>
  );

  return frame(
    <>
      {pr.error && <div className="banner error">{(pr.error as Error).message}</div>}
      {!pr.data && !pr.error && <div className="pane-msg muted">Loading the pull request from GitHub…</div>}
      {pr.data && (
        <>
          {route.page === "overview" && <Overview ctx={pr} />}
          {route.page === "triage" && <Triage ctx={pr} arg={route.arg} />}
          {route.page === "plan" && <Plan ctx={pr} />}
          {route.page === "fix" && <Fix ctx={pr} arg={route.arg} />}
          {route.page === "respond" && <Respond ctx={pr} />}
          {route.page === "merge" && <Merge ctx={pr} arg={route.arg} />}
          {route.page === "ci" && <CI ctx={pr} arg={route.arg} />}
        </>
      )}
    </>,
    pr.data,
  );
}

export type PRContext = ReturnType<typeof usePR>;

